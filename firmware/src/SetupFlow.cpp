#include "SetupFlow.h"

namespace remote_pc {
namespace {
bool validHex(const std::string& value, size_t expectedLength) {
  if (value.size() != expectedLength) return false;
  for (unsigned char c : value) {
    const bool digit = c >= '0' && c <= '9';
    const bool lower = c >= 'a' && c <= 'f';
    const bool upper = c >= 'A' && c <= 'F';
    if (!digit && !lower && !upper) return false;
  }
  return true;
}
bool validWifiPassword(const std::string& value) {
  return value.empty() || (value.size() >= 8 && value.size() <= 63);
}
}

LandingPage landingPage(bool configurationReady) {
  return configurationReady ? LandingPage::Dashboard : LandingPage::Setup;
}

bool loginAllowed(bool configurationReady) { return configurationReady; }

bool setupWindowOpen(bool configurationReady, bool physicallyAuthorized,
                     uint32_t now, uint32_t expiresAt) {
  return !configurationReady && physicallyAuthorized &&
         static_cast<int32_t>(expiresAt - now) > 0;
}

bool isAllowedLocalOrigin(const std::string& origin, const std::string& stationIp,
                          const std::string& accessPointIp) {
  if (origin.empty()) return false;
  const auto matchesIp = [&origin](const std::string& ip) {
    return !ip.empty() && ip != "0.0.0.0" && origin == "http://" + ip;
  };
  return matchesIp(stationIp) || matchesIp(accessPointIp);
}

bool validTargetIPv4(const std::string& value) {
  uint16_t octets[4]{};
  size_t octet = 0, digits = 0;
  for (char c : value) {
    if (c >= '0' && c <= '9') {
      if (++digits > 3) return false;
      octets[octet] = uint16_t(octets[octet] * 10 + (c - '0'));
      if (octets[octet] > 255) return false;
    } else if (c == '.' && digits > 0 && octet < 3) {
      ++octet; digits = 0;
    } else {
      return false;
    }
  }
  if (octet != 3 || digits == 0) return false;
  return octets[0] != 0 && octets[0] != 127 && octets[0] < 224;
}
bool validTargetMac(const std::string& value) {
  if (value.size() != 17) return false;
  uint8_t first = 0;
  for (size_t i = 0; i < value.size(); ++i) {
    if (i % 3 == 2) { if (value[i] != ':') return false; continue; }
    const char c = value[i];
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'))) return false;
    if (i < 2) first = uint8_t((first << 4) | (c <= '9' ? c - '0' : (c | 32) - 'a' + 10));
  }
  return first != 0 && (first & 1) == 0;
}

bool validSetupInput(const std::string& ssid, const std::string& wifiPassword,
                     const std::string& targetIp, const std::string& targetMac,
                     const std::string& adminPassword) {
  return !ssid.empty() && ssid.size() <= 32 && validWifiPassword(wifiPassword) &&
         validTargetIPv4(targetIp) && validTargetMac(targetMac) && adminPassword.size() >= 16;
}

bool validSetupRecord(const SetupRecord& record) {
  return !record.ssid.empty() && record.ssid.size() <= 32 &&
         validWifiPassword(record.wifiPassword) && validTargetIPv4(record.targetIp) && validTargetMac(record.targetMac) &&
         validHex(record.salt, 32) && validHex(record.passhash, 64);
}

std::string passwordMaterial(const std::string& salt, const std::string& password) {
  return salt + password;
}
}
