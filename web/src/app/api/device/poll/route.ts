import { NextRequest, NextResponse } from "next/server";
import { verifyDeviceSignature } from "@/lib/device-auth";
import { pollScript } from "@/lib/command-store";
import { redis } from "@/lib/redis";
import { deviceHeartbeatSchema } from "@/lib/schemas";
import { logServerFailure } from "@/lib/server-log";
import { parseRedisJson } from "@/lib/redis-response";
import { randomUUID } from "node:crypto";

// Deployment cutover: commands accepted before this fix are never actuated after rollout.
const commandReleaseCutoverMs = Date.parse("2026-12-14T07:59:09Z");

export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  let phase = "request_body";
  const raw = await request.text();
  if (raw.length > 2048) return NextResponse.json({ error: "invalid_request" }, { status: 413 });
  const signed = verifyDeviceSignature(request, raw);
  if (!signed) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "invalid_request" }, { status: 400 }); }
  const parsed = deviceHeartbeatSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  try {
    phase = "poll_candidates";
    const now = Date.now();
    const [pendingIds, expiredInflightIds] = await redis().pipeline()
      .zrange<string[]>("rpc:commands:pending", 0, 19)
      .zrange<string[]>("rpc:commands:inflight", "-inf", now - 120_000, { byScore: true, offset: 0, count: 20 })
      .exec<[string[], string[]]>();
    const candidateIds = [...new Set([
      ...(pendingIds ?? []),
      ...(expiredInflightIds ?? []),
      ...(parsed.data.recovery ? [parsed.data.recovery.id] : []),
    ])];
    const commandKeys = candidateIds.map((id) => `rpc:command:${id}`);
    phase = "heartbeat_and_command_poll";
    const result = await redis().eval<[number, string, string, number, ...string[]], unknown>(pollScript, [
      signed.replayKey, "rpc:device:heartbeat", "rpc:commands:pending", "rpc:events", "rpc:commands:inflight", "rpc:device:rate",
      ...commandKeys,
    ], [now, JSON.stringify(parsed.data), signed.deviceId, commandReleaseCutoverMs, ...candidateIds]);
    if (result === "RATE_LIMITED") return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": "30" } });
    if (result === "REPLAY") return NextResponse.json({ error: "replay_rejected" }, { status: 409 });
    return NextResponse.json(parseRedisJson(result), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logServerFailure({ route: "/api/device/poll", phase, requestId, error });
    return NextResponse.json({ error: "temporarily_unavailable", requestId }, { status: 503, headers: { "Retry-After": "30", "X-Request-Id": requestId } });
  }
}
