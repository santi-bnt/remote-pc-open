# Reference hardware and wiring

This repository contains no CAD or STL files yet. The following is a reference bill of materials for a safe, removable prototype, not a validated mechanical design.

## Bill of materials

- ESP32 DevKit with a USB-to-UART adapter.
- SG90-compatible micro servo, tested without a linkage first.
- Regulated 5 V supply sized for the servo's peak current; do not assume the DevKit VIN pin can supply it.
- Shared ground between ESP32 and external servo supply.
- Jumper wires and a removable bracket designed for the user's computer after measuring that specific machine.
- Optional momentary switch/limit arrangement only after mechanical safety review.

## Electrical connections

| Servo lead | Connection |
|---|---|
| Signal | ESP32 GPIO13 (D13 on some DevKit boards) |
| Positive supply | Regulated external 5 V supply |
| Ground | Supply ground and ESP32 GND, common |

Do not power the servo from an ESP32 GPIO. Keep the servo disconnected during firmware upload and first boot if movement would create risk. The firmware is designed not to move the servo automatically at startup, reconnect or recovery; physical verification remains necessary for each build.

```mermaid
flowchart LR
  PSU[Regulated 5 V supply] -->|+5 V| SERVO[SG90-compatible servo]
  PSU -->|GND| COMMON[Common ground]
  ESP[ESP32 DevKit] -->|GPIO13 PWM| SERVO
  ESP -->|GND| COMMON
```

Begin without mechanical load. Verify the rest position has no contact, travel limits cannot jam the servo, and loss of power physically releases the computer button. Stop testing if resets, brownouts, Wi-Fi instability, heating or jerky motion appear. Before sleep/hibernate/shutdown tests, power the ESP32 independently and record actual results.

## Mechanical limits

Do not attach a servo to a computer until the target button is measured and the mount can be removed without modifying the computer, blocking ventilation, damaging keys/case, or leaving the button pressed after a power interruption. Use a passive release and adjustable travel stops. No 3D-printed support is included or claimed as validated.
