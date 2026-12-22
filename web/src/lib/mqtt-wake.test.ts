import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ connect: vi.fn(), publish: vi.fn() }));
vi.mock("mqtt", () => ({ connect: mocks.connect }));

import { publishMqttWake } from "@/lib/mqtt-wake";

describe("MQTT wake hint", () => {
  const original = { url: process.env.EMQX_MQTT_URL, username: process.env.EMQX_PUBLISHER_USERNAME, password: process.env.EMQX_PUBLISHER_PASSWORD };
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.EMQX_MQTT_URL = "mqtts://broker.example.emqxsl.com:8883";
    process.env.EMQX_PUBLISHER_USERNAME = "vercel-publisher";
    process.env.EMQX_PUBLISHER_PASSWORD = "not-a-real-secret";
  });
  afterEach(() => {
    if (original.url === undefined) delete process.env.EMQX_MQTT_URL; else process.env.EMQX_MQTT_URL = original.url;
    if (original.username === undefined) delete process.env.EMQX_PUBLISHER_USERNAME; else process.env.EMQX_PUBLISHER_USERNAME = original.username;
    if (original.password === undefined) delete process.env.EMQX_PUBLISHER_PASSWORD; else process.env.EMQX_PUBLISHER_PASSWORD = original.password;
  });

  it("publishes an expiring QoS 1 wake hint without retaining it", async () => {
    const client = new EventEmitter() as EventEmitter & { publish: typeof mocks.publish; end: (force: boolean, options: object, callback: () => void) => void };
    client.publish = vi.fn((_topic: string, _payload: string, _options: object, callback: (error?: Error) => void) => callback());
    client.end = vi.fn((_force: boolean, _options: object, callback: () => void) => callback());
    mocks.connect.mockImplementation(() => { queueMicrotask(() => client.emit("connect")); return client; });
    const command = { id: "123e4567-e89b-42d3-a456-426614174000", createdAt: Date.now(), expiresAt: Date.now() + 360_000 };

    await expect(publishMqttWake("remote-pc-device", command)).resolves.toBe("published");
    expect(mocks.connect).toHaveBeenCalledWith("mqtts://broker.example.emqxsl.com:8883", expect.objectContaining({ protocolVersion: 4, reconnectPeriod: 0, clean: true }));
    expect(client.publish).toHaveBeenCalledWith("remote-pc/remote-pc-device/wake", expect.any(String), expect.objectContaining({ qos: 1, retain: false }), expect.any(Function));
    const payload = JSON.parse(client.publish.mock.calls[0][1] as string);
    expect(payload).toMatchObject({ commandId: command.id, commandCreatedAt: command.createdAt, expiresAt: command.expiresAt });
    expect(payload.publishedAt).toEqual(expect.any(Number));
  });

  it("fails closed on non-TLS URLs or incomplete credentials", async () => {
    const command = { id: "123e4567-e89b-42d3-a456-426614174000", createdAt: Date.now(), expiresAt: Date.now() + 360_000 };
    process.env.EMQX_MQTT_URL = "mqtt://broker.example:1883";
    await expect(publishMqttWake("remote-pc-device", command)).resolves.toBe("unavailable");
    expect(mocks.connect).not.toHaveBeenCalled();
    delete process.env.EMQX_PUBLISHER_PASSWORD;
    await expect(publishMqttWake("remote-pc-device", command)).resolves.toBe("unavailable");
  });

  it("keeps HTTPS fallback when MQTT variables are absent", async () => {
    delete process.env.EMQX_MQTT_URL;
    delete process.env.EMQX_PUBLISHER_USERNAME;
    delete process.env.EMQX_PUBLISHER_PASSWORD;
    await expect(publishMqttWake("remote-pc-device", { id: "cmd", createdAt: 1, expiresAt: Date.now() + 60000 })).resolves.toBe("disabled");
    expect(mocks.connect).not.toHaveBeenCalled();
  });
});
