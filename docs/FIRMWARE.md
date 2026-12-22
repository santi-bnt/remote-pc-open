# ESP32 firmware

## Board and build

PlatformIO uses Arduino Framework, C++17 and `esp32dev`. Dependencies are pinned in `platformio.ini`. Before building, replace the safe example `REMOTE_PC_API_HOST` value with the exact hostname of your own HTTPS API. The firmware validates this hostname before sending HMAC credentials; do not remove that check or use a wildcard.

```powershell
python -m platformio test -e native
python -m platformio run -e esp32dev
python -m platformio device list
```

Upload only to your own board when physically connected and after confirming the selected COM port. The commands above do not upload firmware. Serial monitor uses the port shown by PlatformIO and 115200 baud.

## Local setup

1. Boot the ESP32 and enter the local setup flow using the documented physical-presence action.
2. Join its temporary setup network and browse to the local setup address shown by firmware/documentation. Do not expose this AP or HTTP dashboard on the public Internet.
3. Configure Wi-Fi, a unique device ID, and a strong random 32-byte HMAC key locally. Configure EMQX host, unique device username and password separately. Do not add these values to Git or screenshots.
4. After configuration, reconnect the phone to the local network and use the ESP32 dashboard. Store actual values only in device NVS. This firmware does not enable ESP32 NVS encryption; physical access matters.
5. Enter your own HTTPS API URL. Its hostname must exactly match the build allowlist in `platformio.ini`.

## Servo safety

GPIO13, 50 Hz PWM, bounded 0–90° operating range and bounded 1000–2000 μs pulses in the current calibration UI. Remote press duration is constrained to 500–3000 ms and defaults to 1500 ms. Motion is progressive, returns to rest and releases PWM when safe. Startup/reconnect must not move the servo.

Calibrate with no linkage or computer attached. Verify the press target, rest clearance, mechanical travel stops and power-loss release manually. Use a properly sized regulated 5 V supply with common ground. VIN voltage measured without load is not a current-capacity test.

## Wi-Fi and API recovery

The ESP32 reconnects with bounded backoff and jitter. A lost broker connection falls back to HTTPS polling, but remote commands expire 15 seconds after creation; a missed command requires a new user request. Redis Lua integration is exercised by `python scripts/test-redis-lua.py` against a disposable local Redis instance. NTP is needed for certificate and HMAC timestamp validation. On TLS or authentication error, fail closed and do not actuate.
