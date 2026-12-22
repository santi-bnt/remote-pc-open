# Quick configuration

1. Make your own Vercel, Upstash Redis, Google OAuth and private EMQX configuration as described in [INSTALL.md](INSTALL.md).
2. Set all server environment values in Vercel. Set a one-account Google email allowlist and create the callback for your Vercel hostname.
3. Set a unique device ID and random HMAC key in Vercel. Keep the same pair for this one ESP32 only.
4. Give the EMQX device user subscribe-only permission for `remote-pc/<deviceId>/wake`. Give the publisher a separate publish-only permission for that topic. Keep MQTT/TLS on port 8883 and disable retention.
5. Set the ESP32 hostname allowlist in `platformio.ini`, compile and run tests. Do not upload until you verify your own board and COM port.
6. Provision Wi-Fi and credentials locally. Confirm diagnostic state and test the servo without linkage.
7. Use the phone dashboard on your private deployment. Confirm “command accepted”, “device received”, “servo press completed” and “Windows heartbeat confirmed” as distinct states.

Never paste secrets into issues, logs, screenshots or chat. Never use values copied from another project installation.
