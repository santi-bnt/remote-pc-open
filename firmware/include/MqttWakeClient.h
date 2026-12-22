#pragma once

#include <Arduino.h>
#include <Preferences.h>
#include <mqtt_client.h>

namespace remote_pc {

class MqttWakeClient {
 public:
  using WakeHandler = void (*)(const String& commandId, uint64_t publishedAt, uint64_t receivedAt);
  explicit MqttWakeClient(Preferences& preferences);
  ~MqttWakeClient();
  void begin();
  void loop(bool wifiConnected, WakeHandler wakeHandler);
  bool configured() const { return configured_; }
  bool connected() const { return connected_; }
  uint64_t lastConnectedAt() const { return lastConnectedAt_; }
  uint64_t lastWakeReceivedAt() const { return lastWakeReceivedAt_; }
  uint32_t reconnectDelayMs() const { return reconnectDelayMs_; }
  uint32_t disconnectCount() const { return disconnectCount_; }

 private:
  static void eventHandler(void* context, esp_event_base_t base, int32_t eventId, void* eventData);
  void handleEvent(esp_mqtt_event_handle_t event);
  void dispose();
  Preferences& prefs_;
  esp_mqtt_client_handle_t client_ = nullptr;
  String host_, username_, password_, topic_;
  String clientId_;
  char pendingCommandId_[37]{};
  portMUX_TYPE pendingMux_ = portMUX_INITIALIZER_UNLOCKED;
  bool configured_ = false;
  volatile bool connected_ = false;
  bool started_ = false;
  volatile bool connectionEventPending_ = false;
  volatile bool wakePending_ = false;
  uint64_t pendingPublishedAt_ = 0;
  uint64_t pendingReceivedAt_ = 0;
  uint64_t lastConnectedAt_ = 0;
  uint64_t lastWakeReceivedAt_ = 0;
  uint32_t nextReconnectAt_ = 0;
  uint32_t reconnectDelayMs_ = 1000;
  volatile uint32_t disconnectCount_ = 0;
  uint8_t reconnectFailures_ = 0;
};

}  // namespace remote_pc
