import { describe, expect, it } from "vitest";
import { parseRedisJson } from "@/lib/redis-response";

describe("Upstash EVAL response decoding", () => {
  it("accepts the object returned by automatic JSON deserialization", () => {
    const result = { ok: true, command: { id: "command-id" } };
    expect(parseRedisJson(result)).toBe(result);
  });

  it("also parses raw JSON strings when automatic deserialization is disabled", () => {
    expect(parseRedisJson<{ ok: boolean }>("{\"ok\":true}")).toEqual({ ok: true });
  });

  it("reproduces the old failure when JSON.parse receives an already decoded object", () => {
    expect(() => JSON.parse({ ok: true } as unknown as string)).toThrow();
    expect(parseRedisJson({ ok: true })).toEqual({ ok: true });
  });
});
