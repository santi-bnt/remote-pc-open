# Open-source preparation review

Review date: 2026-12-21. The repository is still private. This report records a source-tree and local-build review; it is not a claim of a penetration test, production deployment review, or completed hardware validation.

## Release follow-up — 2026-12-22

This is a dated follow-up to the historical audit below. The source release commit `e437911688410597f42a9bda8a13748b0465caa8` was pushed to `main`; GitHub Actions run #7 completed successfully with all five jobs passing (firmware, web, real Redis Lua integration, Gitleaks, and Windows agent). The earlier statements below that CI was outstanding, that the tree was unpushed, or that the repository remained private describe the audit moment and have been superseded. This release does not claim physical validation or a production service deployment.

The project remains experimental. Pending physical checks include servo release and power stability, startup without motion, Windows S0/S4/S5 behavior, mobile-data access, Wi-Fi/router and power-loss recovery, and rejection of unauthorized commands. The Windows service remains optional and uninstalled. Provider account settings and actual service usage were not inspected. Timely remote command delivery depends on MQTT because the 15-second command expiry is shorter than the approximately five-minute HTTPS fallback poll interval.

Known software limitations remain: ESP32 NVS encryption is not enabled, and the local admin verifier is a salted single SHA-256 rather than a deliberately slow password KDF. Neither CI nor source review proves physical safety, continuity during an unobserved network interruption, or correctness of a user's external provider configuration.

## Final release audit addendum — 2026-12-22

- A second firmware review found that local HTTP origin validation compared browser `Origin` against request `Host`, which is client-controlled. The local correction accepts exact `http://` origins matching the ESP32's current STA IP or setup AP IP; arbitrary hosts, ports, malformed and empty origins are rejected. Native regressions passed for these cases and valid STA/AP origins. The setup UI was not run against hardware.
- The local Redis integration suite starts a disposable Redis server and executes production enqueue, cancel, poll, acknowledgement and Windows-heartbeat Lua. It covers generation binding, idempotent duplicate, expiry, state transitions, replay rejection, concurrent consumption exactly once, persisted pending queue after Redis restart, stale Windows heartbeat and communication failure. This is local Redis 7.4.2, not Upstash; Vercel/network integration remains untested. A CI job was added, but the latest remote CI (`33fd4ca`, run #6) predates all current local corrections and does not cover them.
- The local admin password verifier remains a salted single SHA-256 digest, not a deliberately slow password KDF. Local login has a five-failure/60-second in-memory throttle and requires a 16-character password; physical NVS exposure is already documented as a risk. This was not changed because changing the stored format without a tested migration could lock out existing installations. Treat physical access to the ESP32 as a credential compromise.
- Commands have a 15-second freshness deadline, a random connection generation, atomic Redis consumption and a final firmware expiry check. A transport interruption entirely unobserved by the firmware cannot be ruled out, but an old command cannot execute outside the short expiry window. Missed commands expire and require a new explicit request. Do not issue physical commands on unstable connectivity.
- Because HTTPS fallback polling runs about every five minutes to limit Redis use, a command normally expires before that poll when MQTT is unavailable. Timely remote actuation currently depends on MQTT; this availability limitation is intentional and documented.
- The local admin password verifier remains salted single SHA-256, and NVS is not encrypted. Under the project's home-network/physical-access model, the device must be physically protected; flash access can expose Wi-Fi/device credentials. These known limitations are explicit. A non-destructive KDF/NVS migration is still an open security improvement, not claimed as implemented.
- Corrections are committed locally on `main` and remain unpushed. No deployment, firmware upload, service install, physical action, or visibility change occurred. Physical tests and current-tree remote CI remain outstanding.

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
- Gitleaks 8.30.1 scanned the reachable history and working tree with no findings after narrowly allowlisting deterministic UUID idempotency test fixtures and the literal `REPLACE_WITH_64_HEX_CHARACTERS` example placeholder. The first unconfigured scan had nine generic-api-key false positives in those exact test/template lines; the allowlist is limited to matching lines and paths. A checksum-pinned Gitleaks job was added to CI but has not run remotely.
- A temporary clean local clone received the preserved working-tree files and passed `npm ci` (0 advisories), typecheck, lint, 37 web tests, one Playwright E2E, production build, 17 PlatformIO native tests, ESP32 build, .NET 10 agent build (0 warnings/errors), agent self-test, and both PowerShell provisioning/ACL tests. The temporary copy was removed after verification. This tested source installation/build reproducibility, not provider provisioning or real deployment.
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
- Web `npm ci`, typecheck, lint, 37 unit tests, one Playwright E2E test and production build passed in the current local tree. These results include the new connection-generation checks, but those tests assert script text and do not execute Lua against Redis.
- Windows agent source build, `--self-test`, DPAPI conversion and installer ACL PowerShell tests passed. This did not install or start the service.
- Internship Radar isolated Remote PC profile tests passed (3 tests); no user database was read or changed.
- Full portfolio Playwright suite passed (24 tests), along with typecheck, lint and Next.js build. `npm audit` on the existing portfolio lockfile reported 7 high and 1 critical advisories; this unrelated lockfile was not changed.
- PlatformIO native tests were attempted but could not start on this Windows host because `gcc` and `g++` are not installed. CI is configured to run them on Ubuntu; no local pass is claimed.
- GitHub Actions run `#5` for commit `53aaf6a` completed successfully: firmware native tests and ESP32 compile, web typecheck/lint/unit/E2E/build, and Windows agent tests/build passed. The workflow pins current Node 24-compatible actions to full commit SHAs; this run had no deprecation warning.
- The Remote PC web dependency audit reported zero npm advisories at review time. Provider-account settings and usage were not inspected.

## Licensing and release decision

Original Remote PC source/documentation has an MIT license. The CA bundle and upstream script remain attributed separately; web dependencies include multiple upstream licenses, including MPL, CC-BY and an Apache/LGPL dual license. See `THIRD_PARTY_NOTICES.md`. No CAD or third-party images are included. Review the platform-specific binary dependency notices before distributing binaries.

## Current final audit decision

NO-GO to describe the current tree as a finished, physically verified V1 release. Local native tests and the production Redis Lua integration suite now pass. The current remote CI still predates these changes, so its green result does not validate this tree. The 15-second expiry, generation binding and firmware expiry check bound stale commands; an interruption not observed by the device inside that window cannot be ruled out. Physical acceptance tests and remote CI on a reviewed commit remain outstanding.

The source snapshot at `33fd4ca` previously had a green CI run, but it does not contain the current local origin-validation and connection-generation changes. No push, deployment, visibility change, firmware upload, Windows service installation, or physical actuation occurred during this audit. The original private repository and Microsoft-submitted artifact remain untouched. Physical S0/S4/S5, mobile-data, Wi-Fi/router recovery, power-loss, and unauthorized-command tests remain outstanding. Provider account settings and actual usage were not inspected.
