"""Regenerate the ESP32 root bundle from the pinned certifi CA store."""
from pathlib import Path
import subprocess
import sys

import certifi

root = Path(__file__).resolve().parents[1]
generator = root / "scripts" / "gen_crt_bundle.py"
output_dir = root / "firmware" / "data" / "cert"
subprocess.run(
    [sys.executable, str(generator), "--quiet", "--input", certifi.where()],
    cwd=output_dir,
    check=True,
)
