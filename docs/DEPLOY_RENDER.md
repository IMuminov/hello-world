# Deploying to Render

1. Render dashboard → New → Blueprint → pick this repo/branch. It reads `render.yaml` and creates the web service and a Postgres 16 database.
2. When prompted, set `CREDENTIALS_ENCRYPTION_KEY` (`openssl rand -base64 32`) and `BETTER_AUTH_URL` (the service URL, e.g. `https://deepcluster-web.onrender.com`). `ANTHROPIC_API_KEY` is optional.
3. First deploy: the container creates the `deepcluster_app` role (`npm run db:bootstrap`), runs migrations and starts Next.js. The app will error on tenant queries until step 4.
4. Set `DATABASE_URL` on the web service: copy `DATABASE_URL_OWNER` (use the Internal URL), replace the user with `deepcluster_app` and the password with the value of `APP_DB_PASSWORD`. Save; Render redeploys.
5. Load demo data (Shell tab on the service): `npm run demo:seed -- --trucks 20 --months 3`. Sign up at `/sign-up`.

Notes
- The Render database user is the table owner (bypasses RLS, used only for migrations/auth/system tasks); `deepcluster_app` is subject to RLS.
- No worker service yet: `src/jobs` does not exist until M2.
- Free plans are for a temporary look only: web sleeps after 15 min idle, free Postgres expires after 30 days. Delete the Blueprint when done.
