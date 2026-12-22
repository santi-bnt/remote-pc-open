import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { deviceConfig } from "@/lib/redis";

export type SignedDeviceRequest = {
  deviceId: string;
  timestamp: number;
  nonce: string;
  rawBody: string;
  replayKey: string;
};

export function verifyDeviceSignature(request: NextRequest, rawBody: string): SignedDeviceRequest | null {
  try {
    if (new URL(request.url).protocol !== "https:") return null;
    const cfg = deviceConfig();
    const deviceId = request.headers.get("x-device-id") ?? "";
    const timestampText = request.headers.get("x-device-timestamp") ?? "";
    const nonce = request.headers.get("x-device-nonce") ?? "";
    const signature = request.headers.get("x-device-signature") ?? "";
    const timestamp = Number(timestampText);
    if (deviceId !== cfg.id || !/^\d{10}$/.test(timestampText)) return null;
    if (Math.abs(Date.now() - timestamp * 1000) > 90_000) return null;
    if (!/^[a-f0-9]{32,64}$/i.test(nonce) || !/^[a-f0-9]{64}$/i.test(signature)) return null;
    const message = `${deviceId}\n${timestampText}\n${nonce}\n${rawBody}`;
    const expected = createHmac("sha256", Buffer.from(cfg.secret, "hex")).update(message).digest();
    const received = Buffer.from(signature, "hex");
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
    return { deviceId, timestamp, nonce, rawBody, replayKey: `rpc:nonce:${deviceId}:${nonce}` };
  } catch {
    return null;
  }
}
