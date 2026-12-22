import { createHmac, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { verifyWindowsSignature } from "@/lib/windows-auth";

describe("Windows device HMAC authentication", () => {
  it("accepts the dedicated credential signature over HTTPS and rejects tampering", () => {
    vi.stubEnv("REMOTE_PC_WINDOWS_DEVICE_ID", "windows-agent-01");
    const secret = "11".repeat(32);
    vi.stubEnv("REMOTE_PC_WINDOWS_DEVICE_SECRET", secret);
    const body = JSON.stringify({ kind: "heartbeat" });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = randomBytes(16).toString("hex");
    const signature = createHmac("sha256", Buffer.from(secret, "hex")).update(`windows-agent-01\n${timestamp}\n${nonce}\n${body}`).digest("hex");
    const request = (payload: string) => new NextRequest("https://remote-pc.example.invalid/api/windows/heartbeat", { method: "POST", body: payload, headers: {
      "x-windows-device-id": "windows-agent-01", "x-windows-timestamp": timestamp, "x-windows-nonce": nonce, "x-windows-signature": signature,
    } });
    expect(verifyWindowsSignature(request(body), body)).not.toBeNull();
    expect(verifyWindowsSignature(request(body), `${body} `)).toBeNull();
    vi.unstubAllEnvs();
  });
});
