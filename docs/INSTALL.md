# Installation guide

## 1. Prepare your own services

Create your own deployment and credentials; never use somebody else's values.

1. Create a Vercel project from this clean-history repository. Keep the project private during audit and follow your account plan's current limits.
2. Create a Google OAuth web client. Configure the exact callback `https://<your-project>.vercel.app/api/auth/callback/google` and your own authorized origins.
3. Create an Upstash Redis REST database. Keep its REST token server-only.
4. Create an EMQX Serverless deployment only after reviewing the current free quota and spending controls. Use MQTT/TLS port 8883. Keep the spend cap at `$0` if no paid use is permitted.
5. Create distinct random HMAC secrets for the ESP32 and optional Windows agent. Never reuse Google or MQTT credentials as HMAC secrets.

## 2. Configure Vercel

Start with `web/.env.example`; add its values in Vercel's private environment settings. Minimum variables:

- Auth.js: `AUTH_TRUST_HOST=true`, `AUTH_SECRET`, `ALLOWED_EMAIL`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`.
- Redis: `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`.
- ESP32 device identity: `REMOTE_PC_DEVICE_ID`, `REMOTE_PC_DEVICE_SECRET`.
- EMQX Vercel publisher: `EMQX_MQTT_URL=mqtts://<host>:8883`, `EMQX_PUBLISHER_USERNAME`, `EMQX_PUBLISHER_PASSWORD`.
- Optional Windows identity: `REMOTE_PC_WINDOWS_DEVICE_ID`, `REMOTE_PC_WINDOWS_DEVICE_SECRET`.

Use a unique value for every device. Deploy only after reviewing the environment. Never add real values under `NEXT_PUBLIC_*`, to workflow files, or to Git. For local web development, copy `.env.example` to ignored `.env.local` and fill it only on the local machine.

## 3. Set EMQX ACLs

The device client can subscribe only to `remote-pc/<deviceId>/wake`. The Vercel publisher can publish only to that exact topic. Neither account should have broad `#` rights. Use separate random usernames/passwords, TLS and clean sessions. Disable retained messages for physical wake hints. Check your deployment dashboard for actual traffic/session quota and keep spend limit at `$0` if required.

## 4. Configure the firmware

Set `REMOTE_PC_API_HOST` in `platformio.ini` to your deployment hostname. Build, unit-test and inspect the port before any upload; detailed steps are in [FIRMWARE.md](FIRMWARE.md). Enter Wi-Fi, device HMAC and MQTT values only through local provisioning. Do not erase NVS as a normal setup or recovery method.

## 5. Validate safely

1. Verify local authentication and network diagnostics.
2. Run servo motion and press tests without any load.
3. Verify return, rest clearance, safe travel limits and stable supply under movement.
4. Confirm API command creation and status before connecting a mechanical link.
5. Test the authenticated remote route only with your own device and non-production test commands.
6. Before Windows suspend/hibernate/off tests, power ESP32 independently. Record actual observed outcomes; never infer boot/off state from message delivery alone.

## Recovery

If cloud, broker or internet is unavailable, use the local dashboard when on the home Wi-Fi. HTTPS polling remains a fallback to MQTT, but each remote command expires 15 seconds after creation. If that window is missed, the command is not acted on and the operator must submit a new request. Redis atomically consumes each command once; device generation checks and a final firmware expiry check reduce stale delivery. No network protocol can prove an unobserved continuous connection between polls. Preserve the device's existing NVS and credentials when troubleshooting; use the local provisioning form to change only known fields.
