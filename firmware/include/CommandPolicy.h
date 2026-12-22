#pragma once
#include <cstdint>
#include <string>

namespace remote_pc {
enum class CommandDecision { Accept, Unsupported, Expired, Duplicate, Busy };

#ifndef REMOTE_PC_API_HOST
#define REMOTE_PC_API_HOST "remote-pc.example.invalid"
#endif

inline bool isAllowedRemoteHost(const std::string& host) {
  return host == REMOTE_PC_API_HOST;
}

inline bool validPressDuration(uint32_t durationMs) {
  return durationMs >= 500 && durationMs <= 3000;
}

inline CommandDecision decideRemoteCommand(const std::string& action,
    const std::string& id, const std::string& lastId, bool busy,
    uint64_t nowMs, uint64_t expiresAtMs) {
  if (action != "power_press" && action != "wol") return CommandDecision::Unsupported;
  if (id.empty()) return CommandDecision::Unsupported;
  if (expiresAtMs <= nowMs) return CommandDecision::Expired;
  if (!lastId.empty() && id == lastId) return CommandDecision::Duplicate;
  if (busy) return CommandDecision::Busy;
  return CommandDecision::Accept;
}
}
