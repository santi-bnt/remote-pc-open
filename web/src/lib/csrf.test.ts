import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { verifyCsrf } from "./csrf";

function request(headers: Record<string, string>) {
  return new NextRequest("https://remote-pc.example/api/commands", {
    method: "POST",
    headers: {
      origin: "https://remote-pc.example",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
      cookie: "__Host-rpc-csrf=nonce-123",
      "x-csrf-token": "nonce-123",
      ...headers,
    },
  });
}

describe("remote mutation CSRF guard", () => {
  it("accepts only matching same-origin cookie and token", () => {
    expect(verifyCsrf(request({}))).toBe(true);
    expect(verifyCsrf(request({ "x-csrf-token": "other-value" }))).toBe(false);
    expect(verifyCsrf(request({ origin: "https://evil.example" }))).toBe(false);
    expect(verifyCsrf(request({ "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(verifyCsrf(request({ "content-type": "text/plain" }))).toBe(false);
  });
});
