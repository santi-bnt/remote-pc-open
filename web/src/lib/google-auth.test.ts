import { describe, expect, it } from "vitest";
import { configuredAllowedEmail, isAuthorizedGoogleProfile } from "./google-auth";

describe("Google allowlist environment", () => {
  it("reads and normalizes ALLOWED_EMAIL", () => {
    expect(configuredAllowedEmail({ ALLOWED_EMAIL: " Owner@Example.com " })).toBe("owner@example.com");
  });

  it("keeps the allowlist closed when ALLOWED_EMAIL is absent", () => {
    expect(configuredAllowedEmail({})).toBeUndefined();
  });
});

describe("Google allowlist", () => {
  const allowedEmail = "owner@example.com";
  it("allows only the verified configured Google account", () => {
    expect(isAuthorizedGoogleProfile({ provider: "google", email: "OWNER@example.com", emailVerified: true, allowedEmail })).toBe(true);
    expect(isAuthorizedGoogleProfile({ provider: "google", email: "owner@example.com", emailVerified: false, allowedEmail })).toBe(false);
    expect(isAuthorizedGoogleProfile({ provider: "google", email: "other@example.com", emailVerified: true, allowedEmail })).toBe(false);
    expect(isAuthorizedGoogleProfile({ provider: "github", email: "owner@example.com", emailVerified: true, allowedEmail })).toBe(false);
    expect(isAuthorizedGoogleProfile({ provider: "google", email: "owner@example.com", emailVerified: true, allowedEmail: undefined })).toBe(false);
  });
});
