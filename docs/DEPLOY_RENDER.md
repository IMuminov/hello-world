# Deploying to Render

1. Render dashboard → New → Blueprint → pick this repo/branch. It reads `render.yaml` and creates the web service and a Postgres 16 database.
2. When prompted, set `CREDENTIALS_ENCRYPTION_KEY` (`openssl rand -base64 32`) and `BETTER_AUTH_URL` (the service URL, e.g. `https://deepcluster-web.onrender.com`). `ANTHROPIC_API_KEY` is optional.
3. Each deploy creates or updates the `deepcluster_app` role (`npm run db:bootstrap`), runs migrations and starts Next.js. Do not set `DATABASE_URL`: the app derives it from `DATABASE_URL_OWNER` and `APP_DB_PASSWORD`, with the password correctly encoded. (A hand-built URL with the raw generated password breaks: it contains `/`, `+` or `=`.)
4. `BETTER_AUTH_URL` must be the exact public URL of the service; otherwise sign-in is refused with 403 "Invalid origin".
5. Load demo data (Shell tab on the service): `npm run demo:seed -- --trucks 20 --months 3`. Sign up at `/sign-up`.

Notes
- The Render database user is the table owner (bypasses RLS, used only for migrations/auth/system tasks); `deepcluster_app` is subject to RLS.
- No worker service yet: `src/jobs` does not exist until M2.
- Free plans are for a temporary look only: web sleeps after 15 min idle, free Postgres expires after 30 days. Delete the Blueprint when done.
