# CA bundle provenance

`x509_crt_bundle` is a generated public trust bundle used by Arduino-ESP32 `WiFiClientSecure::setCACertBundle`. It was generated from certifi 2026.11.20's Mozilla CA roots with Espressif's `gen_crt_bundle.py` from ESP-IDF v5.1.4. Verify the binary with `Get-FileHash firmware/data/cert/x509_crt_bundle -Algorithm SHA256`.

The generator is retained in `scripts/gen_crt_bundle.py` under Apache-2.0. Certifi is MPL-2.0; the CA bundle contains public certificates and no private keys. Regenerate using a clean Python 3.12 environment with dependencies pinned in `scripts/requirements-cert-bundle.txt` plus a compatible `cryptography` package, then pass certifi's `cacert.pem` to the generator. Review and test certificate changes before releasing firmware.

This does not pin a server certificate or add a client certificate. The TLS peer must chain to a trusted root and pass hostname validation. The embedded bundle can become stale and requires maintenance. No real Vercel handshake has been tested.
