# Open-source preparation review

Review date: 2026-12-21. The repository is still private. This report records a source-tree and local-build review; it is not a claim of a penetration test, production deployment review, or completed hardware validation.

## Scope

- New, clean-history `remote-pc-open` source tree only.
- No access to, requests against, or changes to the original private production deployment, Redis database, EMQX broker, ESP32, NVS, Windows agent service, or Microsoft-submitted artifact.
- The original private repository and its visibility were not changed.
- No Windows service was installed or started and no physical actuator command was issued.

## Privacy and artifact audit

- Copied source files through an explicit allowlist; did not copy the private Git history, private closeout reports, actual `.env` files, local configuration, logs, NVS dumps, binaries, or the Microsoft-submitted Windows executable/package.
- Replaced private deployment hosts and device IDs in copied code/tests with `remote-pc.example.invalid`, `remote-pc-device`, and `remote-pc-windows-device` placeholders. The firmware API host is a compile-time allowlist and must be set by an operator for their own deployment.
- Replaced laptop model strings with the generic “Windows PC” label. No real user email, MAC, local address, EMQX host, Redis URL, OAuth token, HMAC key, or private production URL was found in the source scan.
- Checked for environment files other than `.env.example`, private-key/token patterns, binaries, and `setInsecure()` usage. No credential-like source value or packaged executable was found. The textual `setInsecure()` matches are documentation warnings only.
- No private photographs or CAD/STL files were included. No compatible mechanical part is claimed.

## Source security review

- Google OAuth uses an allowlisted verified email, JWT sessions and no public signup.
- Web mutations require server authorization and CSRF/origin validation.
- Device heartbeat/commands use HTTPS and HMAC with timestamp/nonce checks; replay records and command states use Redis. MQTT/TLS is an unretained notification, not the execution authority.
- Firmware host allowlisting and TLS CA validation are present; no `setInsecure()` is used. Local setup has CSRF protection and explicitly-created first-admin password flow.
- Servo movement has configured bounds, a maximum action duration and automatic return. Startup and Wi-Fi recovery do not command movement. This does not prove safe mechanics or power delivery.
- Review found that a new idempotency key could previously bypass duplicate protection while a physical press was still pending or awaiting boot confirmation. The enqueue Lua now applies an atomic ten-minute `SET NX` cooldown independent of that key, and the browser warns when Windows is unknown. This limits repeat commands; it does not prove that the computer is off or make a power-button press safe on an already-on system.
- ESP32 NVS is not encrypted by this project; physical access to the board may expose stored configuration. Each operator must provision their own independent credentials and restrict physical access.
- The Windows agent source is telemetry-only and validates HTTPS/HMAC. It is optional, may be blocked by Windows Application Control, and has not been installed or verified against any production endpoint.
- Absent Windows heartbeat remains unknown, not proof of shutdown. S0/S4/S5, mechanical mounting, power-loss, and real mobile-data tests remain outstanding.

## Verification performed

- ESP32 PlatformIO build passed using `python -m platformio run -e esp32dev`. No upload occurred.
- Web `npm ci`, typecheck, lint, 36 unit tests, one Playwright E2E test and production build passed after the cooldown change.
- Windows agent source build, `--self-test`, DPAPI conversion and installer ACL PowerShell tests passed. This did not install or start the service.
- Internship Radar isolated Remote PC profile tests passed (3 tests); no user database was read or changed.
- Full portfolio Playwright suite passed (24 tests), along with typecheck, lint and Next.js build. `npm audit` on the existing portfolio lockfile reported 7 high and 1 critical advisories; this unrelated lockfile was not changed.
- PlatformIO native tests were attempted but could not start on this Windows host because `gcc` and `g++` are not installed. CI is configured to run them on Ubuntu; no local pass is claimed.
- GitHub Actions run `#3` for commit `4f30bea` completed successfully: firmware native tests and ESP32 compile, web typecheck/lint/unit/E2E/build, and Windows agent tests/build passed. GitHub emitted Node.js 20 deprecation warnings for the pinned `actions/*@v4/v5` workflow actions; they did not fail this run.
- The Remote PC web dependency audit reported zero npm advisories at review time. Provider-account settings and usage were not inspected.

## Licensing and release decision

Original Remote PC source/documentation has an MIT license. The CA bundle and upstream script remain attributed separately; web dependencies include multiple upstream licenses, including MPL, CC-BY and an Apache/LGPL dual license. See `THIRD_PARTY_NOTICES.md`. No CAD or third-party images are included. Review the platform-specific binary dependency notices before distributing binaries.

Source-only publication decision: GO for the reviewed source snapshot after the owner chooses to change visibility. This is not approval to operate the hardware unattended: Windows power state can remain unknown, and a physical button press can suspend or change an already-running computer. Hardware-specific mounting, S0/S4/S5, power-loss recovery, mobile-data and optional Windows-service checks remain unverified. Provider-specific credentials, quotas, spending controls and production deployments were not inspected. The repository remains private; changing visibility requires the owner's separate action.
