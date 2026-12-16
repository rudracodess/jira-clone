# ServiceDesk IT

An IT service desk and ticket management web application built with **React**, **TypeScript**, **Tailwind CSS**, **Hono** (on **Cloudflare Pages Functions**), **Supabase** (Auth & PostgreSQL with RLS), and **Google Gemini** for AI-assisted ticket triage.

## Features

- **Role-Based Access Control (RBAC)** — Enforced across both the Hono API and PostgreSQL Row Level Security (RLS) for:
  - **Administrators**: User provisioning, profile/role management, account activation/deactivation, password resets (with admin re-authentication), manager-to-staff team assignments, operational dashboards, and spreadsheet (`.xlsx`) reporting exports.
  - **Managers**: Scoped views of assigned Technicians and IT Support staff with per-person workload totals.
  - **Technicians & IT Support**: Hardware and software ticket queues, ticket claiming, status updates, and database-owned activity history.
  - **Employees**: Complaint submission, progress tracking, comments, and reopening of resolved tickets.
- **Authentication** — Supabase Auth with username sign-in, JWT validation, session refresh, active-account checks, and self-service password changes.
- **AI Ticket Triage** — Automated ticket triage powered by the Gemini API (`GEMINI_API_KEY`).

## Tech Stack

- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, Lucide Icons, SheetJS (`xlsx`)
- **Backend**: Hono running on Cloudflare Pages Functions (`functions/api/[[route]].ts`)
- **Database & Auth**: Supabase (PostgreSQL + RLS + Auth)
- **Deployment**: Cloudflare Pages & Wrangler

## Project Structure

```text
├── functions/
│   └── api/[[route]].ts     # Hono API backend (Cloudflare Pages Functions)
├── scripts/
│   ├── bootstrap-admin.mjs  # Initial admin account bootstrap script
│   └── verify-servicedesk.mjs # Integration verification script
├── src/
│   ├── components/          # Layout and reusable UI components
│   ├── config/              # Navigation configuration
│   ├── context/             # Auth context provider
│   ├── lib/                 # API client, Supabase client, and helpers
│   ├── pages/               # Role-specific pages (Admin, Manager, Tickets, Auth)
│   └── types/               # Shared TypeScript definitions
├── supabase/
│   └── migrations/          # SQL schema, RLS policies, and feature migrations
├── databaseStructure.md     # Database schema documentation
├── deployment.md            # Git hygiene & Cloudflare Pages deployment guide
└── developmentProgress.md   # Implementation & verification status
```

## Getting Started

### Prerequisites

- Node.js (v18+) and npm
- A [Supabase](https://supabase.com/) project
- [Cloudflare Wrangler](https://developers.cloudflare.com/workers/wrangler/) (installed via devDependencies)

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` (for the Vite frontend) and `.dev.vars` (for local Cloudflare Pages Functions):

```bash
cp .env.example .env
cp .env.example .dev.vars
```

Fill in the required values:

- **Frontend (`.env`)**:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY` *(public anon key only — never expose the service role key in frontend variables)*
- **Backend (`.dev.vars`)**:
  - `SUPABASE_URL`
  - `SUPABASE_ANON_KEY`
  - `SUPABASE_SERVICE_ROLE_KEY`
  - `GEMINI_API_KEY`

### 3. Apply Database Migrations

Apply the SQL migrations in `supabase/migrations/` to your Supabase project. See [deployment.md](./deployment.md) for safe migration verification steps before pushing to a remote database.

### 4. Run Locally

Run both the Vite frontend (`http://localhost:5173`) and Cloudflare Pages Functions backend (`http://localhost:8788`) together:

```bash
npm run dev:full
```

Or run them in separate terminals:

```bash
# Terminal 1 — Backend (port 8788)
npm run dev:backend

# Terminal 2 — Frontend (port 5173, proxies /api/* to 8788)
npm run dev
```

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start the Vite development server |
| `npm run dev:backend` | Run Cloudflare Pages Functions locally on port `8788` |
| `npm run dev:full` | Run frontend and backend concurrently with `/api` proxying |
| `npm run build` | Typecheck frontend (`tsc`) and build production bundle (`vite build`) |
| `npm run preview` | Preview the production `dist/` build locally with Wrangler |
| `npm run deploy` | Build and deploy to Cloudflare Pages |

To typecheck the backend functions:

```bash
npx tsc -p functions/tsconfig.json --noEmit
```

## Deployment

This project deploys to **Cloudflare Pages** with build command `npm run build` and output directory `dist`.

For full environment variable setup, secret handling, and database rollout instructions, see [deployment.md](./deployment.md).

## Additional Documentation

- [databaseStructure.md](./databaseStructure.md) — Detailed database schema and table relationships
- [deployment.md](./deployment.md) — Git hygiene, environment variables, and Cloudflare Pages deployment checklist
- [developmentProgress.md](./developmentProgress.md) — Current implementation and verification status
