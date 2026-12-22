import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { verifyDeviceSignature } from "./device-auth";

const previousId = process.env.REMOTE_PC_DEVICE_ID;
const previousSecret = process.env.REMOTE_PC_DEVICE_SECRET;
const deviceId = "remote-pc-device";
const secret = "ab".repeat(32);

function signedRequest(body: string, timestamp = Math.floor(Date.now() / 1000), protocol = "https") {
  const nonce = "cd".repeat(24);
  const timestampText = String(timestamp);
  const signature = createHmac("sha256", Buffer.from(secret, "hex"))
    .update(`${deviceId}\n${timestampText}\n${nonce}\n${body}`).digest("hex");
  return new NextRequest(`${protocol}://remote-pc.example/api/device/poll`, { method: "POST", body, headers: {
    "x-device-id": deviceId, "x-device-timestamp": timestampText,
    "x-device-nonce": nonce, "x-device-signature": signature,
  } });
}

describe("ESP32 HMAC authentication", () => {
  afterEach(() => {
    if (previousId === undefined) delete process.env.REMOTE_PC_DEVICE_ID; else process.env.REMOTE_PC_DEVICE_ID = previousId;
    if (previousSecret === undefined) delete process.env.REMOTE_PC_DEVICE_SECRET; else process.env.REMOTE_PC_DEVICE_SECRET = previousSecret;
  });
  it("requires HTTPS, signed body, the configured id, and a fresh timestamp", () => {
    process.env.REMOTE_PC_DEVICE_ID = deviceId;
    process.env.REMOTE_PC_DEVICE_SECRET = secret;
    const body = "{}";
    expect(verifyDeviceSignature(signedRequest(body), body)?.deviceId).toBe(deviceId);
    expect(verifyDeviceSignature(signedRequest(body, Math.floor(Date.now() / 1000), "http"), body)).toBeNull();
    expect(verifyDeviceSignature(signedRequest(body, Math.floor(Date.now() / 1000) - 120), body)).toBeNull();
    expect(verifyDeviceSignature(signedRequest(body), "{\"changed\":true}")).toBeNull();
  });
});
