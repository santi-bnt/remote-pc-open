import { NextRequest, NextResponse } from "next/server";
import { requireAllowedUser, UnauthorizedError } from "@/lib/authz";
import { verifyCsrf } from "@/lib/csrf";
import { createCommand, isDeviceOnline } from "@/lib/command-store";
import { deviceConfig } from "@/lib/redis";
import { createCommandSchema } from "@/lib/schemas";
import { logServerFailure } from "@/lib/server-log";
import { randomUUID } from "node:crypto";
import { publishMqttWake } from "@/lib/mqtt-wake";

export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  let phase = "authentication";
  try {
    const user = await requireAllowedUser();
    phase = "csrf_validation";
    if (!verifyCsrf(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    phase = "request_validation";
    const text = await request.text();
    if (text.length > 512) return NextResponse.json({ error: "invalid_request" }, { status: 413 });
    let body: unknown;
    try { body = JSON.parse(text); } catch { return NextResponse.json({ error: "invalid_request" }, { status: 400 }); }
    const parsed = createCommandSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    phase = "heartbeat_lookup";
    if (!await isDeviceOnline()) return NextResponse.json({ error: "device_offline" }, { status: 409 });
    phase = "device_configuration";
    const config = deviceConfig();
    phase = "command_enqueue";
    const durationMs = parsed.data.durationMs ?? 1500;
    const created = await createCommand(user.email, config.id, parsed.data.action, parsed.data.idempotencyKey, durationMs);
    if (!created.ok && created.reason === "rate_limited") {
      return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": "60" } });
    }
    if (!created.ok && created.reason === "idempotency_uncertain") {
      return NextResponse.json({ error: "idempotency_uncertain" }, { status: 409, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } });
    }
    if (!created.ok && created.reason === "computer_online") {
      return NextResponse.json({ error: "computer_online" }, { status: 409, headers: { "Cache-Control": "no-store" } });
    }
    if (!created.ok && created.reason === "power_press_active") {
      return NextResponse.json({ error: "power_press_active" }, { status: 409, headers: { "Cache-Control": "no-store" } });
    }
    if (!created.ok || !created.command) {
      logServerFailure({ route: "/api/commands", phase, requestId, reason: "unexpected_command_store_result", error: new Error("Command store returned no command") });
      return NextResponse.json({ error: "service_unavailable", requestId }, { status: 503, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } });
    }
    let wakeTransport: "mqtt" | "https_polling" = "https_polling";
    if (!created.duplicate) {
      phase = "mqtt_wake_publish";
      try {
        if (await publishMqttWake(config.id, created.command) === "published") wakeTransport = "mqtt";
      } catch (error) {
        logServerFailure({ route: "/api/commands", phase, requestId, reason: "mqtt_wake_unavailable", error });
      }
    }
    console.info("remote_pc_wake_dispatch", { route: "/api/commands", requestId, transport: created.duplicate ? "duplicate_not_republished" : wakeTransport });
    return NextResponse.json({ command: created.command, duplicate: created.duplicate, wakeTransport }, {
      status: created.duplicate ? 200 : 202,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    logServerFailure({ route: "/api/commands", phase, requestId, error });
    return NextResponse.json({ error: "service_unavailable", requestId }, { status: 503, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } });
  }
}
