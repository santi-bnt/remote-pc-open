#include <unity.h>
#include <map>
#include <string>
#include <vector>
#include "NetworkUtils.h"
#include "RequestGuard.h"
#include "SetupFlow.h"
#include "ServoControl.h"
#include "CommandPolicy.h"
#include "MqttWakePolicy.h"

struct MemoryPreferences {
  explicit MemoryPreferences(std::map<std::string, std::string>& stringValues,
                             std::map<std::string, bool>& boolValues)
      : strings(stringValues), booleans(boolValues) {}
  std::map<std::string, std::string>& strings;
  std::map<std::string, bool>& booleans;
  std::vector<std::string> boolWrites;
  std::string failStringKey;
  bool putBool(const char* key, bool value) {
    booleans[key] = value;
    boolWrites.push_back(std::string(key) + (value ? "=true" : "=false"));
    return true;
  }
  bool putString(const char* key, const std::string& value) {
    if (failStringKey == key) return false;
    strings[key] = value;
    return true;
  }
  bool isKey(const char* key) const {
    return strings.count(key) || booleans.count(key);
  }
  bool getBool(const char* key) const {
    const auto found = booleans.find(key);
    return found != booleans.end() && found->second;
  }
  std::string getString(const char* key) const {
    const auto found = strings.find(key);
    return found == strings.end() ? std::string() : found->second;
  }
};

void test_magic_packet_is_102_bytes_with_sync_and_16_mac_repetitions() {
  const uint8_t mac[6] = {0x02, 0x00, 0x00, 0x00, 0x00, 0x01};
  uint8_t packet[remote_pc::kMagicPacketSize]{};
  TEST_ASSERT_TRUE(remote_pc::buildMagicPacket(mac, packet));
  for (int i = 0; i < 6; ++i) TEST_ASSERT_EQUAL_HEX8(0xFF, packet[i]);
  for (int repeat = 0; repeat < 16; ++repeat)
    for (int octet = 0; octet < 6; ++octet)
      TEST_ASSERT_EQUAL_HEX8(mac[octet], packet[6 + repeat * 6 + octet]);
}

void test_broadcast_for_documentation_host_slash_24() {
  const uint8_t ip[4] = {192, 0, 2, 59}, mask[4] = {255, 255, 255, 0};
  uint8_t out[4]{};
  TEST_ASSERT_TRUE(remote_pc::calculateBroadcast(ip, mask, out));
  TEST_ASSERT_EQUAL_UINT8(192, out[0]); TEST_ASSERT_EQUAL_UINT8(0, out[1]);
  TEST_ASSERT_EQUAL_UINT8(2, out[2]); TEST_ASSERT_EQUAL_UINT8(255, out[3]);
}

void test_broadcast_rejects_non_contiguous_mask_and_network_address() {
  const uint8_t ip[4] = {192, 168, 1, 0}, bad[4] = {255, 0, 255, 0}, mask[4] = {255, 255, 255, 0};
  uint8_t out[4]{};
  TEST_ASSERT_FALSE(remote_pc::calculateBroadcast(ip, bad, out));
  TEST_ASSERT_FALSE(remote_pc::calculateBroadcast(ip, mask, out));
}

void test_wake_request_requires_post_auth_csrf_and_cooldown() {
  remote_pc::RequestGuard guard(15000);
  TEST_ASSERT_FALSE(remote_pc::validWakeRequest("GET", true, true, 1, guard));
  TEST_ASSERT_FALSE(remote_pc::validWakeRequest("POST", false, true, 1, guard));
  TEST_ASSERT_FALSE(remote_pc::validWakeRequest("POST", true, false, 1, guard));
  TEST_ASSERT_TRUE(remote_pc::validWakeRequest("POST", true, true, 1, guard));
  TEST_ASSERT_FALSE(remote_pc::validWakeRequest("POST", true, true, 14999, guard));
  TEST_ASSERT_TRUE(remote_pc::validWakeRequest("POST", true, true, 15001, guard));
}

void test_first_visit_shows_setup_without_requiring_an_existing_login() {
  TEST_ASSERT_EQUAL_INT(static_cast<int>(remote_pc::LandingPage::Setup),
                        static_cast<int>(remote_pc::landingPage(false)));
  TEST_ASSERT_FALSE(remote_pc::loginAllowed(false));
  TEST_ASSERT_EQUAL_INT(static_cast<int>(remote_pc::LandingPage::Dashboard),
                        static_cast<int>(remote_pc::landingPage(true)));
  TEST_ASSERT_TRUE(remote_pc::loginAllowed(true));
}

