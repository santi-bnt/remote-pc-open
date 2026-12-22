#pragma once
#include <cstdint>

namespace remote_pc {
constexpr uint8_t kServoMinAngle = 0;
constexpr uint8_t kServoMaxAngle = 90;
constexpr uint16_t kServoMinPulseUs = 1000;
constexpr uint16_t kServoMaxPulseUs = 2000;

inline bool validServoAngle(int angle) {
  return angle >= kServoMinAngle && angle <= kServoMaxAngle;
}

inline uint16_t servoPulseUs(uint8_t angle) {
  return static_cast<uint16_t>(kServoMinPulseUs +
      (static_cast<uint32_t>(angle) * (kServoMaxPulseUs - kServoMinPulseUs)) /
          kServoMaxAngle);
}

inline uint8_t nextServoAngle(uint8_t current, uint8_t target, uint8_t step = 2) {
  if (current < target) {
    const uint8_t remaining = static_cast<uint8_t>(target - current);
    return static_cast<uint8_t>(current + (remaining < step ? remaining : step));
  }
  if (current > target) {
    const uint8_t remaining = static_cast<uint8_t>(current - target);
    return static_cast<uint8_t>(current - (remaining < step ? remaining : step));
  }
  return current;
}
}
