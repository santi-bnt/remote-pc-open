export function isAuthorizedGoogleProfile(input: {
  provider?: string | null;
  email?: string | null;
  emailVerified?: boolean;
  allowedEmail?: string | null;
}) {
  const email = input.email?.trim().toLowerCase();
  const allowed = input.allowedEmail?.trim().toLowerCase();
  return input.provider === "google" && input.emailVerified === true && Boolean(allowed) && email === allowed;
}

export function configuredAllowedEmail(env: Record<string, string | undefined> = process.env) {
  return env.ALLOWED_EMAIL?.trim().toLowerCase() || undefined;
}
