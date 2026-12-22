import { randomUUID } from "node:crypto";

type FailureLog = {
  route: string;
  phase: string;
  requestId?: string;
  error: unknown;
  reason?: string;
};

function errorFields(error: unknown) {
  const value = error && typeof error === "object"
    ? error as { name?: unknown; message?: unknown; code?: unknown }
    : { message: error };
  const message = typeof value.message === "string" ? value.message : String(value.message ?? "Unknown error");
  const code = typeof value.code === "string" && /^[A-Za-z0-9_-]{1,48}$/.test(value.code) ? value.code : undefined;
  const safeMessage = message
    .replace(/https?:\/\/[^\s"'`]+/gi, "[url]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b[a-f0-9]{64}\b/gi, "[redacted]")
    .replace(/\b(token|secret|password)\b\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 240);
  return {
    errorName: typeof value.name === "string" ? value.name.slice(0, 64) : "UnknownError",
    ...(code ? { errorCode: code } : {}),
    errorMessage: safeMessage,
  };
}

export function logServerFailure(input: FailureLog) {
  const requestId = input.requestId ?? randomUUID();
  console.error("remote_pc_server_failure", {
    event: "remote_pc_server_failure",
    route: input.route,
    phase: input.phase,
    requestId,
    ...(input.reason ? { reason: input.reason } : {}),
    ...errorFields(input.error),
  });
  return requestId;
}
