# Known limitations

- The 3-second MQTT response has only been reported for a private prototype and is not a benchmark or latency promise. HTTPS fallback is intentionally much slower and uses a jittered interval near five minutes.
- Physical S0/S4/S5 startup depends on computer firmware, wireless adapter power behavior, OS configuration and the mechanical button path. Wake-on-LAN delivery does not prove the computer woke.
- The optional Windows service has not been validated on every Windows policy configuration and may be blocked by Smart App Control/Application Control. Do not disable policy or use a script host to evade it.
- Windows telemetry fields may be unavailable. A missing heartbeat cannot establish shutdown.
- A physical press is rate-limited to one request per ten minutes in Redis. With an unknown Windows state, an operator must acknowledge that the machine might already be on; this cooldown reduces duplicate presses but cannot determine the correct button action without a heartbeat.
- NVS encryption is not configured by this firmware. Someone with physical flash access may recover stored configuration.
- The firmware CA bundle can become stale and requires reviewed regeneration.
- Servo pulse bounds do not guarantee safe geometry or a suitable power supply. Each computer needs its own measured, removable mount and release test. No CAD/STL is included.
- Free service limits and terms change; quotas can stop functions, Redis access or MQTT. There is no unlimited-free-service guarantee or SLA.
- The optional web dashboard needs internet and configured provider services. The local ESP32 interface remains available on the LAN, but it does not provide remote access by itself.
- No camera, microphone, screen, battery-temperature or arbitrary command features are included.
