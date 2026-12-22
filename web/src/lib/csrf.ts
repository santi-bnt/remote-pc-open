import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

export function verifySameOrigin(request: NextRequest): boolean {
  try {
    const origin = request.headers.get("origin");
    const fetchSite = request.headers.get("sec-fetch-site");
    if (!origin || new URL(origin).origin !== new URL(request.url).origin) return false;
    return fetchSite === null || fetchSite === "same-origin";
  } catch { return false; }
}

export function verifyCsrf(request: NextRequest): boolean {
  if (!verifySameOrigin(request)) return false;
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return false;
  const cookie = request.cookies.get(request.nextUrl.protocol === "https:" ? "__Host-rpc-csrf" : "rpc-csrf")?.value;
  const header = request.headers.get("x-csrf-token");
  if (!cookie || !header || cookie.length !== header.length) return false;
  return timingSafeEqual(Buffer.from(cookie), Buffer.from(header));
}
