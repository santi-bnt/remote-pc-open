import { NextResponse } from "next/server";
import { requireAllowedUser, UnauthorizedError } from "@/lib/authz";
import { readDashboardState } from "@/lib/command-store";
import { logServerFailure } from "@/lib/server-log";
import { randomUUID } from "node:crypto";

export async function GET() {
  const requestId = randomUUID();
  let phase = "authentication";
  try {
    await requireAllowedUser();
    phase = "dashboard_read";
    return NextResponse.json(await readDashboardState(), {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    logServerFailure({ route: "/api/status", phase, requestId, error });
    return NextResponse.json({ error: "service_unavailable", requestId }, { status: 503, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } });
  }
}
