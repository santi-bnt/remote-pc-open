# Security policy

## Reporting

Do not publish an exploitable vulnerability with credentials, broker details, device identifiers or live request samples. Report security issues privately to the project maintainer through the GitHub Security Advisories/private reporting mechanism when enabled. Include affected version, impact and a safe reproduction. Do not test against someone else's device or service.

## Security design

- Google OAuth access is allowlisted by a verified email configured by the operator; no public signup is intended.
- Browser mutations require an authorized server session, CSRF token and same-origin `Origin`.
- ESP32 and Windows agent use independent HMAC credentials, timestamp/nonce checks and HTTPS with certificate validation.
- MQTT/TLS uses separate publisher and device credentials with topic-scoped ACLs. Messages are not retained and are not physical commands.
- Redis stores durable command state and performs atomic claim/idempotency operations. Commands expire. Uncertain physical actions are not replayed.
- ESP32 stores local credentials in NVS. NVS encryption is not enabled by this project; physical access can expose device configuration.
- The Windows agent is telemetry-only. Its service is optional, not installed automatically, and may be blocked by Smart App Control/Application Control. Never disable or bypass Windows protections.
- Servo output is bounded, returns to rest, and must not move at boot or reconnection. Software cannot prove a mount is mechanically safe.
- Physical presses have a Redis-atomic ten-minute cooldown independent of client idempotency keys. If Windows is unknown, the browser warns that it may already be on; a press can change the state of an already-running computer.

## Deployment responsibilities

Each operator owns their OAuth, Redis, MQTT and Vercel accounts, credentials, ACLs, quota controls, privacy decisions and hardware validation. Do not reuse secrets or provider projects between installations. Configure provider spend controls deliberately; plan quotas may change and exhaustion can stop communication. This project does not promise free unlimited service.

## Scope limits

No router port opening, UPnP exposure, public shared broker, credential sharing, forced shutdown, arbitrary Windows command channel, account-wide telemetry, camera/microphone/screen access or offline physical action is intended. A missing Windows heartbeat must remain unknown, never a shutdown confirmation.
