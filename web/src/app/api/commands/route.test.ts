import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => {
  class UnauthorizedError extends Error {}
  return {
    UnauthorizedError,
    requireAllowedUser: vi.fn(),
    verifyCsrf: vi.fn(),
    createCommand: vi.fn(),
    isDeviceOnline: vi.fn(),
    deviceConfig: vi.fn(),
    publishMqttWake: vi.fn(),
  };
});

vi.mock("@/lib/authz", () => ({ UnauthorizedError: deps.UnauthorizedError, requireAllowedUser: deps.requireAllowedUser }));
vi.mock("@/lib/csrf", () => ({ verifyCsrf: deps.verifyCsrf }));
vi.mock("@/lib/command-store", () => ({ createCommand: deps.createCommand, isDeviceOnline: deps.isDeviceOnline }));
vi.mock("@/lib/redis", () => ({ deviceConfig: deps.deviceConfig }));
vi.mock("@/lib/mqtt-wake", () => ({ publishMqttWake: deps.publishMqttWake }));

import { POST } from "@/app/api/commands/route";

describe("POST /api/commands infrastructure failures", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Object.values(deps).forEach((dependency) => {
      if (typeof dependency === "function" && "mockReset" in dependency) dependency.mockReset();
    });
  });

  it("returns a sanitized 503 and logs the failing stage for Redis errors", async () => {
    deps.requireAllowedUser.mockResolvedValue({ email: "owner@example.invalid", name: "Owner" });
    deps.verifyCsrf.mockReturnValue(true);
    deps.isDeviceOnline.mockResolvedValue(true);
    deps.deviceConfig.mockReturnValue({ id: "remote-pc-device", secret: "unused" });
    deps.createCommand.mockRejectedValue(Object.assign(new Error("ERR Dynamic keys are not allowed"), { code: "ERR_SCRIPT" }));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const request = new NextRequest("https://remote-pc.example.invalid/api/commands", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://remote-pc.example.invalid" },
      body: JSON.stringify({ action: "power_press", idempotencyKey: "123e4567-e89b-42d3-a456-426614174000" }),
    });

    const response = await POST(request);
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body).toMatchObject({ error: "service_unavailable" });
    expect(body.requestId).toBe(response.headers.get("x-request-id"));
    expect(JSON.stringify(body)).not.toContain("Dynamic keys");
    expect(log).toHaveBeenCalledWith("remote_pc_server_failure", expect.objectContaining({
      route: "/api/commands", phase: "command_enqueue", errorCode: "ERR_SCRIPT",
    }));
  });

  it("keeps a recent Windows heartbeat from queueing a physical press", async () => {
    deps.requireAllowedUser.mockResolvedValue({ email: "owner@example.invalid", name: "Owner" });
    deps.verifyCsrf.mockReturnValue(true);
    deps.isDeviceOnline.mockResolvedValue(true);
    deps.deviceConfig.mockReturnValue({ id: "remote-pc-device", secret: "unused" });
    deps.createCommand.mockResolvedValue({ ok: false, reason: "computer_online" });
    const request = new NextRequest("https://remote-pc.example.invalid/api/commands", {
      method: "POST", headers: { "content-type": "application/json", origin: "https://remote-pc.example.invalid" },
      body: JSON.stringify({ action: "power_press", idempotencyKey: "123e4567-e89b-42d3-a456-426614174000", durationMs: 1500 }),
    });
    const response = await POST(request);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "computer_online" });
  });

  it("publishes a wake hint only for a newly stored command and leaves the command durable in Redis", async () => {
    deps.requireAllowedUser.mockResolvedValue({ email: "owner@example.invalid", name: "Owner" });
    deps.verifyCsrf.mockReturnValue(true);
    deps.isDeviceOnline.mockResolvedValue(true);
    deps.deviceConfig.mockReturnValue({ id: "remote-pc-device", secret: "unused" });
    const command = { id: "123e4567-e89b-42d3-a456-426614174001", createdAt: Date.now(), expiresAt: Date.now() + 360000, status: "Pending" };
    deps.createCommand.mockResolvedValue({ ok: true, duplicate: false, command });
    deps.publishMqttWake.mockResolvedValue("published");
    const request = () => new NextRequest("https://remote-pc.example.invalid/api/commands", {
      method: "POST", headers: { "content-type": "application/json", origin: "https://remote-pc.example.invalid" },
      body: JSON.stringify({ action: "wol", idempotencyKey: "123e4567-e89b-42d3-a456-426614174000" }),
    });

    const response = await POST(request());
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ command: { id: command.id }, duplicate: false, wakeTransport: "mqtt" });
    expect(deps.publishMqttWake).toHaveBeenCalledWith("remote-pc-device", command);
  });

  it("does not republish MQTT for an idempotent duplicate and reports HTTPS fallback", async () => {
    deps.requireAllowedUser.mockResolvedValue({ email: "owner@example.invalid", name: "Owner" });
    deps.verifyCsrf.mockReturnValue(true);
    deps.isDeviceOnline.mockResolvedValue(true);
    deps.deviceConfig.mockReturnValue({ id: "remote-pc-device", secret: "unused" });
    deps.createCommand.mockResolvedValue({ ok: true, duplicate: true, command: { id: "123e4567-e89b-42d3-a456-426614174001", createdAt: Date.now(), expiresAt: Date.now() + 360000, status: "Pending" } });
    const request = new NextRequest("https://remote-pc.example.invalid/api/commands", {
      method: "POST", headers: { "content-type": "application/json", origin: "https://remote-pc.example.invalid" },
      body: JSON.stringify({ action: "wol", idempotencyKey: "123e4567-e89b-42d3-a456-426614174000" }),
    });
    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ duplicate: true, wakeTransport: "https_polling" });
    expect(deps.publishMqttWake).not.toHaveBeenCalled();
  });

  it("returns a sanitized conflict when a physical press cooldown is active", async () => {
    deps.requireAllowedUser.mockResolvedValue({ email: "owner@example.invalid", name: "Owner" });
    deps.verifyCsrf.mockReturnValue(true);
    deps.isDeviceOnline.mockResolvedValue(true);
    deps.deviceConfig.mockReturnValue({ id: "remote-pc-device", secret: "unused" });
    deps.createCommand.mockResolvedValue({ ok: false, reason: "power_press_active" });
    const request = new NextRequest("https://remote-pc.example.invalid/api/commands", {
      method: "POST", headers: { "content-type": "application/json", origin: "https://remote-pc.example.invalid" },
      body: JSON.stringify({ action: "power_press", idempotencyKey: "123e4567-e89b-42d3-a456-426614174000", durationMs: 1500 }),
    });
    const response = await POST(request);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "power_press_active" });
    expect(deps.publishMqttWake).not.toHaveBeenCalled();
  });
});
