import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ verify: vi.fn(), store: vi.fn() }));
vi.mock("@/lib/windows-auth", () => ({ verifyWindowsSignature: deps.verify }));
vi.mock("@/lib/command-store", () => ({ storeWindowsHeartbeat: deps.store }));
import { POST } from "@/app/api/windows/heartbeat/route";

describe("Windows heartbeat API integration", () => {
  afterEach(() => { vi.restoreAllMocks(); deps.verify.mockReset(); deps.store.mockReset(); });
  const payload = { kind: "heartbeat", agentVersion: "1.0.0", bootId: "0123456789abcdef0123456789abcdef", uptimeSeconds: 120, batteryPercent: 77, onAcPower: true };
  const request = () => new NextRequest("https://remote-pc.example.invalid/api/windows/heartbeat", { method: "POST", body: JSON.stringify(payload) });

  it("stores a validated signed heartbeat without returning telemetry secrets", async () => {
    deps.verify.mockReturnValue({ id: "remote-pc-windows-device", nonce: "a".repeat(32), timestamp: 1800000000 });
    deps.store.mockResolvedValue("OK");
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accepted: true });
    expect(deps.store).toHaveBeenCalledWith(expect.objectContaining({ ...payload, authNonce: "a".repeat(32), authTimestamp: 1800000000 }));
  });

  it("rejects replay and over-frequent heartbeats", async () => {
    deps.verify.mockReturnValue({ id: "remote-pc-windows-device", nonce: "b".repeat(32), timestamp: 1800000000 });
    deps.store.mockResolvedValueOnce("REPLAY").mockResolvedValueOnce("TOO_SOON");
    expect((await POST(request())).status).toBe(409);
    expect((await POST(request())).status).toBe(429);
  });
});
