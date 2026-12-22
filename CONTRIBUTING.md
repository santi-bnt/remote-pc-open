# Contributing

Thanks for helping improve Remote PC. Keep changes small, reviewable and safe for users' physical computers.

## Before opening a change

- Do not include real `.env` files, access tokens, device secrets, broker hosts for a personal deployment, NVS dumps, private logs, IP/MAC addresses or screenshots containing private data.
- Do not add a public broker, inbound router port, UPnP, secret logging, arbitrary remote command execution or automatic actuator behavior.
- Physical action code needs tests for bounds, expiry, duplicate/replay handling, cancellation and safe return. A test must not move real hardware.
- Keep Redis authoritative. MQTT messages are unretained hints only; never execute a physical action directly from a broker payload.
- Do not weaken TLS or add `setInsecure()`.
- State clearly which results are simulated, automated or physically observed.

## Checks

Run PlatformIO native tests and ESP32 compile; run web typecheck, lint, unit tests, Playwright and production build. For Windows agent changes, run the .NET self-test and PowerShell tests. Include failures and environment limits in the pull request.

## Changes involving services or devices

Do not deploy provider resources, change quotas or billing, install a Windows service, flash a device or move an actuator as part of ordinary CI. Use isolated test accounts and hardware simulators. Ask for explicit project-owner approval before actions that touch a real installation.
