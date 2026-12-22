#pragma once
#include <cstddef>
#include <cstdint>

namespace remote_pc {
using MacAddress = uint8_t[6];
constexpr size_t kMagicPacketSize = 102;

bool buildMagicPacket(const uint8_t mac[6], uint8_t out[kMagicPacketSize]);
bool calculateBroadcast(const uint8_t ip[4], const uint8_t mask[4], uint8_t out[4]);
bool validIPv4AndMask(const uint8_t ip[4], const uint8_t mask[4]);
}
