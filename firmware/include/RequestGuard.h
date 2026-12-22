#pragma once
#include <cstdint>

namespace remote_pc {
class RequestGuard {
 public:
  explicit RequestGuard(uint32_t cooldownMs) : cooldownMs_(cooldownMs), lastMs_(0), used_(false) {}
  bool allow(uint32_t now) {
    if (used_ && uint32_t(now - lastMs_) < cooldownMs_) return false;
    used_ = true;
    lastMs_ = now;
    return true;
  }
 private:
  uint32_t cooldownMs_;
  uint32_t lastMs_;
  bool used_;
};

inline bool validWakeRequest(const char* method, bool authenticated, bool csrfValid,
                             uint32_t now, RequestGuard& guard) {
  if (!method || method[0] != 'P' || method[1] != 'O' || method[2] != 'S' || method[3] != 'T' || method[4] != '\0') return false;
  if (!authenticated || !csrfValid) return false;
  return guard.allow(now);
}
}