void test_setup_window_requires_physical_authorization_and_expires() {
  TEST_ASSERT_FALSE(remote_pc::setupWindowOpen(false, false, 100, 1000));
  TEST_ASSERT_TRUE(remote_pc::setupWindowOpen(false, true, 100, 1000));
  TEST_ASSERT_FALSE(remote_pc::setupWindowOpen(false, true, 1000, 1000));
  TEST_ASSERT_FALSE(remote_pc::setupWindowOpen(true, true, 100, 1000));
}

void test_local_origin_matches_only_the_current_sta_or_setup_ap_ip() {
  TEST_ASSERT_TRUE(remote_pc::isAllowedLocalOrigin("http://192.0.2.20", "192.0.2.20", "0.0.0.0"));
  TEST_ASSERT_TRUE(remote_pc::isAllowedLocalOrigin("http://192.168.4.1", "0.0.0.0", "192.168.4.1"));
  TEST_ASSERT_FALSE(remote_pc::isAllowedLocalOrigin("http://attacker.example", "192.0.2.20", "192.168.4.1"));
  TEST_ASSERT_FALSE(remote_pc::isAllowedLocalOrigin("http://192.0.2.20.attacker.example", "192.0.2.20", "192.168.4.1"));
  TEST_ASSERT_FALSE(remote_pc::isAllowedLocalOrigin("http://192.0.2.20:8080", "192.0.2.20", "192.168.4.1"));
  TEST_ASSERT_FALSE(remote_pc::isAllowedLocalOrigin("http://192.0.2.20:80", "192.0.2.20", "192.168.4.1"));
  TEST_ASSERT_FALSE(remote_pc::isAllowedLocalOrigin("not-an-origin", "192.0.2.20", "192.168.4.1"));
  TEST_ASSERT_FALSE(remote_pc::isAllowedLocalOrigin("https://192.0.2.20", "192.0.2.20", "192.168.4.1"));
  TEST_ASSERT_FALSE(remote_pc::isAllowedLocalOrigin("http://192.0.2.20/", "192.0.2.20", "192.168.4.1"));
  TEST_ASSERT_FALSE(remote_pc::isAllowedLocalOrigin("", "192.0.2.20", "192.168.4.1"));
  TEST_ASSERT_FALSE(remote_pc::isAllowedLocalOrigin("http://0.0.0.0", "0.0.0.0", "0.0.0.0"));
}

void test_setup_input_preserves_url_form_special_characters_and_validates_lengths() {
  const std::string ssid = "Home+Lab&1=%";
  const std::string wifi = "W!fi+pass&code=%42";
  const std::string admin = "Admin+pass&phrase=%42";
  TEST_ASSERT_TRUE(remote_pc::validSetupInput(ssid, wifi, "192.0.2.59", "02:00:00:00:00:01", admin));
  TEST_ASSERT_FALSE(remote_pc::validSetupInput(ssid, wifi, "192.0.2.59", "FF:FF:FF:FF:FF:FF", admin));
  TEST_ASSERT_FALSE(remote_pc::validSetupInput(ssid, "short", "192.0.2.59", "02:00:00:00:00:01", admin));
  TEST_ASSERT_FALSE(remote_pc::validSetupInput(ssid, wifi, "192.0.2.59", "02:00:00:00:00:01", "short"));
  const auto material = remote_pc::passwordMaterial("00112233445566778899aabbccddeeff", admin);
  TEST_ASSERT_EQUAL_STRING("00112233445566778899aabbccddeeffAdmin+pass&phrase=%42", material.c_str());
}

