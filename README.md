# Remote PC

Remote PC is a self-hostable, personal IoT system for requesting a short press of a computer's physical power button from a phone. A Wi-Fi ESP32 provides local control and a removable servo actuator. An optional web service relays authenticated commands over MQTT/TLS and HTTPS without opening inbound ports on the home router.

The project separates **command delivery** from **physical execution**: Redis is the command-state authority, MQTT is only a short-lived wake hint, and the ESP32 claims work using authenticated HTTPS before any actuator action. A separate experimental Windows agent reports system state; it cannot execute remote commands.

> Safety: this software can physically press a computer button. Keep the servo disconnected or mechanically unloaded during setup. Do not install a linkage until it releases safely on power loss and cannot block ventilation or damage the computer.

## Current project state

- Release track: **experimental source release**. This is not a finished or physically verified V1. No universal mounting design or supported computer power-state behavior is claimed.
- Implemented: ESP32 local dashboard, Wi-Fi setup, Wake-on-LAN, SG90-compatible servo calibration/control, Next.js web/API, Google allowlist auth, Upstash Redis command state, MQTT/TLS wake hints, HMAC device authentication, tests, and a telemetry-only Windows agent.
- Verified in CI for the source release: native firmware tests, ESP32 compile, Redis Lua integration, web typecheck/lint/unit/Playwright/build, Gitleaks, and Windows-agent build/self-tests. These do not validate a provider deployment, installed Windows service, or physical computer/servo behavior.
- Physical acceptance remains pending: startup-without-motion, servo power and mechanical release, Wake-on-LAN, Windows S0/S4/S5 behavior, mobile-data operation, Wi-Fi/router recovery, ESP32 power-loss recovery, and unauthorized-command rejection must be tested on each installation. Follow [the acceptance protocol](docs/HARDWARE_ACCEPTANCE_TEST.md), log observed results, and do not treat a sent command or servo press as proof Windows started.
- Experimental/optional: Windows service. Smart App Control or another Application Control policy may block unsigned executables. Do not disable or bypass it. Check [Windows agent notes](windows-agent/README.md) before use.
- Not included: CAD/STL, validated computer-specific bracket, production service deployment, device credentials, private dashboards/screenshots, or an auto-shutdown feature.

No benchmark is claimed. A preliminary MQTT response near 3 seconds has been reported in a private prototype compared with roughly 180 seconds using earlier polling; it is not a statistical measurement or guarantee.

Provider integration and usage have not been independently verified for this release. Service limits and free-tier availability can change. MQTT is required for timely remote delivery: physical commands expire after 15 seconds, while the HTTPS fallback poll is about five minutes. If MQTT is unavailable, a remote command will usually expire without execution.

## Architecture

```mermaid
flowchart LR
  phone[Phone / PWA] -->|HTTPS + user session + CSRF| app[Vercel Next.js API]
  app -->|atomic queue, state, limits| redis[(Upstash Redis)]
  app -->|unretained MQTT/TLS wake hint| broker[Private EMQX deployment]
  broker -->|hint only| esp[ESP32]
  esp -->|outbound HTTPS + HMAC poll/ack| app
  esp -->|GPIO13 PWM only after explicit command| servo[Servo]
  win[Optional Windows heartbeat agent] -->|outbound HTTPS + separate HMAC| app
```

See [architecture](docs/ARCHITECTURE.md), [protocol](docs/PROTOCOL.md), [installation](docs/INSTALL.md), and [security](docs/SECURITY_SETUP.md).

## Quick start

1. Review the hardware warning and wiring in [hardware/README.md](hardware/README.md). Use a regulated servo supply with common ground; do not start with a computer attached.
2. Create your own Vercel, Upstash Redis, Google OAuth and EMQX accounts if you choose the remote dashboard. Current published free quotas and limits are listed in [service setup](docs/DEPLOYMENT.md); free tiers can change and may stop at a quota.
3. Deploy the web app from this repository to your own Vercel project. Configure your own environment using [`web/.env.example`](web/.env.example), configure your Google OAuth callback for your deployment, and keep all real values in the provider's secret manager.
4. Create your own Redis database and EMQX Serverless deployment. Leave billing at `$0` if that is your requirement. Create separate credentials and minimal ACLs for the web publisher and each ESP32; use TLS port 8883.
5. Before building firmware, change the default `REMOTE_PC_API_HOST` build flag in `platformio.ini` to the exact hostname of your own HTTPS deployment. Do not widen this allowlist; TLS/HMAC protect different risks.
6. Compile and test with the commands in [firmware setup](docs/FIRMWARE.md). Provision Wi-Fi and device secrets only through the local setup flow. Do not commit NVS dumps or local configuration.
7. Validate servo motion without a linkage. Test computer states only after mechanical release, power stability, button geometry and independent ESP32 power have been confirmed.

Follow [the full installation guide](docs/INSTALL.md) for exact setup. Do not copy values or configuration from another user's deployment.

## Monorepo

```text
firmware/          ESP32 PlatformIO Arduino C++ firmware and tests
web/               Next.js, Auth.js, API, dashboard, PWA and Playwright
windows-agent/     Optional Windows heartbeat-only service
hardware/          Reference wiring, BOM and mechanical safety notes
scripts/           Secret generation, usage estimator and CA bundle tools
docs/              Architecture, protocol, installation and security guides
.github/workflows/ CI for firmware, web and Windows agent checks
```

## Development checks

```powershell
python -m platformio test -e native
python -m platformio run -e esp32dev
python scripts/test-redis-lua.py # requires redis-server and redis-cli; starts disposable local Redis

Set-Location web
npm ci
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run build
Set-Location ..

# Optional Windows agent build/self-test; these commands do not install a service.
dotnet build windows-agent/RemotePcWindowsAgent.csproj -c Release
dotnet run --project windows-agent/RemotePcWindowsAgent.csproj -c Release --no-build -- --self-test
powershell -NoProfile -File windows-agent/test-provision-secret.ps1
powershell -NoProfile -File windows-agent/test-install-acl.ps1
```

## Project boundaries

- There is no public broker, port forwarding, UPnP, arbitrary Windows command execution or forced shutdown. A physical command expires 15 seconds after creation and is bound to the current ESP32 connection generation. Redis consumes it atomically; the firmware checks its expiry again before actuation. If MQTT delivery or HTTPS poll misses the short window, it expires and must be requested again manually. This bounds stale delivery but cannot prove continuous connectivity between observations.
- No key, token, email, private host, IP/MAC, hardware serial or NVS contents are supplied. Use placeholders and configure your own installation.
- Absence of a Windows heartbeat is `Unknown`/not responding, not a confirmed shutdown.
- When Windows state is unknown, the physical-press confirmation warns that the computer may already be on. Redis atomically allows at most one physical press request every ten minutes, including attempts with a new idempotency key.
- A successful MQTT publish means only that a wake hint was sent. It does not prove that the computer started.
- The normal HTTPS fallback is about five minutes, much longer than the 15-second command freshness window. If MQTT is unavailable, a remote command will usually expire before the next scheduled poll; this is a safety/cost tradeoff and MQTT is required for timely remote actuation.
- The servo has no validated universal bracket. Mechanical fit, release and safe stroke must be assessed for each computer.
- Service quotas, pricing and provider policies can change. Free does not mean unlimited, guaranteed or suitable for every deployment.

## License

Original Remote PC code and documentation are MIT licensed. Third-party components and the embedded CA trust bundle keep their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
