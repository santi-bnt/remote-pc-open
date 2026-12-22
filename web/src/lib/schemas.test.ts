import { describe, expect, it } from "vitest";
import { commandStatusSchema, createCommandSchema, deviceAckSchema, deviceHeartbeatSchema } from "./schemas";

describe("command validation", () => {
  it("accepts only physical press and WoL commands with UUID idempotency", () => {
    expect(createCommandSchema.safeParse({ action: "power_press", idempotencyKey: "4cb22f4b-1fe5-40d0-8875-38f87f7c51b7" }).success).toBe(true);
    expect(createCommandSchema.safeParse({ action: "shutdown", idempotencyKey: "4cb22f4b-1fe5-40d0-8875-38f87f7c51b7" }).success).toBe(false);
    expect(createCommandSchema.safeParse({ action: "power_press", idempotencyKey: "duplicate", token: "secret" }).success).toBe(false);
  });

  it("rejects malformed heartbeat metrics and unexpected fields", () => {
    const valid = { firmware: "0.3.1", connectionId: "0123456789abcdef0123456789abcdef", uptimeSeconds: 120, rssi: -55, ip: "192.0.2.10", resetReason: "POWERON" };
    expect(deviceHeartbeatSchema.safeParse(valid).success).toBe(true);
    expect(deviceHeartbeatSchema.safeParse({ ...valid, rssi: 30 }).success).toBe(false);
    expect(deviceHeartbeatSchema.safeParse({ ...valid, secret: "do-not-accept" }).success).toBe(false);
  });

  it("accepts only bounded MQTT wake telemetry from signed ESP32 polls", () => {
    const base = { firmware: "0.3.1", connectionId: "0123456789abcdef0123456789abcdef", uptimeSeconds: 12, rssi: -50, ip: "192.168.1.10", resetReason: "1", mqtt: { connected: true } };
    expect(deviceHeartbeatSchema.safeParse(base).success).toBe(true);
    expect(deviceHeartbeatSchema.safeParse({ ...base, mqtt: { connected: true, wakeCommandId: "123e4567-e89b-42d3-a456-426614174000", wakePublishedAt: 1000, wakeReceivedAt: 1100 } }).success).toBe(true);
    expect(deviceHeartbeatSchema.safeParse({ ...base, mqtt: { connected: true, wakeCommandId: "bad", wakePublishedAt: 1000, wakeReceivedAt: 1100 } }).success).toBe(false);
    expect(deviceHeartbeatSchema.safeParse({ ...base, mqtt: { connected: true, unexpected: "field" } }).success).toBe(false);
  });

  it("accepts only recognized acknowledgement states", () => {
    expect(deviceAckSchema.safeParse({ state: "Completed", message: "Servo regresó." }).success).toBe(true);
    expect(deviceAckSchema.safeParse({ state: "Pending" }).success).toBe(false);
  });

  it("validates the selectable servo hold duration", () => {
    const idempotencyKey = "4cb22f4b-1fe5-40d0-8875-38f87f7c51b7";
    for (const durationMs of [500, 1000, 1500, 2000, 3000]) expect(createCommandSchema.safeParse({ action: "power_press", idempotencyKey, durationMs }).success).toBe(true);
    for (const durationMs of [499, 3001, 1500.5]) expect(createCommandSchema.safeParse({ action: "power_press", idempotencyKey, durationMs }).success).toBe(false);
  });

  it("preserves the complete command state vocabulary", () => {
    for (const status of ["Pending", "Received", "Executing", "Completed", "Failed", "Expired", "Cancelled", "Unknown"]) {
      expect(commandStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(commandStatusSchema.safeParse("Retried").success).toBe(false);
  });
});