void test_setup_nvs_transaction_survives_restart_and_stores_salt_hash() {
  const remote_pc::SetupRecord expected{
      "Home+Lab&1=%", "W!fi+pass&code=%42", "192.0.2.59", "02:00:00:00:00:01",
      "00112233445566778899aabbccddeeff",
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"};
  std::map<std::string, std::string> strings;
  std::map<std::string, bool> booleans;
  MemoryPreferences beforeRestart(strings, booleans);
  TEST_ASSERT_TRUE(remote_pc::persistSetupRecord(beforeRestart, expected));
  TEST_ASSERT_EQUAL_STRING("configured=false", beforeRestart.boolWrites.front().c_str());
  TEST_ASSERT_EQUAL_STRING("configured=true", beforeRestart.boolWrites.back().c_str());

  MemoryPreferences afterRestart(strings, booleans);
  remote_pc::SetupRecord actual;
  TEST_ASSERT_TRUE(remote_pc::loadSetupRecord(afterRestart, actual));
  TEST_ASSERT_EQUAL_STRING(expected.ssid.c_str(), actual.ssid.c_str());
  TEST_ASSERT_EQUAL_STRING(expected.wifiPassword.c_str(), actual.wifiPassword.c_str());
  TEST_ASSERT_EQUAL_STRING(expected.targetMac.c_str(), actual.targetMac.c_str());
  TEST_ASSERT_EQUAL_STRING(expected.salt.c_str(), actual.salt.c_str());
  TEST_ASSERT_EQUAL_STRING(expected.passhash.c_str(), actual.passhash.c_str());
  TEST_ASSERT_TRUE(remote_pc::loginAllowed(true));
}

void test_incomplete_nvs_write_never_marks_configuration_ready() {
  remote_pc::SetupRecord record{
      "Home", "WiFi-password", "192.0.2.59", "02:00:00:00:00:01",
      "00112233445566778899aabbccddeeff",
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"};
  std::map<std::string, std::string> strings;
  std::map<std::string, bool> booleans;
  MemoryPreferences interrupted(strings, booleans);
  interrupted.failStringKey = "passhash";
  TEST_ASSERT_FALSE(remote_pc::persistSetupRecord(interrupted, record));
  TEST_ASSERT_FALSE(interrupted.getBool("configured"));
  remote_pc::SetupRecord loaded;
  TEST_ASSERT_FALSE(remote_pc::loadSetupRecord(interrupted, loaded));
  TEST_ASSERT_EQUAL_INT(static_cast<int>(remote_pc::LandingPage::Setup),
                        static_cast<int>(remote_pc::landingPage(false)));
}

void test_open_wifi_network_can_persist_an_empty_wifi_password() {
  const remote_pc::SetupRecord expected{
      "OpenNet", "", "192.0.2.59", "02:00:00:00:00:01", "00112233445566778899aabbccddeeff",
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"};
  std::map<std::string, std::string> strings;
  std::map<std::string, bool> booleans;
  MemoryPreferences store(strings, booleans);
  TEST_ASSERT_TRUE(remote_pc::validSetupRecord(expected));
  TEST_ASSERT_TRUE(remote_pc::persistSetupRecord(store, expected));
  remote_pc::SetupRecord loaded;
  TEST_ASSERT_TRUE(remote_pc::loadSetupRecord(store, loaded));
  TEST_ASSERT_EQUAL_STRING("", loaded.wifiPassword.c_str());
}

void test_servo_angles_are_bounded_and_map_to_safe_pulse_widths() {
  TEST_ASSERT_FALSE(remote_pc::validServoAngle(-1));
  TEST_ASSERT_TRUE(remote_pc::validServoAngle(0));
  TEST_ASSERT_TRUE(remote_pc::validServoAngle(90));
  TEST_ASSERT_FALSE(remote_pc::validServoAngle(91));
  TEST_ASSERT_EQUAL_UINT16(1000, remote_pc::servoPulseUs(0));
  TEST_ASSERT_EQUAL_UINT16(1333, remote_pc::servoPulseUs(30));
  TEST_ASSERT_EQUAL_UINT16(1666, remote_pc::servoPulseUs(60));
  TEST_ASSERT_EQUAL_UINT16(2000, remote_pc::servoPulseUs(90));
  TEST_ASSERT_EQUAL_UINT8(32, remote_pc::nextServoAngle(30, 90));
  TEST_ASSERT_EQUAL_UINT8(28, remote_pc::nextServoAngle(30, 0));
  TEST_ASSERT_EQUAL_UINT8(31, remote_pc::nextServoAngle(30, 31));
  TEST_ASSERT_EQUAL_UINT8(30, remote_pc::nextServoAngle(30, 30));
}

void test_remote_command_policy_rejects_duplicate_and_expired_commands() {
  using remote_pc::CommandDecision;
  TEST_ASSERT_EQUAL(static_cast<int>(CommandDecision::Accept), static_cast<int>(remote_pc::decideRemoteCommand("power_press", "id-1", "", false, 1000, 2000)));
  TEST_ASSERT_EQUAL(static_cast<int>(CommandDecision::Duplicate), static_cast<int>(remote_pc::decideRemoteCommand("wol", "id-1", "id-1", false, 1000, 2000)));
  TEST_ASSERT_EQUAL(static_cast<int>(CommandDecision::Expired), static_cast<int>(remote_pc::decideRemoteCommand("wol", "id-2", "", false, 2000, 2000)));
}

void test_remote_api_host_allowlist_accepts_only_production_domain() {
  TEST_ASSERT_TRUE(remote_pc::isAllowedRemoteHost("remote-pc.example.invalid"));
  TEST_ASSERT_FALSE(remote_pc::isAllowedRemoteHost("web-invalid.vercel.app"));
  TEST_ASSERT_FALSE(remote_pc::isAllowedRemoteHost("remote-pc.example.invalid.attacker.example"));
  TEST_ASSERT_FALSE(remote_pc::isAllowedRemoteHost("preview-remote-pc.example.invalid"));
}

void test_remote_command_policy_rejects_unknown_actions_and_busy_servo() {
  using remote_pc::CommandDecision;
  TEST_ASSERT_EQUAL(static_cast<int>(CommandDecision::Unsupported), static_cast<int>(remote_pc::decideRemoteCommand("shutdown", "id-1", "", false, 1, 2)));
  TEST_ASSERT_EQUAL(static_cast<int>(CommandDecision::Busy), static_cast<int>(remote_pc::decideRemoteCommand("power_press", "id-1", "", true, 1, 2)));
}

void test_remote_press_duration_is_bounded() {
  TEST_ASSERT_FALSE(remote_pc::validPressDuration(499));
  TEST_ASSERT_TRUE(remote_pc::validPressDuration(500));
  TEST_ASSERT_TRUE(remote_pc::validPressDuration(1500));
  TEST_ASSERT_TRUE(remote_pc::validPressDuration(3000));
  TEST_ASSERT_FALSE(remote_pc::validPressDuration(3001));
}

void test_mqtt_wake_hint_requires_valid_id_and_unexpired_order() {
  const std::string id = "123e4567-e89b-42d3-a456-426614174000";
  TEST_ASSERT_TRUE(remote_pc::validMqttWakeHint(id, 1000, 1100, 361000, 1200));
  TEST_ASSERT_FALSE(remote_pc::validMqttWakeHint("bad-id", 1000, 1100, 361000, 1200));
  TEST_ASSERT_FALSE(remote_pc::validMqttWakeHint(id, 1000, 1100, 1199, 1200));
  TEST_ASSERT_FALSE(remote_pc::validMqttWakeHint(id, 1000, 2000, 362000, 1100));
  TEST_ASSERT_FALSE(remote_pc::validMqttWakeHint(id, 1000, 1100, 500000, 1200));
}

int main(int, char**) {
  UNITY_BEGIN();
  RUN_TEST(test_magic_packet_is_102_bytes_with_sync_and_16_mac_repetitions);
  RUN_TEST(test_broadcast_for_documentation_host_slash_24);
  RUN_TEST(test_broadcast_rejects_non_contiguous_mask_and_network_address);
  RUN_TEST(test_wake_request_requires_post_auth_csrf_and_cooldown);
  RUN_TEST(test_first_visit_shows_setup_without_requiring_an_existing_login);
  RUN_TEST(test_setup_window_requires_physical_authorization_and_expires);
  RUN_TEST(test_local_origin_matches_only_the_current_sta_or_setup_ap_ip);
  RUN_TEST(test_setup_input_preserves_url_form_special_characters_and_validates_lengths);
  RUN_TEST(test_setup_nvs_transaction_survives_restart_and_stores_salt_hash);
  RUN_TEST(test_incomplete_nvs_write_never_marks_configuration_ready);
  RUN_TEST(test_open_wifi_network_can_persist_an_empty_wifi_password);
  RUN_TEST(test_servo_angles_are_bounded_and_map_to_safe_pulse_widths);
  RUN_TEST(test_remote_command_policy_rejects_duplicate_and_expired_commands);
  RUN_TEST(test_remote_api_host_allowlist_accepts_only_production_domain);
  RUN_TEST(test_remote_command_policy_rejects_unknown_actions_and_busy_servo);
  RUN_TEST(test_remote_press_duration_is_bounded);
  RUN_TEST(test_mqtt_wake_hint_requires_valid_id_and_unexpired_order);
  return UNITY_END();
}
