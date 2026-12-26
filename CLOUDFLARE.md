# Run the whole website on Cloudflare

The pages, the booking backend and the admin dashboard all run on Cloudflare. Your data stays in Supabase (project "Himalayan treks").

## Steps (about 10 minutes)

1. Put all files of this folder on GitHub (repo `Himalayan-trek`), including the folders `public`, `supabase`, `google-drive` and `.github`. The files `worker.js` and `wrangler.toml` must be in the top level.
2. In Cloudflare: **Workers & Pages** → **Create** → **Import a repository** (GitHub) → choose `Himalayan-trek`.
   Leave the build command empty. Deploy command: `npx wrangler deploy`. Click **Save and Deploy**.
3. Open the new Worker → **Settings** → **Variables and Secrets** → **Add** (type **Secret**):
   - `ADMIN_PASSWORD`: your admin password (12+ characters)
   - `SUPABASE_SERVICE_KEY`: the secret key from Supabase → Project Settings → API Keys
   - `TOKEN_SECRET`: any long random text (keeps logins safe)
   Optional (type Text): `SITE_URL` (your address, for Google), `SHEET_WEBHOOK_URL` and secret `SHEET_WEBHOOK_SECRET` (Google Sheet copy), `UPI_ID`, `UPI_NAME`, `BANK_DETAILS`.
   Click **Deploy** after adding them.
4. Your site is live at `https://himalayan-treks.<your-account>.workers.dev`. Admin: add `/admin`.
5. Your own domain: Worker → **Settings** → **Domains & Routes** → **Add** → **Custom domain**.

## Changing the admin password later
Worker → Settings → Variables and Secrets → `ADMIN_PASSWORD` → Edit → Deploy. Everyone is signed out of /admin.

## Updates
Every time files change on GitHub, Cloudflare publishes the new version by itself (about 1 minute).

## Notes
- Rate limiting is kept per Cloudflare server, so it is lighter than on a single server. For strong protection, add a Cloudflare rate-limiting rule for `/api/*` (Security → WAF).
- Test locally: `npm install` then `npm run dev:cloudflare`.
- `npm test` checks the backend three ways: with local SQLite, with Supabase, and through the Cloudflare Worker adapter.

## Email OTP and sitemap settings

Easiest: send codes from your Gmail with `EMAIL_WEBHOOK_URL` (Text) and `EMAIL_WEBHOOK_SECRET` (Secret), see `google-drive/EMAIL-OTP-SETUP.txt`. Or add these as Secrets: `RESEND_API_KEY` (or `BREVO_API_KEY`) and `EMAIL_FROM`. Add `SITE_URL` as a variable (your website address, no slash at the end). Never add `OTP_TEST_ECHO`. See README.md.
