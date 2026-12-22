import { auth } from "@/auth";
import { configuredAllowedEmail } from "@/lib/google-auth";

export class UnauthorizedError extends Error {}

export async function requireAllowedUser() {
  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase();
  const allowed = configuredAllowedEmail();
  if (!email || !allowed || email !== allowed) throw new UnauthorizedError();
  return { email, name: session?.user?.name ?? "" };
}
