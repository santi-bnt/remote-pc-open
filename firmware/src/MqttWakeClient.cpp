#include "MqttWakeClient.h"
#include "MqttWakePolicy.h"

#include <ArduinoJson.h>
#include <WiFiClientSecure.h>
#include <esp_system.h>
#include <time.h>
#include <sys/time.h>

extern "C" esp_err_t arduino_esp_crt_bundle_attach(void* conf);

namespace remote_pc {
namespace {
constexpr uint64_t kMaxHintAgeMs = 360000;
uint64_t unixMillis() {
  timeval value{};
  if (gettimeofday(&value, nullptr) != 0 || value.tv_sec < 1000000000) return 0;
  return static_cast<uint64_t>(value.tv_sec) * 1000 + static_cast<uint64_t>(value.tv_usec / 1000);
}
}

MqttWakeClient::MqttWakeClient(Preferences& preferences) : prefs_(preferences) {}
MqttWakeClient::~MqttWakeClient() { dispose(); }

void MqttWakeClient::dispose() {
  if (!client_) return;
  esp_mqtt_client_stop(client_);
  esp_mqtt_client_destroy(client_);
  client_ = nullptr;
  started_ = false;
  connected_ = false;
}

void MqttWakeClient::begin() {
  dispose();
  host_ = prefs_.isKey("mqHost") ? prefs_.getString("mqHost", "") : String();
  username_ = prefs_.isKey("mqUser") ? prefs_.getString("mqUser", "") : String();
  password_ = prefs_.isKey("mqPass") ? prefs_.getString("mqPass", "") : String();
  const String deviceId = prefs_.isKey("deviceId") ? prefs_.getString("deviceId", "") : String();
  configured_ = host_.length() > 0 && host_.length() <= 253 && username_.length() > 0 && username_.length() <= 64 &&
      password_.length() > 0 && password_.length() <= 128 && deviceId.length() >= 8 && deviceId.length() <= 48;
  if (!configured_) return;
  for (size_t i = 0; i < host_.length(); ++i) {
    const char c = host_[i];
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '-')) { configured_ = false; return; }
  }
  topic_ = "remote-pc/" + deviceId + "/wake";
  clientId_ = "rpc-esp32-" + deviceId;
  esp_mqtt_client_config_t config = {};
  config.host = host_.c_str();
  config.port = 8883;
  config.transport = MQTT_TRANSPORT_OVER_SSL;
  config.username = username_.c_str();
  config.password = password_.c_str();
  config.client_id = clientId_.c_str();
  config.disable_clean_session = 0;
  config.keepalive = 30;
  config.disable_auto_reconnect = true;
  config.crt_bundle_attach = arduino_esp_crt_bundle_attach;
  config.event_handle = nullptr;
  client_ = esp_mqtt_client_init(&config);
  if (client_) esp_mqtt_client_register_event(client_, MQTT_EVENT_ANY, &MqttWakeClient::eventHandler, this);
  reconnectDelayMs_ = 1000;
  reconnectFailures_ = 0;
  nextReconnectAt_ = millis();
}

void MqttWakeClient::eventHandler(void* context, esp_event_base_t, int32_t, void* eventData) {
  auto* self = static_cast<MqttWakeClient*>(context);
  if (self && eventData) self->handleEvent(static_cast<esp_mqtt_event_handle_t>(eventData));
}

