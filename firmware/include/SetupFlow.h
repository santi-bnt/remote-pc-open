#pragma once

#include <cstdint>
#include <string>

namespace remote_pc {
struct SetupRecord {
  std::string ssid;
  std::string wifiPassword;
  std::string targetIp;
  std::string targetMac;
  std::string salt;
  std::string passhash;
};

enum class LandingPage { Setup, Dashboard };

LandingPage landingPage(bool configurationReady);
bool loginAllowed(bool configurationReady);
bool setupWindowOpen(bool configurationReady, bool physicallyAuthorized,
                     uint32_t now, uint32_t expiresAt);
bool isAllowedLocalOrigin(const std::string& origin, const std::string& stationIp,
                          const std::string& accessPointIp);
bool validTargetIPv4(const std::string& value);
bool validTargetMac(const std::string& value);
bool validSetupInput(const std::string& ssid, const std::string& wifiPassword,
                     const std::string& targetIp, const std::string& targetMac,
                     const std::string& adminPassword);
bool validSetupRecord(const SetupRecord& record);
std::string passwordMaterial(const std::string& salt, const std::string& password);

template <typename Store>
bool persistSetupRecord(Store& store, const SetupRecord& record) {
  if (!validSetupRecord(record)) return false;
  // The marker is committed false first and true last. An interrupted write
  // must leave the device in setup mode instead of enabling a partial login.
  if (!store.putBool("configured", false)) return false;
  if (!store.putString("ssid", record.ssid)) return false;
  if (!store.putString("wifi", record.wifiPassword)) return false;
  if (!store.putString("target_ip", record.targetIp)) return false;
  if (!store.putString("target_mac", record.targetMac)) return false;
  if (!store.putString("salt", record.salt)) return false;
  if (!store.putString("passhash", record.passhash)) return false;
  return store.putBool("configured", true);
}

template <typename Store>
bool loadSetupRecord(Store& store, SetupRecord& record) {
  if (!store.isKey("configured") || !store.getBool("configured")) return false;
  if (!store.isKey("ssid") || !store.isKey("wifi") ||
      !store.isKey("target_ip") || !store.isKey("target_mac") || !store.isKey("salt") ||
      !store.isKey("passhash")) return false;
  SetupRecord loaded{
      store.getString("ssid"), store.getString("wifi"),
      store.getString("target_ip"), store.getString("target_mac"), store.getString("salt"),
      store.getString("passhash")};
  if (!validSetupRecord(loaded)) return false;
  record = loaded;
  return true;
}
}
