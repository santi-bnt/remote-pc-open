import { auth, signIn, signOut } from "@/auth";
import { Dashboard } from "@/components/dashboard";
import { configuredAllowedEmail } from "@/lib/google-auth";

export default async function Home() {
  const session = await auth();
  const signInGoogle = async () => {
    "use server";
    await signIn("google", { redirectTo: "/" });
  };
  const signOutUser = async () => {
    "use server";
    await signOut({ redirectTo: "/" });
  };

  if (session?.user?.email) {
    return (
      <Dashboard
        email={session.user.email}
        displayName={session.user.name ?? ""}
        signOutAction={signOutUser}
      />
    );
  }

  const authReady = Boolean(
    process.env.AUTH_GOOGLE_ID &&
      process.env.AUTH_GOOGLE_SECRET &&
      configuredAllowedEmail(),
  );

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <div className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 40 40" fill="none"><rect width="40" height="40" rx="13" fill="currentColor" opacity=".1"/><path d="M20 8v13m-8-5.5a11 11 0 1 0 16 0" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/></svg>
        </div>
        <p className="eyebrow">REMOTE PC · PERSONAL</p>
        <h1>Tu computadora,<br />a un toque de distancia.</h1>
        <p className="auth-copy">Controla el encendido a través de tu ESP32. Los comandos físicos solo se envían después de autenticarte y confirmar cada acción.</p>
        {authReady ? (
          <form action={signInGoogle}>
            <button className="button button-primary sign-in" type="submit">
              <GoogleIcon /> Continuar con Google
            </button>
          </form>
        ) : (
          <div className="notice" role="status">El acceso todavía no está configurado. Completa las variables de Google OAuth y la cuenta autorizada según <code>web/.env.example</code>.</div>
        )}
        <p className="fine-print">Acceso privado · Solo cuenta autorizada</p>
      </section>
    </main>
  );
}

function GoogleIcon() {
  return <svg aria-hidden="true" viewBox="0 0 18 18" width="18" height="18"><path fill="#4285F4" d="M17.64 9.2c0-.63-.06-1.24-.16-1.82H9v3.44h4.84a4.14 4.14 0 0 1-1.8 2.72v2.23h2.91c1.7-1.57 2.69-3.88 2.69-6.57Z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.81 5.96-2.2l-2.91-2.26c-.81.54-1.84.86-3.05.86-2.35 0-4.34-1.59-5.06-3.73H.94v2.32A9 9 0 0 0 9 18Z"/><path fill="#FBBC05" d="M3.94 10.67a5.4 5.4 0 0 1 0-3.44V4.91H.94a9 9 0 0 0 0 8.08l3-2.32Z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.43 1.35l2.57-2.57A8.6 8.6 0 0 0 9 0a9 9 0 0 0-8.06 4.91l3 2.32C4.66 5.17 6.65 3.58 9 3.58Z"/></svg>;
}
