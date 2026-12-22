# Device and MQTT protocol

## HTTPS device authentication

The device requests `/api/device/poll` and `/api/device/commands/<id>/ack` over HTTPS. The server must use its normal certificate validation; the ESP32 uses its embedded CA bundle. `setInsecure()` is forbidden.

Request headers:

- `X-Device-Id`: configured device identifier.
- `X-Device-Timestamp`: 10-digit Unix seconds; server rejects requests outside the configured 90-second window.
- `X-Device-Nonce`: 16–32 random bytes encoded as hexadecimal.
- `X-Device-Signature`: lowercase/uppercase hexadecimal HMAC-SHA256.

Canonical message (UTF-8):

```text
<deviceId>\n<timestamp>\n<nonce>\n<exact raw HTTP body>
```

The HMAC key is the operator-provisioned 32-byte value represented as 64 hexadecimal characters. The server compares signatures in constant time and records nonce use atomically in Redis. Never log the raw key, request signature or configuration form values.

The Windows heartbeat uses the same canonical structure but independent headers (`X-Windows-Device-Id`, `X-Windows-Timestamp`, `X-Windows-Nonce`, `X-Windows-Signature`) and a different secret.

## Commands and state

Supported physical action: `power_press` with duration 500–3000 ms (default 1500 ms), counted after the servo reaches the press position. `wol` sends a magic packet and does not prove Windows woke. Redis tracks the command and its expiration. Final/error states include `Completed`, `Failed`, `Expired`, `Cancelled`, and `Unknown`; uncertain execution is not automatically replayed.

The remote physical press is rejected if a recent Windows heartbeat reports the PC online. A completed press waits for a heartbeat with a new boot ID to confirm startup. No heartbeat does not confirm shutdown.

Redis also applies an atomic ten-minute cooldown to physical-press command creation. It is independent of the client idempotency key, so a new key cannot create another press during the cooldown. When Windows is `Unknown` or `Sin respuesta`, the browser confirmation warns that the PC may already be on and the press can change its power state. A missing heartbeat remains unknown, not proof of shutdown.

## MQTT wake hint

- Transport: MQTT 3.1.1 over TLS, port 8883.
- Topic: `remote-pc/<deviceId>/wake`.
- QoS: 1; `retain=false`; clean session.
- Payload: `{ "commandId", "commandCreatedAt", "publishedAt", "expiresAt" }` in Unix milliseconds.
- Client ID: per-device; use a unique publisher ID per Vercel publish.

The ESP32 checks topic, expiry, timestamp, retained flag and message size. It never moves the servo based on the payload. A valid hint only accelerates an authenticated HTTPS poll. On connection/reconnection the ESP32 polls HTTPS, but does not execute historical MQTT payloads. A physical command expires 15 seconds after creation, is bound to the latest Redis device connection generation, is claimed atomically, and is checked again by firmware just before action. The local Redis integration test executes the production enqueue, cancel, poll, acknowledgement and Windows-heartbeat Lua against isolated Redis and covers expiry, duplicate keys, state transitions, concurrency, replay, generation change, persistence across restart and Redis communication failure. A break and recovery that the device cannot observe within the short freshness window cannot be ruled out; commands should not be sent during unstable connectivity. Jittered HTTPS polling remains a slower fallback and may find the command already expired.

## ACL template

Create separate EMQX users per ESP32 and per web publisher. Example pattern, replacing the placeholder identifier with a random ID for your device:

- Device user: `SUBSCRIBE` only to `remote-pc/<deviceId>/wake`; no publish permission.
- Vercel publisher: `PUBLISH` only to `remote-pc/<deviceId>/wake`; no subscribe permission.
- Deny all other topics. No shared public broker or retained physical orders.
