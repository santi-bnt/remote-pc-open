import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const pipeline = { zrange: vi.fn(), exec: vi.fn() };
  const client = { pipeline: vi.fn(() => pipeline), eval: vi.fn() };
  return { pipeline, client, verifyDeviceSignature: vi.fn() };
});

vi.mock("@/lib/redis", () => ({ redis: () => mocks.client }));
vi.mock("@/lib/device-auth", () => ({ verifyDeviceSignature: mocks.verifyDeviceSignature }));

import { POST } from "@/app/api/device/poll/route";

describe("POST /api/device/poll with Upstash EVAL results", () => {
  beforeEach(() => {
    mocks.pipeline.zrange.mockReset().mockReturnValue(mocks.pipeline);
    mocks.pipeline.exec.mockReset().mockResolvedValue([["123e4567-e89b-42d3-a456-426614174000"], []]);
    mocks.client.eval.mockReset().mockResolvedValue({ ok: true, command: null });
    mocks.verifyDeviceSignature.mockReset().mockReturnValue({
      deviceId: "remote-pc-device", timestamp: 1, nonce: "nonce", rawBody: "{}", replayKey: "rpc:nonce:device:nonce",
    });
  });

  it("returns the already deserialized Lua object and declares candidate command keys", async () => {
    const request = new NextRequest("https://remote-pc.example.invalid/api/device/poll", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ firmware: "0.3.1", connectionId: "0123456789abcdef0123456789abcdef", uptimeSeconds: 10, rssi: -50, ip: "192.0.2.3", resetReason: "1" }),
    });
    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, command: null });
    const [, keys, args] = mocks.client.eval.mock.calls[0] as [string, string[], unknown[]];
    expect(keys).toContain("rpc:command:123e4567-e89b-42d3-a456-426614174000");
    expect(args.slice(2)).toContain("remote-pc-device");
    expect(args.slice(3)).toContain("123e4567-e89b-42d3-a456-426614174000");
    expect(args[3]).toBe(Date.parse("2026-12-14T07:59:09Z"));
  });
});
