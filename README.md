# HomeTaste

HomeTaste is a role-based food ordering system with separate customer, cook, driver, and admin flows.

The code includes authentication flows, live order routing fields, driver dispatch, scheduled orders, cook verification, meal subscriptions, order tracking, cook analytics, social actions, 15% commission accounting, payment escrow records, and refund review.

**Current status:** the [public site](https://faresfadly1.github.io/HomeTaste/) runs in static fallback mode. No production backend or payment provider is connected to it, so orders and payments there are not real. The full system runs locally with the Node.js backend.

## Roles

| Role | What they can do |
| --- | --- |
| Customer | Browse cooks and dishes, order now or for later, subscribe to weekly plans, follow and comment, track orders, report refund issues |
| Cook | Apply for approval, manage dishes and plans, accept and prepare orders, see payouts and analytics |
| Driver | See ready orders, accept deliveries, share the location, mark orders as delivered, see daily earnings |
| Admin | Approve cooks, follow all orders, answer support messages, review refunds, see the audit log |

## Screenshots

Taken on 28 December 2026 from a local copy with empty demo data.

| Admin dashboard | Driver hub |
| --- | --- |
| ![Admin dashboard with order, refund and payout counters](docs/screenshots/admin-dashboard.png) | ![Driver hub with driver status, deliveries and daily earnings](docs/screenshots/driver-hub.png) |

![Sign-in page of the public site](docs/screenshots/sign-in.jpg)

The pictures in [`design-references/`](design-references/) are design drafts, not screenshots of the app.

## Architecture

```mermaid
flowchart LR
    B[Browser<br/>public/] -->|/api| S[Node.js backend<br/>server.js]
    B -.->|no backend configured| F[Static fallback<br/>in the browser]
    S --> J[(Local JSON<br/>development)]
    S --> D[(Supabase PostgreSQL<br/>optional)]
    S -.-> P[Optional: Stripe, iyzico, PayTR,<br/>Firebase, OneSignal, Google sign-in]
```

- The browser never talks to the database. Every request goes through `server.js`, which checks the session and the role.
- Passwords are stored as salted scrypt hashes. Sensitive endpoints have rate limits.
- [`supabase/schema.sql`](supabase/schema.sql) defines 15 tables with row level security enabled on all of them: users, sessions and tokens, cook profiles, dishes, orders, messages, notifications and devices, payments, refunds, meal plans, subscriptions, social actions and the admin audit log.

## Current stack

- Static frontend hosted on GitHub Pages
- Node.js backend in `server.js`
- Local JSON storage for development
- Supabase-ready production persistence
- GitHub Pages can run in static fallback mode when no production API is configured

## Frontend source of truth

The deployed frontend source is the [`public/`](public/) directory. Files at the repository root such as `index.html`, `marketplace.html`, `app.js`, `styles.css`, and `404.html` are only lightweight compatibility stubs that point to `public/`; do not edit them for product changes.

For clean handoff ZIPs, use:

```bash
npm run export:zip
```

This uses `git archive`, so the export does not include `.git/`, `.DS_Store`, local database files, or temporary ZIPs.

## Local run

Requires Node.js 22. There are no packages to install. Without a `.env` file the data is stored in `data/db.json`.

```bash
npm start
```

Default local URL:

```text
http://localhost:4174
```

## Deployment checks

Before pushing a production change:

```bash
npm run check:static
npm run check:security
npm run check:flow
npm run check:privacy
```

`check:flow` starts its own local server and goes through sign-up, cook approval, orders, delivery, payments and refunds with test accounts. `check:privacy` checks that national IDs, sign-in links and codes never leave the backend. All four checks passed on 28 December 2026.

After GitHub Pages finishes deploying:

```bash
npm run check:prod
```

The production check verifies the GitHub Pages routes, the routed marketplace pages, and the live API health endpoint.

After deploying the backend, verify full live activation:

```bash
npm run check:live
```

`check:live` passes when the live API reports IBAN/manual payment or an external gateway, in-app notifications or a push provider, OpenStreetMap tracking, and Supabase. Stripe, iyzico, PayTR, Firebase, and OneSignal keys are optional for the first IBAN-based launch.

## System accounts

Production admin, cook, and driver accounts must be created through the app or seeded from private backend environment variables. Do not publish operational emails or passwords in README files, browser JavaScript, screenshots, or GitHub Pages artifacts.

Optional local/Railway seed variables are documented in [`.env.example`](.env.example). Use strong private values and rotate any credential that was previously shared publicly.

### Create / log in as admin locally

Use the seed environment variables, which keep the credentials private. Set these in `.env` (local) or in the host (Railway), then start the backend. The owner account is ensured before the first login automatically:

```text
SEED_OWNER_EMAIL=
SEED_OWNER_PASSWORD=
SEED_OWNER_NAME=
```

### Configure admin login on Railway / Supabase

1. In Railway, set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) so the backend uses Supabase.
2. Set `SEED_OWNER_EMAIL`, `SEED_OWNER_PASSWORD`, and `SEED_OWNER_NAME` in Railway. On the first login the backend ensures the seeded owner exists in `app_users` before checking the password.
3. Confirm setup safely via `GET /api/health` — the `authSetup` block reports `database`, `ownerSeedConfigured`, `cookSeedConfigured`, `driverSeedConfigured`, and `googleConfigured` without exposing any emails, passwords, or secret keys.

### Google sign-in (OAuth)

The "Continue with Google" button on Sign In and Sign Up uses the backend OAuth routes. To enable it:

