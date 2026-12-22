# Third-party notices

The root MIT license applies to original Remote PC project files. It does not replace licenses for third-party components or generated trust data.

## Web dependencies

Versions are pinned in `web/package.json` and `web/package-lock.json`. The resolved npm tree was inspected with `license-checker` on 2026-12-21. It includes MIT, Apache-2.0, ISC, BSD-2-Clause, BSD-3-Clause, MPL-2.0, BlueOak-1.0.0, Python-2.0, CC-BY-4.0, CC0-1.0, 0BSD and one Apache-2.0 AND LGPL-3.0-or-later dual-licensed package. The `web` package itself reports `UNLICENSED` in npm metadata because it is marked private; the root MIT license applies to original Remote PC source and docs, not third-party packages. Runtime and build dependencies retain upstream terms. Before redistributing a compiled web bundle, review the resolved package inventory for the chosen platform (notably platform-specific `sharp` packages) and keep their notices.

## Firmware and trust bundle

- ArduinoJson is a separately licensed upstream package; see its package metadata.
- PlatformIO, the Espressif Arduino framework/toolchain and Unity are separate upstream components with their own license terms. They are fetched by PlatformIO and are not relicensed by this repository.
- `firmware/data/cert/x509_crt_bundle` contains public CA trust material generated from Certifi's Mozilla CA root store. Certifi is MPL-2.0. The certificate data is not a private key or user configuration.
- `scripts/gen_crt_bundle.py` is copied from Espressif ESP-IDF and is marked Apache-2.0 in its source header. `scripts/build-cert-bundle.py` is project glue code.
- PlatformIO/ArduinoJson/Unity and the Windows agent's .NET packages are resolved from pinned manifests or toolchain configuration and retain their upstream terms; this repository does not bundle those downloaded package sources.

The direct source rights review found no private photos, CAD/STL, customer assets or copied application source besides the attributed Espressif generator and Certifi-derived public trust bundle. This is a repository-level review, not legal advice or a substitute for checking changes and the final platform-specific binary dependency tree before redistribution. No third-party provider grants free unlimited service through this repository.
