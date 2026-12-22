#include "NetworkUtils.h"

namespace remote_pc {
bool buildMagicPacket(const uint8_t mac[6], uint8_t out[kMagicPacketSize]) {
  if (mac == nullptr || out == nullptr) return false;
  for (size_t i = 0; i < 6; ++i) out[i] = 0xFF;
  for (size_t repeat = 0; repeat < 16; ++repeat)
    for (size_t octet = 0; octet < 6; ++octet)
      out[6 + repeat * 6 + octet] = mac[octet];
  return true;
}

bool validIPv4AndMask(const uint8_t ip[4], const uint8_t mask[4]) {
  if (!ip || !mask || ip[0] == 0 || ip[0] >= 224 || ip[0] == 127) return false;
  uint32_t m = (uint32_t(mask[0]) << 24) | (uint32_t(mask[1]) << 16) |
               (uint32_t(mask[2]) << 8) | mask[3];
  if (m == 0 || m == 0xFFFFFFFFu) return false;
  const uint32_t inverted = ~m;
  return (inverted & (inverted + 1u)) == 0;
}

bool calculateBroadcast(const uint8_t ip[4], const uint8_t mask[4], uint8_t out[4]) {
  if (!out || !validIPv4AndMask(ip, mask)) return false;
  bool hasHostBits = false;
  for (size_t i = 0; i < 4; ++i) {
    out[i] = uint8_t(ip[i] | uint8_t(~mask[i]));
    hasHostBits |= (ip[i] & uint8_t(~mask[i])) != 0;
  }
  return hasHostBits;
}
}
