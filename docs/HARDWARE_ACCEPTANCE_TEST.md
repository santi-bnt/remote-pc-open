# Remote PC V1 hardware acceptance protocol

This checklist records observations; it does not imply a test has passed. Do not connect the linkage until the unloaded servo and electrical checks pass. Stop immediately for unexpected movement, heat, smell, buzzing/stall, unstable Wi-Fi, ESP32 reset, or any movement during boot/reconnect.

## Before testing

- Keep the computer button unobstructed and accessible by hand.
- Remove the SG90 horn/linkage from the button. Secure the servo so it cannot snag cables.
- Use GPIO13/D13 for signal, common GND, and a regulated 5 V servo supply sized for stall current. The measured 4.71 V at VIN without load does not prove adequate current. For computer suspend/off trials, power the ESP32 from an independent supply that remains on.
- Do not connect the servo power rail to an unknown supply. Confirm polarity and measure the supply before connecting. Never connect two 5 V sources together unless the power design explicitly isolates them.
- Record board/firmware version, test date, supply rating and measured voltage under motion, Wi-Fi RSSI, and results. Do not include Wi-Fi credentials, HMAC values, device secrets or private broker information in logs/screenshots.
- Confirm the servo's rest angle leaves physical clearance. Keep a hand on the supply switch as an emergency stop.

## Unloaded servo acceptance

1. Start the ESP32 with the servo mechanically clear. Observe startup for 60 seconds and one manual Wi-Fi reconnect. **Pass:** no servo movement at boot, reset, disconnect or reconnect.
2. Open the local dashboard using the ESP32's numeric local IP over HTTP. For configuration forms, use the exact IP origin shown by the page; arbitrary hostnames and unexpected ports are rejected. Complete first configuration only on a device intentionally being provisioned.
3. Test manual 0°, 30°, 60° and 90° calibration one at a time. **Pass:** angle stays within the UI range, travel is smooth, PWM releases after each settled movement, and no brownout/reset occurs.
4. Test a 500 ms press and then 1500 ms press with no linkage. Measure hold duration starting when the press angle is reached. **Pass:** the servo returns to configured rest and detaches; no second movement occurs.
5. Repeat with the intended 5 V supply and watch serial reset reasons. **Pass:** no brownout, spontaneous reset or Wi-Fi loss coincident with motion. If voltage/current stability is uncertain, stop and improve the supply before proceeding.

## Safe software rejection checks

- From a logged-out browser, try only a non-actuating status request or an invalid command request with no valid session/CSRF. **Pass:** 401/403 and no physical movement.
- Submit an expired, duplicate, malformed or wrong-device command using a test environment/Redis dataset, never a live physical command. **Pass:** rejected/Expired/Unknown and no actuation.
- Do not test ACLs by publishing a valid wake command to a live device. Verify denial through EMQX ACL inspection or a disposable test device/topic.

## Wake-on-LAN checks

1. With Windows already running, submit a local Wake-on-LAN request. **Pass:** dashboard says packet sent and PC unverified; this is not evidence of wake.
2. Test S0, S4 and S5 separately only after saving work, with consent from the person using the computer, and with the ESP32 on independent power. Submit one WOL request per state and observe the machine directly. Record exact state and outcome. Do not repeat automatically.

## Physical button checks (only after unloaded acceptance)

1. With PC on and servo still detached from the button, recheck local rest/press angles and emergency power cutoff.
2. Attach a removable linkage only if it has a positive rest clearance, cannot block vents, and can be released without tools. Keep the power button accessible.
3. Run one short local press while watching the mechanism. **Pass:** a single brief press and immediate release; no sustained force, jam or unintended second press.
4. Test remote action only in a dedicated maintenance window, with a second means to stop power and with Windows state known. A 15-second command TTL, MQTT notification, or servo-completed status does not prove Windows booted. Never retry when status is uncertain.
5. Test S0/S4/S5 individually. Record servo completion separately from a new Windows bootId confirmation. Missing heartbeat is Unknown, not Off.

## Mobile, network and restart checks

- From iPhone cellular data (Wi-Fi disabled), authenticate and verify dashboard state. Do not execute physical commands during this connectivity check.
- Interrupt the ESP32's Wi-Fi without submitting a command, restore it, then restart the ESP32 without submitting a command. **Pass:** no movement on either recovery; local state and configuration remain present.
- For command freshness, submit a remote command only when ready to observe immediately. Let one test command expire without a device poll; **Pass:** it becomes Expired and is not acted on later. Never queue an unobserved physical command as a test.
- Simulate unauthorized requests only with no valid user/device signatures and verify server rejection. Do not use a valid signed request as an authorization test.

## Firmware recovery

- Before a future authorized firmware update, save the currently installed firmware binary and its SHA-256 yourself, plus the exact source revision and PlatformIO environment. No prior production binary is shipped in this source-only repository.
- If new firmware behaves incorrectly, disconnect servo power first. Restore only a previously saved and trusted application `firmware.bin` made for the same ESP32 and partition layout. With the PlatformIO-managed esptool installed, from PowerShell use `python "$env:USERPROFILE\.platformio\packages\tool-esptoolpy\esptool.py" --chip esp32 --port <COM> --baud 460800 write_flash 0x10000 .\previous-firmware.bin`. Confirm the port, binary hash and board before pressing Enter. This writes only the app image at `0x10000`; it does not intentionally erase NVS. Stop if the saved artifact/layout cannot be confirmed. PlatformIO's standard upload target rebuilds current source and is not a generic rollback mechanism.
- Do not run `erase_flash`, erase NVS or change partition layout as rollback. If no known-good binary is available, stop and recover from reviewed source after backing up any accessible configuration by a non-secret method. Do not publish NVS dumps.

## Result record

| Test | Date/time | Setup/state | Observation | Pass/fail | Evidence filename (redacted) |
|---|---|---|---|---|---|
| Boot/reconnect no-motion | | | | | |
| Unloaded movement | | | | | |
| Press/return | | | | | |
| WOL while on | | | | | |
| S0 / S4 / S5 | | | | | |
| Cellular access | | | | | |
| Wi-Fi/ESP32 recovery | | | | | |
| Unauthorized rejection | | | | | |
