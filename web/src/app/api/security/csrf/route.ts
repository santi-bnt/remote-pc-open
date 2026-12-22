import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAllowedUser, UnauthorizedError } from "@/lib/authz";

export async function GET(request: NextRequest) {
  try {
    await requireAllowedUser();
    const token = randomBytes(32).toString("hex");
    const secure = request.nextUrl.protocol === "https:";
    const response = NextResponse.json({ token }, { headers: { "Cache-Control": "no-store" } });
    response.cookies.set(secure ? "__Host-rpc-csrf" : "rpc-csrf", token, {
      httpOnly: false, secure, sameSite: "strict", path: "/", maxAge: 7200,
    });
    return response;
  } catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
