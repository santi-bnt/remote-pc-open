#pragma once
#include <cstddef>
#include <cstdint>
#include <string>

namespace remote_pc {

inline bool validMqttCommandId(const std::string& id) {
  if (id.size() != 36) return false;
  for (std::size_t i = 0; i < id.size(); ++i) {
    const char c = id[i];
    if (i == 8 || i == 13 || i == 18 || i == 23) { if (c != '-') return false; }
    else if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'))) return false;
  }
  return true;
}

inline bool validMqttWakeHint(const std::string& id, uint64_t commandCreatedAt,
    uint64_t publishedAt, uint64_t expiresAt, uint64_t receivedAt) {
  if (!validMqttCommandId(id) || !commandCreatedAt || !publishedAt || !receivedAt) return false;
  if (publishedAt < commandCreatedAt && commandCreatedAt - publishedAt > 5000) return false;
  if (receivedAt < publishedAt || expiresAt <= receivedAt || expiresAt <= publishedAt) return false;
  return expiresAt - publishedAt <= 360000 && receivedAt - publishedAt <= 360000;
}

}  // namespace remote_pc
