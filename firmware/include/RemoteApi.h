#pragma once
#include <Arduino.h>
#include <Preferences.h>
#include <functional>

namespace remote_pc {
struct RemoteCommand {
  String id;
  String action;
  uint64_t expiresAt = 0;
  uint16_t durationMs = 1500;
};

class RemoteApi {
 public:
  using CommandHandler = std::function<void(const RemoteCommand&)>;
  explicit RemoteApi(Preferences& preferences);
  void setCommandHandler(CommandHandler handler);
  void begin();
  void requestImmediatePoll(const String& commandId = "", uint64_t publishedAt = 0, uint64_t receivedAt = 0);
  void setMqttStatus(bool connected, uint32_t reconnectDelayMs);
  void connectionInterrupted();
  void loop(bool wifiConnected, bool busy, const String& resetReason);
  bool enabled() const;
  bool acknowledge(const String& id, const char* state, const char* message);
  bool persistExecuting(const String& id);
  bool persistFinished(const String& id);
  bool persistRecovered();
  bool recoveryPending() const;
  String recoveryId() const;
  uint32_t retryDelayMs() const;

 private:
  bool request(const String& path, const String& body, String& response, int& status);
  bool postAck(const String& id, const char* state, const char* message);
  Preferences& prefs_;
  CommandHandler commandHandler_;
  String baseUrl_, deviceId_, secret_, connectionId_;
  String pendingRecoveryId_;
  uint32_t nextAttemptAt_ = 0;
  uint32_t intervalMs_ = 60000;
  uint8_t failures_ = 0;
  volatile bool forcePoll_ = false;
  bool mqttConnected_ = false;
  uint32_t mqttReconnectDelayMs_ = 0;
  String mqttWakeCommandId_;
  uint64_t mqttWakePublishedAt_ = 0;
  uint64_t mqttWakeReceivedAt_ = 0;
};
}