void MqttWakeClient::handleEvent(esp_mqtt_event_handle_t event) {
  switch (event->event_id) {
    case MQTT_EVENT_CONNECTED:
      connected_ = true;
      reconnectFailures_ = 0;
      reconnectDelayMs_ = 1000;
      lastConnectedAt_ = unixMillis();
      portENTER_CRITICAL(&pendingMux_);
      connectionEventPending_ = true;
      portEXIT_CRITICAL(&pendingMux_);
      esp_mqtt_client_subscribe(client_, topic_.c_str(), 1);
      Serial.println("MQTT/TLS conectado; suscripcion QoS 1 solicitada.");
      break;
    case MQTT_EVENT_DISCONNECTED:
      connected_ = false;
      ++disconnectCount_;
      if (reconnectFailures_ < 8) ++reconnectFailures_;
      reconnectDelayMs_ = min<uint32_t>(300000, 1000UL << reconnectFailures_);
      nextReconnectAt_ = millis() + random(reconnectDelayMs_ * 3 / 4, reconnectDelayMs_ + 1);
      Serial.println("MQTT/TLS desconectado; reconexion con backoff.");
      break;
    case MQTT_EVENT_DATA: {
      if (event->retain || event->current_data_offset != 0 || event->data_len != event->total_data_len || event->data_len <= 0 || event->data_len > 256) return;
      if (event->topic_len != topic_.length() || memcmp(event->topic, topic_.c_str(), topic_.length()) != 0) return;
      JsonDocument hint;
      if (deserializeJson(hint, event->data, event->data_len)) return;
      const char* id = hint["commandId"];
      const uint64_t commandCreatedAt = hint["commandCreatedAt"] | uint64_t(0);
      const uint64_t publishedAt = hint["publishedAt"] | uint64_t(0);
      const uint64_t expiresAt = hint["expiresAt"] | uint64_t(0);
      const uint64_t now = unixMillis();
      if (!now || !validMqttWakeHint(id ? id : "", commandCreatedAt, publishedAt, expiresAt, now) || now - publishedAt > kMaxHintAgeMs) return;
      portENTER_CRITICAL(&pendingMux_);
      memcpy(pendingCommandId_, id, sizeof(pendingCommandId_));
      pendingPublishedAt_ = publishedAt;
      pendingReceivedAt_ = now;
      wakePending_ = true;
      portEXIT_CRITICAL(&pendingMux_);
      lastWakeReceivedAt_ = now;
      break;
    }
    default: break;
  }
}

void MqttWakeClient::loop(bool wifiConnected, WakeHandler wakeHandler) {
  const uint32_t now = millis();
  if (!configured_ || !client_ || !wifiConnected) return;
  if (!started_) {
    if (int32_t(now - nextReconnectAt_) >= 0) {
      const esp_err_t result = esp_mqtt_client_start(client_);
      if (result == ESP_OK) started_ = true;
      else {
        if (reconnectFailures_ < 8) ++reconnectFailures_;
        reconnectDelayMs_ = min<uint32_t>(300000, 1000UL << reconnectFailures_);
        nextReconnectAt_ = now + random(reconnectDelayMs_ * 3 / 4, reconnectDelayMs_ + 1);
      }
    }
    return;
  }
  if (!connected_ && int32_t(now - nextReconnectAt_) >= 0) {
    const esp_err_t result = esp_mqtt_client_reconnect(client_);
    if (result != ESP_OK) {
      if (reconnectFailures_ < 8) ++reconnectFailures_;
      reconnectDelayMs_ = min<uint32_t>(300000, 1000UL << reconnectFailures_);
      nextReconnectAt_ = now + random(reconnectDelayMs_ * 3 / 4, reconnectDelayMs_ + 1);
    } else nextReconnectAt_ = now + reconnectDelayMs_;
  }
  bool connectedEvent = false;
  portENTER_CRITICAL(&pendingMux_);
  if (connectionEventPending_) { connectedEvent = true; connectionEventPending_ = false; }
  portEXIT_CRITICAL(&pendingMux_);
  if (connectedEvent) {
    if (wakeHandler) wakeHandler("", 0, unixMillis());
  }
  char id[37]{};
  uint64_t publishedAt = 0, receivedAt = 0;
  bool hasWake = false;
  portENTER_CRITICAL(&pendingMux_);
  if (wakePending_) {
    memcpy(id, pendingCommandId_, sizeof(id));
    publishedAt = pendingPublishedAt_;
    receivedAt = pendingReceivedAt_;
    hasWake = true;
    wakePending_ = false;
  }
  portEXIT_CRITICAL(&pendingMux_);
  if (hasWake) {
    if (wakeHandler) wakeHandler(String(id), publishedAt, receivedAt);
  }
}

}  // namespace remote_pc
