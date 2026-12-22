# Changelog

All notable public changes will be recorded here. The initial public candidate is a clean-history, privacy-sanitized extraction; it is not an export of another repository's history.

## Unreleased

- Reject DNS-rebinding Host-based setup origins; authorize only exact current ESP32 STA/AP IP origins, with native regressions for malformed, missing and unexpected-port origins.
- Bind each remote command to the ESP32 connection generation, enforce a 15-second freshness deadline and check expiry in firmware before action. Add production-Lua tests against disposable Redis and a pinned Gitleaks history scan to CI.
- Add a physical acceptance protocol and document the limits of unobserved network interruptions, NVS protection, power loss and unverified hardware states.
- Initial reusable ESP32 / Next.js / MQTT/TLS / HMAC project candidate.
- Documentation and security review are in progress. The repository must remain private until review is complete and the owner explicitly approves publication.
- The Windows heartbeat service is an optional experimental component; it is not installed automatically and does not run arbitrary commands.
