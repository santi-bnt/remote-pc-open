# Security setup checklist

## Accounts and secrets

- Use a Google OAuth client and allowlist only an email you control; require verified email.
- Use a unique high-entropy `AUTH_SECRET` and unique 32-byte HMAC keys per ESP32 and Windows agent.
- Store server secrets only in Vercel private environment variables. Keep `.env.local` ignored. Set no secret under `NEXT_PUBLIC_*`.
- Provision Wi-Fi and ESP32 HMAC/MQTT values locally. This firmware does not enable NVS encryption; restrict physical access.
- Provision optional Windows secret locally with hidden entry and machine-scope DPAPI. Restrict the config/executable ACLs. DPAPI machine scope does not isolate secrets between machine accounts; filesystem ACLs are part of the protection.

## Network and device

- Use TLS certificate validation for Vercel and MQTT. Never add `setInsecure()`.
- Set an exact ESP32 API hostname build allowlist. Reject endpoint overrides to other hosts.
- Keep the ESP32 listener local only. Do not forward ports or enable UPnP.
- EMQX users must use separate credentials and least-privilege ACLs. Vercel publishes and ESP32 subscribes only to the device's wake topic.
- MQTT never directly authorizes physical execution; Redis remains the command source of truth. Commands expire after 15 seconds, are generation-bound and atomically claimed in Lua, and firmware checks expiry before actuation. Local and GitHub Actions integration tests execute production Lua against disposable Redis, including restart and race cases. This does not prove continuity during an unobserved interruption; do not send physical commands while connectivity is unstable. HTTPS fallback polling is much slower than command expiry, so timely remote actuation depends on MQTT.

## Actuator

- Calibrate without a computer or linkage attached.
- Use safe PWM/angle/press-duration bounds and verify automatic return to rest.
- Confirm a passive mechanical release if power disappears. Do not rely on firmware alone to avoid a stuck button.
- Power the servo from a suitable regulated source with common ground. Do not assume an unloaded voltage reading proves current sufficiency.
- Never test boot/off states without independent ESP32 power. Record servo action and computer boot confirmation separately.

## State and privacy

- HMAC requests include a timestamp and random nonce; server rejects stale/replayed requests.
- Redis atomically claims commands. Commands expire and uncertain outcomes remain Unknown; no automatic second press.
- No Windows heartbeat means unknown/not responding, not confirmed off.
- Avoid logs containing secrets, raw command bodies, personal device IDs, IP/MAC or private user data.
- Review cloud logs, quotas, broker ACLs and OAuth allowlist regularly. Revoke only your own credentials if exposed and update each dependent device separately.
