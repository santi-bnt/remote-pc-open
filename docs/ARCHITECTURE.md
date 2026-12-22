# Architecture

## Components and trust boundaries

```mermaid
sequenceDiagram
  actor U as Phone browser
  participant V as Vercel Next.js API
  participant R as Upstash Redis
  participant M as EMQX MQTT/TLS
  participant E as ESP32
  participant S as Servo
  participant W as Optional Windows agent
  U->>V: OAuth session + CSRF protected request
  V->>R: Atomically create command/idempotency state
  V->>M: QoS 1, retain=false wake hint
  M-->>E: Topic-scoped hint
  E->>V: HTTPS poll, HMAC + timestamp + nonce
  V->>R: Atomic command claim and state update
  V-->>E: Claimed command, expiry and duration
  E->>S: Bounded motion after validation
  E->>V: HTTPS acknowledgement with HMAC
  V->>R: Final state/event
  W->>V: Separate signed heartbeat (optional)
  V->>R: Heartbeat, boot ID, uptime, power fields
```

The Vercel route is the public API surface. No device web server is exposed outside the home LAN. The ESP32 only makes outbound HTTPS/MQTT-TLS connections. Vercel writes durable command state to Redis before it publishes the MQTT hint. The hint contains no actuator authority: the ESP32 immediately performs a signed HTTPS poll, and Redis atomically decides which command may be claimed.

The MQTT publisher and each device have separate credentials and narrow ACLs. The ESP32 subscribes only to `remote-pc/<deviceId>/wake`; the Vercel user can publish only to that device's wake topic. Use clean sessions and retained messages disabled. HTTPS polling remains a slower fallback. Commands expire after 15 seconds, are bound to a connection generation, consumed atomically in Redis and checked again by firmware. GitHub Actions executes the production Lua against disposable Redis 7.4.2. This does not verify a provider deployment or physical reconnect behavior; hardware acceptance remains pending.

The optional Windows agent reports heartbeats over HTTPS with a different HMAC secret. It reads boot ID, uptime and system power status. It does not receive commands. Absence of a heartbeat means unknown/not responding, not a confirmed shutdown.

## Data flow

1. User signs in with Google. The application admits only the configured, verified allowlist address.
2. A CSRF-protected action is rate-limited and atomically queued in Redis with UUID, action, creation time, expiry and initial status.
3. Vercel publishes a short-lived MQTT wake notification. Publish success does not mean the device received, claimed or executed the command.
4. Device poll requests include `X-Device-Id`, `X-Device-Timestamp`, `X-Device-Nonce`, and `X-Device-Signature`. The HMAC canonical text is `deviceId + newline + timestamp + newline + nonce + newline + raw request body`.
5. Server verifies HTTPS, timestamp window and signature, atomically consumes the nonce and claims unexpired work in Redis.
6. Firmware validates action, ID, deadline, servo duration and local dedupe marker before actuation; then returns to rest and acknowledges.
7. Acknowledgement and optional Windows boot heartbeat update the same command history. Unknown execution is never retried automatically.

## Deployment model

Use each provider account under its own terms. Current free allowances and estimate assumptions are documented in [DEPLOYMENT.md](DEPLOYMENT.md). Do not treat quotas as unlimited or as an SLA. The remote dashboard can become unavailable when a provider quota or deployment is paused; local ESP32 setup/dashboard is the recovery path.
