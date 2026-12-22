import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { verifyWindowsSignature } from "@/lib/windows-auth";
import { storeWindowsHeartbeat } from "@/lib/command-store";
import { windowsHeartbeatSchema } from "@/lib/schemas";
import { logServerFailure } from "@/lib/server-log";

export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  let phase = "request_body";
  try {
    if (new URL(request.url).protocol !== "https:") return NextResponse.json({ error: "https_required" }, { status: 400 });
    const raw = await request.text();
    if (raw.length > 1024) return NextResponse.json({ error: "invalid_request" }, { status: 413 });
    const signed = verifyWindowsSignature(request, raw);
    if (!signed) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "invalid_request" }, { status: 400 }); }
    const parsed = windowsHeartbeatSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    phase = "heartbeat_store";
    const result = await storeWindowsHeartbeat({
      ...parsed.data, lastSeen: Date.now(), authTimestamp: signed.timestamp, authNonce: signed.nonce,
    });
    if (result === "REPLAY" || result === "STALE") return NextResponse.json({ error: "replay_rejected" }, { status: 409 });
    if (result === "TOO_SOON") return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": "25" } });
    if (result !== "OK") throw new Error("Windows heartbeat store returned an unexpected result");
    return NextResponse.json({ accepted: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logServerFailure({ route: "/api/windows/heartbeat", phase, requestId, error });
    return NextResponse.json({ error: "temporarily_unavailable", requestId }, { status: 503, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } });
  }
}
