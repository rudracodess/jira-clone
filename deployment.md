# Git Hygiene & Cloudflare Pages Deployment Guide

## 1. Git Exclusion & Secret Protection

Before initializing or pushing to GitHub, verify that sensitive or system-dependent files are ignored by `.gitignore`:

- `.wrangler/` — Local Cloudflare Wrangler state, Miniflare cache, and system-dependent runtime artifacts (excluded from Git).
- `.env`, `.env.*` (except `!.env.example`) — Frontend and script environment variables.
- `.dev.vars`, `.dev.vars.*` — Local Cloudflare Pages Functions environment variables and secrets.
- `node_modules/`, `dist/` — Installed dependencies and build output.

Verify ignored status before committing:
```bash
git status --short
git ls-files .env .dev.vars .wrangler
```
The second command must return empty output.

---

## 2. Environment Variables (Legacy Supabase Keys)

- **Frontend (`.env` locally, Cloudflare Pages Build Environment Variables in production):**
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY` (legacy anon public key — **never** put `SUPABASE_SERVICE_ROLE_KEY` here)
- **Backend (`functions/api/[[route]].ts` via `.dev.vars` locally, Cloudflare Pages Runtime Environment Variables / Secrets in production):**
  - `SUPABASE_URL`
  - `SUPABASE_ANON_KEY` (used with user JWT for RLS-enforced queries)
  - `SUPABASE_SERVICE_ROLE_KEY` (stored as an encrypted Secret in Cloudflare Pages; reserved for Auth Admin operations only)

Before deploying database changes, link a deployment checkout to the explicitly selected Supabase project and run `supabase migration list --remote=<project-ref>`. Compare the remote history with the live schema; do not assume a migration was applied from local files or table presence alone. If history is absent or inconsistent, reconcile only versions whose full effects are verified, using `supabase migration repair <version> --status applied --remote=<project-ref>`. This updates migration history, not schema. If the CLI cannot safely repair an absent history table, stop and use Supabase's supported recovery path rather than editing its internal tables manually.

Run `supabase db push --dry-run --remote=<project-ref>` and inspect every pending version before applying. Do not push if older migrations are unexpectedly pending or if objects from a partially applied ticket migration exist. After staging verification and backup, apply the reviewed migration set with `supabase db push --remote=<project-ref>`. Keep migration execution separate from Cloudflare Pages deployment.

---

## 3. Local Build & Run Verification

1. Build frontend & typecheck backend:
   ```bash
   npm run build
   npx tsc -p functions/tsconfig.json --noEmit
   ```
2. Start Cloudflare Pages Functions locally (port `8788`):
   ```bash
   npm run dev:backend
   ```
3. Start Vite dev server (port `5173`, proxying `/api/*` → `http://localhost:8788`):
   ```bash
   npm run dev
   ```

---

## 4. Deploying to Cloudflare Pages

1. Connect your GitHub repository to **Cloudflare Pages** (or deploy via CLI):
   ```bash
   npm run deploy
   ```
2. Configure **Build command:** `npm run build` and **Build output directory:** `dist`.
3. In **Cloudflare Dashboard → Pages → Settings → Environment variables**, set:
   - Production & Preview variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`
   - Encrypted Secret: `SUPABASE_SERVICE_ROLE_KEY`

---

## 5. Deployment Evidence Checklist (Screenshots)

Capture and store the following screenshots for internship review:
1. Git repository view showing `.wrangler/`, `.env`, and `.dev.vars` are excluded.
2. Cloudflare Pages deployment success screen and environment variables list (with secret values masked).
3. `GET https://<your-pages-domain>/api/health` returning `200 OK` with `envConfigured` flags `true`.
4. Live Login screen (`username` + `password` with show/hide toggle) and authenticated Admin User Management portal.
