import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { evalMock, getMock } = vi.hoisted(() => ({ evalMock: vi.fn(), getMock: vi.fn() }));
vi.mock("@/lib/redis", () => ({ redis: () => ({ eval: evalMock, get: getMock }) }));

import { ackScript, buildTaskHistory, commandFreshnessMs, createCommand, enqueueCommandScript, isDeviceOnline, pollScript, windowsHeartbeatScript } from "@/lib/command-store";

describe("command enqueue", () => {
  beforeEach(() => evalMock.mockReset());
  afterEach(() => { vi.restoreAllMocks(); getMock.mockReset(); });

  it("declares Redis keys and stores the serialized command in the idempotency key", async () => {
    evalMock.mockResolvedValue({ ok: true, duplicate: false, command: { id: "command-id" } });
    const result = await createCommand("owner@example.invalid", "remote-pc-device", "power_press", "123e4567-e89b-42d3-a456-426614174000");

    expect(result.ok).toBe(true);
    const [script, keys, args] = evalMock.mock.calls[0] as [string, string[], string[]];
    expect(keys).toHaveLength(8);
    expect(args).toHaveLength(3);
    expect(JSON.parse(args[0])).toMatchObject({ deviceId: "remote-pc-device", action: "power_press", status: "Pending" });
    expect(script).toContain("pcall(cjson.decode, previous)");
    expect(script).toContain("command.connectionId = deviceHeartbeat.connectionId");
    expect(script).toContain("SET', KEYS[1], encoded");
    expect(script).not.toContain("ARGV[3] .. previous");
    expect(enqueueCommandScript).toBe(script);
    expect(keys[5]).toBe("rpc:windows:heartbeat");
    expect(keys[6]).toBe("rpc:power:press-cooldown");
    expect(keys[7]).toBe("rpc:device:heartbeat");
    expect(JSON.parse(args[0]).expiresAt - JSON.parse(args[0]).createdAt).toBe(commandFreshnessMs);
    expect(commandFreshnessMs).toBe(15_000);
  });

  it("returns a safe uncertain result for idempotency records from the previous format", async () => {
    evalMock.mockResolvedValue({ ok: false, reason: "idempotency_uncertain" });
    const result = await createCommand("owner@example.invalid", "remote-pc-device", "wol", "123e4567-e89b-42d3-a456-426614174000");
    expect(result).toEqual({ ok: false, reason: "idempotency_uncertain" });
  });

  it("keeps the rate limit result distinct from infrastructure failures", async () => {
    evalMock.mockResolvedValue({ ok: false, reason: "rate_limited" });
    const result = await createCommand("owner@example.invalid", "remote-pc-device", "wol", "123e4567-e89b-42d3-a456-426614174000");
    expect(result).toEqual({ ok: false, reason: "rate_limited" });
  });

  it("uses command keys declared by the poll request instead of constructing Redis keys in Lua", () => {
    expect(pollScript).toContain("commandKeyById[ARGV[i-2]] = KEYS[i]");
    expect(pollScript).toContain("local key = commandKeyById[id]");
    expect(pollScript).toContain("local uncertainKey = commandKeyById[uncertainId]");
    expect(pollScript).toContain("local recoveryKey = commandKeyById[recovery.id]");
    expect(pollScript).not.toMatch(/redis\.call\(['"](?:GET|SET)['"],\s*ARGV\[/);
    expect(pollScript).not.toContain("ARGV[3] ..");
    expect(pollScript).toContain("command.createdAt) < tonumber(ARGV[4])");
    expect(pollScript).toContain("command.connectionId ~= heartbeat.connectionId");
  });

  it("blocks recent Windows heartbeat atomically and records its boot baseline", () => {
    expect(enqueueCommandScript).toContain("reason='computer_online'");
    expect(enqueueCommandScript).toContain("command.baselineBootId = windows.bootId");
    expect(windowsHeartbeatScript).toContain("incoming.authTimestamp");
    expect(windowsHeartbeatScript).toContain("bootStartedAt");
  });

  it("atomically rejects a new physical press even when the caller uses a fresh idempotency key", () => {
    expect(enqueueCommandScript).toContain("SET', KEYS[7], command.id, 'EX', 600, 'NX'");
    expect(enqueueCommandScript).toContain("reason='power_press_active'");
  });

  it("expires queued commands when the device connection generation changed", () => {
    expect(enqueueCommandScript).toContain("command.connectionId = deviceHeartbeat.connectionId");
    expect(pollScript).toContain("not command.connectionId or command.connectionId ~= heartbeat.connectionId");
    expect(pollScript).toContain("La conexion del dispositivo cambio");
  });

  it("records MQTT wake latency only when the signed hint times and command ID match", () => {
    expect(pollScript).toContain("mqtt.wakeCommandId == command.id");
    expect(pollScript).toContain("command.mqttReceiveLatencyMs = receivedAt - publishedAt");
    expect(pollScript).toContain("receivedAt - publishedAt <= 360000");
    expect(pollScript).toContain("more=(#more > 0)");
    expect(ackScript).toContain("command.executingAt = tonumber(ARGV[2])");
  });

  it("keeps a five-minute HTTPS fallback heartbeat online only through the command expiry window", async () => {
    const now = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);
    getMock.mockResolvedValue(JSON.stringify({ lastSeen: now - 360_000 }));
    expect(await isDeviceOnline()).toBe(true);
    getMock.mockResolvedValue(JSON.stringify({ lastSeen: now - 360_001 }));
    expect(await isDeviceOnline()).toBe(false);
  });

  it("groups task snapshots, deduplicates them, keeps terminal status and confirms only a new boot", () => {
    const base = { id: "cmd-1", deviceId: "remote-pc", action: "power_press" as const, createdAt: 1000, expiresAt: 99999, status: "Pending" as const, updatedAt: 1000, baselineBootId: "boot-old" };
    const snapshots = [
      { ...base, status: "Pending" as const },
      { ...base, status: "Received" as const, updatedAt: 2000, receivedAt: 2000 },
      { ...base, status: "Executing" as const, updatedAt: 3000 },
      { ...base, status: "Completed" as const, updatedAt: 4000, confirmationDeadlineAt: 184000, message: "Pulse complete" },
      { ...base, status: "Received" as const, updatedAt: 5000 },
      { ...base, status: "Completed" as const, updatedAt: 4000, confirmationDeadlineAt: 184000, message: "Pulse complete" },
    ];
    const grouped = buildTaskHistory(snapshots, { kind: "heartbeat", agentVersion: "1", bootId: "boot-old", uptimeSeconds: 1, batteryPercent: null, onAcPower: null, lastSeen: 10000, authTimestamp: 10, authNonce: "x" }, 50000);
    expect(grouped).toHaveLength(1);
    expect(grouped[0].status).toBe("Completed");
    expect(grouped[0].events.map((event) => event.status)).toEqual(["Pending", "Received", "Executing", "Completed", "Esperando arranque"]);
    const confirmed = buildTaskHistory(snapshots, { kind: "heartbeat", agentVersion: "1", bootId: "boot-new", uptimeSeconds: 1, batteryPercent: null, onAcPower: null, lastSeen: 10000, authTimestamp: 10, authNonce: "x" }, 50000);
    expect(confirmed[0].events.at(-1)?.status).toBe("Confirmación de Windows");
  });
});
