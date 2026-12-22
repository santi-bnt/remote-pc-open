#include "RemoteApi.h"
#include "CommandPolicy.h"
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_system.h>
#include <mbedtls/md.h>
#include <time.h>

extern const uint8_t _binary_x509_crt_bundle_start[] asm("_binary_x509_crt_bundle_start");

namespace remote_pc {
namespace {
constexpr uint32_t kMaxBackoffMs = 300000;
String hexBytes(const uint8_t* bytes, size_t size) {
  static const char digits[] = "0123456789abcdef";
  String out; out.reserve(size * 2);
  for (size_t i = 0; i < size; ++i) { out += digits[bytes[i] >> 4]; out += digits[bytes[i] & 15]; }
  return out;
}
String randomHex(size_t size) {
  uint8_t bytes[16];
  if (size > sizeof(bytes)) size = sizeof(bytes);
  esp_fill_random(bytes, size);
  return hexBytes(bytes, size);
}
bool validHexSecret(const String& secret) {
  if (secret.length() != 64) return false;
  for (size_t i = 0; i < secret.length(); ++i)
    if (!((secret[i] >= '0' && secret[i] <= '9') || (secret[i] >= 'a' && secret[i] <= 'f') || (secret[i] >= 'A' && secret[i] <= 'F'))) return false;
  return true;
}
}

RemoteApi::RemoteApi(Preferences& preferences) : prefs_(preferences) {}
void RemoteApi::setCommandHandler(CommandHandler handler) { commandHandler_ = handler; }
bool RemoteApi::enabled() const {
  return baseUrl_.startsWith("https://") && deviceId_.length() >= 8 && validHexSecret(secret_);
}
void RemoteApi::begin() {
  auto readIfPresent = [this](const char* key) { return prefs_.isKey(key) ? prefs_.getString(key, "") : String(); };
  baseUrl_ = readIfPresent("apiBase");
  deviceId_ = readIfPresent("deviceId");
  secret_ = readIfPresent("devSecret");
  connectionId_ = randomHex(16);
  if (baseUrl_.endsWith("/")) baseUrl_.remove(baseUrl_.length() - 1);
  if (readIfPresent("cmdState") == "Executing") pendingRecoveryId_ = readIfPresent("cmdId");
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
}
void RemoteApi::requestImmediatePoll(const String& commandId, uint64_t publishedAt, uint64_t receivedAt) {
  if (!commandId.isEmpty()) {
    mqttWakeCommandId_ = commandId;
    mqttWakePublishedAt_ = publishedAt;
    mqttWakeReceivedAt_ = receivedAt;
  }
  forcePoll_ = true;
}
void RemoteApi::setMqttStatus(bool connected, uint32_t reconnectDelayMs) { mqttConnected_ = connected; mqttReconnectDelayMs_ = reconnectDelayMs; }
void RemoteApi::connectionInterrupted() { connectionId_ = randomHex(16); }
uint32_t RemoteApi::retryDelayMs() const { return intervalMs_; }

bool RemoteApi::request(const String& path, const String& body, String& response, int& status) {
  if (!enabled()) return false;
  const time_t now = time(nullptr);
  if (now < 1760000000) return false;  // Refuse TLS/HMAC requests until NTP time is credible.
  const String timestamp = String(static_cast<uint32_t>(now));
  const String nonce = randomHex(16);
  const String message = deviceId_ + "\n" + timestamp + "\n" + nonce + "\n" + body;
  uint8_t key[32], digest[32];
  for (size_t i = 0; i < 32; ++i) {
    auto nibble = [](char c) -> uint8_t { return c <= '9' ? c - '0' : (c | 32) - 'a' + 10; };
    key[i] = uint8_t((nibble(secret_[i * 2]) << 4) | nibble(secret_[i * 2 + 1]));
  }
  const mbedtls_md_info_t* md = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
  if (!md || mbedtls_md_hmac(md, key, sizeof(key), reinterpret_cast<const uint8_t*>(message.c_str()), message.length(), digest) != 0) return false;
  WiFiClientSecure client;
  client.setCACertBundle(_binary_x509_crt_bundle_start);
  client.setTimeout(8000);
  HTTPClient http;
  http.setTimeout(8000);
  http.setReuse(false);
  if (!http.begin(client, baseUrl_ + path)) return false;
  http.addHeader("Content-Type", "application/json");
  http.addHeader("Cache-Control", "no-store");
  http.addHeader("X-Device-Id", deviceId_);
  http.addHeader("X-Device-Timestamp", timestamp);
  http.addHeader("X-Device-Nonce", nonce);
  http.addHeader("X-Device-Signature", hexBytes(digest, sizeof(digest)));
  status = http.POST(reinterpret_cast<uint8_t*>(const_cast<char*>(body.c_str())), body.length());
  if (status > 0) response = http.getString();
  http.end();
  return status >= 200 && status < 300;
}

bool RemoteApi::postAck(const String& id, const char* state, const char* message) {
  JsonDocument doc; doc["state"] = state; doc["message"] = message;
  String body; serializeJson(doc, body);
  String response; int status = 0;
  const String path = "/api/device/commands/" + id + "/ack";
  return request(path, body, response, status);
}
bool RemoteApi::acknowledge(const String& id, const char* state, const char* message) { return postAck(id, state, message); }
bool RemoteApi::persistExecuting(const String& id) {
  if (prefs_.putString("cmdId", id) != id.length()) return false;
  if (prefs_.putString("cmdState", "Executing") != 9) return false;
  pendingRecoveryId_ = id;
  return true;
}
bool RemoteApi::persistFinished(const String& id) {
  if (!prefs_.isKey("cmdId") || prefs_.getString("cmdId", "") != id) return false;
  const bool ok = prefs_.putString("cmdState", "Done") == 4;
  if (ok) pendingRecoveryId_ = "";
  return ok;
}
bool RemoteApi::persistRecovered() {
  if (prefs_.putString("cmdState", "Unknown") != 7) return false;
  pendingRecoveryId_ = "";
  return true;
}
bool RemoteApi::recoveryPending() const { return !pendingRecoveryId_.isEmpty(); }
String RemoteApi::recoveryId() const { return pendingRecoveryId_; }

void RemoteApi::loop(bool wifiConnected, bool busy, const String& resetReason) {
  const bool forced = forcePoll_;
  if (!enabled() || !wifiConnected || busy || (!forced && int32_t(millis() - nextAttemptAt_) < 0)) return;
  forcePoll_ = false;
  JsonDocument heartbeat;
  heartbeat["firmware"] = "0.3.0";
  heartbeat["connectionId"] = connectionId_;
  heartbeat["uptimeSeconds"] = millis() / 1000;
  heartbeat["rssi"] = WiFi.RSSI();
  heartbeat["ip"] = WiFi.localIP().toString();
  heartbeat["resetReason"] = resetReason;
  heartbeat["mqtt"]["connected"] = mqttConnected_;
  heartbeat["mqtt"]["reconnectDelayMs"] = mqttReconnectDelayMs_;
  if (!mqttWakeCommandId_.isEmpty()) {
    heartbeat["mqtt"]["wakeCommandId"] = mqttWakeCommandId_;
    heartbeat["mqtt"]["wakePublishedAt"] = mqttWakePublishedAt_;
    heartbeat["mqtt"]["wakeReceivedAt"] = mqttWakeReceivedAt_;
  }
  if (recoveryPending()) {
    heartbeat["recovery"]["id"] = pendingRecoveryId_;
    heartbeat["recovery"]["state"] = "Unknown";
  }
  String body; serializeJson(heartbeat, body);
  String response; int status = 0;
  const bool ok = request("/api/device/poll", body, response, status);
  if (!ok) {
    connectionInterrupted();
    if (forced) nextAttemptAt_ = millis() + 5000;
    if (failures_ < 6) ++failures_;
    intervalMs_ = min<uint32_t>(kMaxBackoffMs, 60000UL << failures_);
    intervalMs_ = random(intervalMs_ * 3 / 4, intervalMs_ + 1);
    nextAttemptAt_ = millis() + intervalMs_;
    if (status == 401 || status == 403) Serial.println("API remota: autenticacion rechazada; no se ejecuta ningun comando.");
    else if (status == 0) Serial.println("API remota: fallo de hora, DNS, TLS o conexion; reintento con backoff.");
    else Serial.printf("API remota: respuesta HTTP %d; no se ejecuta ningun comando.\n", status);
    return;
  }
  failures_ = 0;
  intervalMs_ = random(290000, 310001);
  nextAttemptAt_ = millis() + intervalMs_;
  if (recoveryPending()) {
    mqttWakeCommandId_ = "";
    mqttWakePublishedAt_ = 0;
    mqttWakeReceivedAt_ = 0;
    Serial.println("Comando anterior incierto tras reinicio; el servidor lo marca Unknown y no se repetira.");
    persistRecovered();
    return;
  }
  JsonDocument reply;
  if (deserializeJson(reply, response) || !reply["ok"].as<bool>()) return;
  if (reply["command"].isNull()) {
    mqttWakeCommandId_ = "";
    mqttWakePublishedAt_ = 0;
    mqttWakeReceivedAt_ = 0;
    return;
  }
  JsonObject commandJson = reply["command"].as<JsonObject>();
  RemoteCommand command;
  command.id = commandJson["id"].as<const char*>();
  command.action = commandJson["action"].as<const char*>();
  command.expiresAt = commandJson["expiresAt"].as<uint64_t>();
  command.durationMs = commandJson["durationMs"] | uint16_t(1500);
  if (command.id.length() != 36 || command.action.isEmpty() || !commandHandler_) return;
  const bool morePending = reply["more"] | false;
  if (!mqttWakeCommandId_.isEmpty() && mqttWakeCommandId_ != command.id && morePending) forcePoll_ = true;
  else { mqttWakeCommandId_ = ""; mqttWakePublishedAt_ = 0; mqttWakeReceivedAt_ = 0; }
  if (morePending) forcePoll_ = true;
  if (command.action == "power_press" && !validPressDuration(command.durationMs)) {
    postAck(command.id, "Failed", "Duracion fuera del rango permitido.");
    return;
  }
  const time_t current = time(nullptr);
  if (command.expiresAt <= uint64_t(current) * 1000) {
    postAck(command.id, "Expired", "Comando vencido antes de su ejecucion.");
    return;
  }
  commandHandler_(command);
}
}
