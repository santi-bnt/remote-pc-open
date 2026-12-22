import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { configuredAllowedEmail, isAuthorizedGoogleProfile } from "@/lib/google-auth";

const allowedEmail = configuredAllowedEmail();

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Google({ authorization: { params: { prompt: "select_account" } } }),
  ],
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  pages: { signIn: "/" },
  callbacks: {
    signIn({ account, profile, user }) {
      const googleProfile = profile as (typeof profile & { email_verified?: boolean }) | undefined;
      return isAuthorizedGoogleProfile({
        provider: account?.provider,
        email: googleProfile?.email ?? user.email,
        emailVerified: googleProfile?.email_verified,
        allowedEmail,
      });
    },
    session({ session, token }) {
      if (!token.sub || !token.email || token.email.toLowerCase() !== allowedEmail) {
        return { expires: session.expires };
      }
      return {
        expires: session.expires,
        user: {
          name: session.user?.name,
          email: token.email,
          image: session.user?.image,
        },
      };
    },
  },
});
