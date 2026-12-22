import { afterEach, describe, expect, it, vi } from "vitest";
import { logServerFailure } from "@/lib/server-log";

describe("server failure logs", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps diagnostic context while removing credential material", () => {
    const error = Object.assign(new Error("ERR Dynamic keys rejected Bearer abcdef https://secret.example/path token=private"), { code: "ERR_SCRIPT" });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const requestId = logServerFailure({ route: "/api/commands", phase: "command_enqueue", error });
    const fields = log.mock.calls[0][1] as Record<string, string>;
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(fields).toMatchObject({ event: "remote_pc_server_failure", route: "/api/commands", phase: "command_enqueue", errorCode: "ERR_SCRIPT" });
    expect(fields.errorMessage).toContain("ERR Dynamic keys rejected");
    expect(fields.errorMessage).not.toContain("abcdef");
    expect(fields.errorMessage).not.toContain("secret.example");
    expect(fields.errorMessage).not.toContain("private");
  });
});
