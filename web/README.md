# Web application

Next.js App Router dashboard and API. Auth.js (Google) limits access to one configured, verified email. Mutations use server-side authorization, CSRF and same-origin checks. ESP32/Windows device APIs are HMAC-authenticated; Redis scripts provide atomic queue/idempotency and replay/rate-limit storage. MQTT/TLS is an unretained wake signal only.

Use the root [installation guide](../docs/INSTALL.md). Copy `.env.example` to `.env.local` for local development and provide values only from your own accounts. Never deploy with example placeholders or reuse another installation's credentials.

```powershell
npm ci
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run build
```

OAuth callback in a deployment must use that operator's host: `https://<your-project>.vercel.app/api/auth/callback/google`.
