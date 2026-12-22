import { connect } from "mqtt";
import { randomUUID } from "node:crypto";

export type MqttWakeResult = "published" | "disabled" | "unavailable";

export async function publishMqttWake(deviceId: string, command: { id: string; createdAt: number; expiresAt: number }): Promise<MqttWakeResult> {
  const brokerUrl = process.env.EMQX_MQTT_URL;
  const username = process.env.EMQX_PUBLISHER_USERNAME;
  const password = process.env.EMQX_PUBLISHER_PASSWORD;
  if (!brokerUrl && !username && !password) return "disabled";
  if (!brokerUrl || !username || !password) return "unavailable";
  let endpoint: URL;
  try { endpoint = new URL(brokerUrl); } catch { return "unavailable"; }
  if (endpoint.protocol !== "mqtts:" || endpoint.port !== "8883" || endpoint.username || endpoint.password || (endpoint.pathname !== "" && endpoint.pathname !== "/")) return "unavailable";

  const publishedAt = Date.now();
  const remainingSeconds = Math.floor((command.expiresAt - publishedAt) / 1000);
  if (remainingSeconds < 1) return "unavailable";
  const payload = JSON.stringify({ commandId: command.id, commandCreatedAt: command.createdAt, publishedAt, expiresAt: command.expiresAt });
  const topic = `remote-pc/${deviceId}/wake`;
  return new Promise((resolve) => {
    let settled = false;
    let client: ReturnType<typeof connect> | undefined;
    const timeout = setTimeout(() => finish("unavailable"), 7000);
    const finish = (result: MqttWakeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (!client) { resolve(result); return; }
      client.end(result !== "published", {}, () => resolve(result));
    };
    try {
      client = connect(brokerUrl, {
        protocolVersion: 4,
        clientId: `rpc-vercel-${randomUUID().replaceAll("-", "")}`,
        username,
        password,
        clean: true,
        reconnectPeriod: 0,
        connectTimeout: 5000,
        keepalive: 10,
      });
      client.once("connect", () => client?.publish(topic, payload, {
        qos: 1,
        retain: false,
      }, (error) => finish(error ? "unavailable" : "published")));
      client.once("error", () => finish("unavailable"));
      client.once("close", () => finish("unavailable"));
    } catch { finish("unavailable"); }
  });
}
