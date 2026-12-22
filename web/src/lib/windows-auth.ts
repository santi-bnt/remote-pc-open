import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

export function windowsDeviceConfig() {
  const id = process.env.REMOTE_PC_WINDOWS_DEVICE_ID;
  const secret = process.env.REMOTE_PC_WINDOWS_DEVICE_SECRET;
  if (!id || !/^[a-zA-Z0-9_-]{8,48}$/.test(id) || !secret || !/^[a-f0-9]{64}$/i.test(secret)) {
    throw new Error("Windows device credentials are not configured");
  }
  return { id, secret };
}

export function verifyWindowsSignature(request: NextRequest, rawBody: string) {
  try {
    if (new URL(request.url).protocol !== "https:") return null;
    const cfg = windowsDeviceConfig();
    const id = request.headers.get("x-windows-device-id") ?? "";
    const timestamp = request.headers.get("x-windows-timestamp") ?? "";
    const nonce = request.headers.get("x-windows-nonce") ?? "";
    const signature = request.headers.get("x-windows-signature") ?? "";
    if (id !== cfg.id || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp) * 1000) > 90_000) return null;
    if (!/^[a-f0-9]{32,64}$/i.test(nonce) || !/^[a-f0-9]{64}$/i.test(signature)) return null;
    const expected = createHmac("sha256", Buffer.from(cfg.secret, "hex")).update(`${id}\n${timestamp}\n${nonce}\n${rawBody}`).digest();
    const received = Buffer.from(signature, "hex");
    if (received.length !== expected.length || !timingSafeEqual(expected, received)) return null;
    return { id, nonce, timestamp: Number(timestamp) };
  } catch { return null; }
}
