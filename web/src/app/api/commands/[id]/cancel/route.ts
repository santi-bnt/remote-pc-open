import { NextRequest, NextResponse } from "next/server";
import { requireAllowedUser, UnauthorizedError } from "@/lib/authz";
import { verifyCsrf } from "@/lib/csrf";
import { cancelCommand } from "@/lib/command-store";
import { logServerFailure } from "@/lib/server-log";
import { randomUUID } from "node:crypto";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = randomUUID();
  let phase = "authentication";
  try {
    await requireAllowedUser();
    phase = "csrf_validation";
    if (!verifyCsrf(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    phase = "request_validation";
    const { id } = await context.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
    phase = "command_cancel";
    const result = await cancelCommand(id);
    if (!result.ok) return NextResponse.json({ error: result.reason ?? "not_found" }, { status: result.reason === "not_pending" ? 409 : 404 });
    return NextResponse.json({ command: result.command }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    logServerFailure({ route: "/api/commands/[id]/cancel", phase, requestId, error });
    return NextResponse.json({ error: "service_unavailable", requestId }, { status: 503, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } });
  }
}
