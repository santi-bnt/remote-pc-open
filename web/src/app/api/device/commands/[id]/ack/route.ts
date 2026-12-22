import { NextRequest, NextResponse } from "next/server";
import { verifyDeviceSignature } from "@/lib/device-auth";
import { ackScript } from "@/lib/command-store";
import { redis } from "@/lib/redis";
import { deviceAckSchema } from "@/lib/schemas";
import { logServerFailure } from "@/lib/server-log";
import { parseRedisJson } from "@/lib/redis-response";
import { randomUUID } from "node:crypto";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = randomUUID();
  let phase = "request_body";
  const raw = await request.text();
  if (raw.length > 512) return NextResponse.json({ error: "invalid_request" }, { status: 413 });
  const signed = verifyDeviceSignature(request, raw);
  if (!signed) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "invalid_request" }, { status: 400 }); }
  const parsed = deviceAckSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  try {
    phase = "ack_transition";
    const result = await redis().eval<[string, number, string, string], unknown>(ackScript, [
      signed.replayKey, `rpc:command:${id}`, "rpc:events", "rpc:commands:inflight",
    ], [parsed.data.state, Date.now(), parsed.data.message ?? "", signed.deviceId]);
    if (result === "REPLAY") return NextResponse.json({ error: "replay_rejected" }, { status: 409 });
    const response = parseRedisJson<{ ok: boolean; reason?: string; command?: unknown }>(result);
    if (!response.ok) return NextResponse.json({ error: response.reason }, { status: response.reason === "not_found" ? 404 : 409 });
    return NextResponse.json({ command: response.command }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logServerFailure({ route: "/api/device/commands/[id]/ack", phase, requestId, error });
    return NextResponse.json({ error: "temporarily_unavailable", requestId }, { status: 503, headers: { "Retry-After": "30", "X-Request-Id": requestId } });
  }
}