1. In Google Cloud Console, create an OAuth 2.0 Client ID (type: Web application).
2. Add an Authorized redirect URI that matches your backend callback exactly, e.g. `https://YOUR-RAILWAY-BACKEND.up.railway.app/api/auth/oauth/google/callback` (or `http://localhost:4173/api/auth/oauth/google/callback` locally; the port must match `PORT`).
3. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` on the backend host (never in frontend files).
4. Make sure the frontend origin is in `ALLOWED_ORIGINS` so the redirect back succeeds.
5. Check `GET /api/health` for `authSetup.googleRedirectUri`, `authSetup.googleRedirectUriConfigured`, and `authSetup.allowedOrigins`; these diagnostics do not expose `GOOGLE_CLIENT_SECRET`.

Behavior: when configured, clicking the button starts the Google OAuth flow and returns to the app signed in (same session/token as email login). When not configured, the button stays visible and shows "Google sign-in is not configured." — it never fails silently. `GET /api/health` exposes the safe boolean `authSetup.googleConfigured` (and `auth.google`). The Google client secret is only ever used server-side.

### Frontend API base

- On GitHub Pages, [`public/config.js`](public/config.js) currently leaves the API base empty so the frontend uses its built-in static fallback.
- When the frontend is served by the backend itself, the API base is empty (same-origin requests).
- For a separate static/Vite dev server, set the backend URL with either `window.HOMETASTE_API_BASE` (e.g. in `config.js`) or `localStorage.setItem("hometaste_api_base", "http://localhost:4174")`. If the backend is unreachable the login screen now shows a clear "Backend not reachable" message.

## Production database with Supabase

1. Create a Supabase project.
2. Open the SQL Editor in Supabase.
3. Run [`supabase/schema.sql`](supabase/schema.sql).
4. Copy [`.env.example`](.env.example) to `.env` for local testing.
5. Set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY`.
6. Restart the backend.

Your Supabase project URL looks like this:

```text
https://YOUR-PROJECT.supabase.co
```

When those environment variables exist, the backend uses Supabase instead of `data/db.json`.

## Production backend

When a production backend is available, point [`public/config.js`](public/config.js) to it, for example:

```text
https://your-service-name.up.railway.app
```

Set these backend environment variables in the production host:

- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY`
- `ALLOWED_ORIGINS`
- `PUBLIC_BASE_URL`
- `API_BASE_URL`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_REDIRECT_URI`
- `STRIPE_SECRET_KEY`
- `IYZICO_API_KEY`
- `IYZICO_SECRET_KEY`
- `IYZICO_BASE_URL`
- `PAYTR_MERCHANT_ID`
- `PAYTR_MERCHANT_KEY`
- `PAYTR_MERCHANT_SALT`
- `FIREBASE_PROJECT_ID`
- `FIREBASE_CLIENT_EMAIL`
- `FIREBASE_PRIVATE_KEY`
- `ONESIGNAL_APP_ID`
- `ONESIGNAL_REST_API_KEY`
- `MAP_PROVIDER`
- `MAPBOX_PUBLIC_TOKEN`
- `GOOGLE_MAPS_BROWSER_KEY`

Recommended `ALLOWED_ORIGINS`:

```text
https://faresfadly1.github.io,http://localhost:4174,http://localhost:4173,http://127.0.0.1:4174,http://127.0.0.1:4173
```

## Alternative Render deploy

This repo also includes [`render.yaml`](render.yaml) for a Render web service.

Create a Render web service from this GitHub repo and set:

- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY`
- `ALLOWED_ORIGINS`

After Render gives you a backend URL such as:

```text
https://your-service-name.onrender.com
```

set that URL in [`public/config.js`](public/config.js):

```js
window.HOMETASTE_API_BASE = "https://your-service-name.onrender.com";
```

Then push again so the GitHub Pages frontend talks to the live backend.

## Production flow

Once Supabase and the hosted backend are connected:

- customers can create accounts. Email verification, password reset links and phone verification work only in local development (`HOMETASTE_DEV_AUTH_LINKS=true`) until an email and SMS service is connected
- Google login uses the provider OAuth callback when Google client ID and secret are configured
- customers place orders
- customers can schedule orders for later times such as tomorrow at 8 PM or Friday at 6 PM
- cooks accept and finish food
- drivers receive available orders, accept deliveries, update driver location, navigate, mark delivered, and see daily earnings
- admin sees the whole system in one shared dataset
- customers can subscribe to weekly meal plans from a dedicated dashboard, then pause, resume, skip a week, or cancel
- customers can follow cooks, like dishes, comment, and share food photos
- HomeTaste records 15% commission and the cook payout after delivery
- IBAN/manual payment is ready for launch, while optional real payment gateway hooks exist for Stripe, iyzico, and PayTR if provider secrets are configured later
- in-app order notifications are ready for launch, while optional push notification device registration exists for Firebase FCM and OneSignal
- live tracking stores route provider, ETA, driver/customer coordinates, and location history for Google Maps, Mapbox, or OpenStreetMap clients
- customers can report refund issues for food not delivered, spoiled food, wrong orders, or missing items
- mobile app planning starts in [docs/mobile-flutter-plan.md](docs/mobile-flutter-plan.md)

## Known limitations

- The public site has no backend: accounts, orders and tracking are not shared between visitors
- Payment providers, push notifications and Google sign-in need private keys and have not been checked with live accounts
- The free keep-warm workflow is switched off because the repository was inactive. It is not needed while no backend is online
- No email or SMS service is connected, so a hosted backend answers that email verification, password reset and phone verification are not configured
- National ID numbers are no longer collected. A database from an older version can still contain them and must be cleaned before the backend goes online again
- No license has been chosen for this repository yet

## Important

Never expose the Supabase secret key in browser JavaScript or public docs. It belongs only on the backend host.
