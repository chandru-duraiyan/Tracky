# Tracky

**Small Steps. Daily Progress. Better You.**

A personal habit tracker: build Do habits, break Don't habits, keep a streak for each, and get a daily score out of 100.

Live stack: React + Vite frontend and an Express API, both on **Vercel**, with data in **Supabase Postgres** and sign-in through **Supabase Auth**. Every account sees only its own data, enforced by Row Level Security in the database.

## Local development

Locally, Tracky runs on a **SQLite file** (`data/tracky.db`, via Node's built-in `node:sqlite`) with **no sign-in**. It needs no Supabase project, no Vercel and no `.env`. Supabase and Vercel are used only by the live app.

Needs Node 22.18+.

```bash
npm install
npm run dev            # API on 127.0.0.1:3417 + web on http://localhost:5173
```

The local API listens on `127.0.0.1` only, because local mode has no sign-in. Optional environment variables: `TRACKY_DB_FILE` (default `data/tracky.db`), `TRACKY_PORT` (default `3417`), `TRACKY_HOST` (default `127.0.0.1`).

How the two modes are chosen:

| | Local | Live |
| --- | --- | --- |
| Server | `server/index.ts` (`npm run dev`, `npm start`) | `server/vercel.ts` (Vercel function) |
| Database | SQLite file (`server/sqlite.ts`) | Supabase Postgres (`server/db.ts`) |
| Sign-in | None | Supabase Auth |
| Frontend | dev server and any build not on Vercel | builds on Vercel (`VERCEL=1`), or `TRACKY_MODE=live` |

`server/repo.ts` is shared by both: write its SQL as Postgres, keeping to what SQLite also understands. `server/sqlite.ts` rewrites the few Postgres-only bits (`$1`, `::casts`, `now()`).

| Script | What it does |
| --- | --- |
| `npm run dev` | Local API (watch mode) + Vite dev server |
| `npm test` | Domain, API, auth, RLS and import tests on an in-process Postgres (PGlite), plus the local SQLite API. Needs no Supabase. |
| `npm run typecheck` | TypeScript check |
| `npm run serve` | Local production build served by one process on http://127.0.0.1:3417 |
| `npm run vercel-build` | Builds the Vercel output (`.vercel/output`): static site + `/api` function. Run it with `TRACKY_MODE=live` outside Vercel. |
| `npm run db:migrate` | Live only: applies `supabase/migrations/*.sql` that haven't run yet (needs `.env`) |
| `npm run db:import-sqlite -- --email you@example.com` | Live only: one-off copy of the local `data/tracky.db` into your Supabase account |
| `npm run db:backup` | Live only: full JSON backup of all tables into `backups/` |

### Environment variables (live only)

Only the live app and the `db:*` scripts need these; set them in Vercel, and in a local `.env` only to run the `db:*` scripts.

| Name | Where | Secret? |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Frontend + API | No (public project URL) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Frontend + API | No (publishable/anon key, safe in the browser; RLS protects the data) |
| `DATABASE_URL` | API only | **Yes**: the Postgres connection string with the DB password. Never commit it. |

No service-role key is used anywhere. The API checks each request's Supabase access token, then runs its queries as that user (`role authenticated`, `request.jwt.claims`), so the RLS policies apply to every statement.

## Supabase setup

1. Create a project at [supabase.com](https://supabase.com) (Free plan). Pick a region near you and keep the database password somewhere safe.
2. **Connect** (top bar) → **Transaction pooler**: copy the URI (port `6543`) into `DATABASE_URL` and put your password in it.
3. **Project Settings → API Keys**: copy the **publishable** key into `VITE_SUPABASE_PUBLISHABLE_KEY`. **Data API**: copy the project URL into `VITE_SUPABASE_URL`.
4. Run `npm run db:migrate`. As an alternative, paste `supabase/migrations/20261228120000_init.sql` into **SQL Editor** and run it.
5. **Authentication → URL Configuration**: set **Site URL** to your Vercel URL (e.g. `https://tracky-xyz.vercel.app`) and add `http://localhost:5173` under **Redirect URLs**. Confirmation and password-reset emails link back there.
6. Optional: after creating your own account, turn off **Authentication → Sign In / Providers → Allow new users to sign up** to keep the app to yourself.

### Schema

`supabase/migrations/20261228120000_init.sql` contains:

- `habits`, `habit_periods` (active spans, so pausing keeps history), `entries` (one per habit per day) and `user_settings` (JSON values per key)
- `user_id` on every row, defaulting to `auth.uid()`, with `on delete cascade` from `auth.users`
- Composite foreign keys `(habit_id, user_id)` → `habits(id, user_id)`, so an entry can never point at another user's habit
- `unique (habit_id, date)`: no duplicate daily records. A partial unique index allows only one open period per habit.
- Check constraints mirroring the app's validation: weight 1–10, threshold 1–100, value ≥ 0, numeric habits need a target, Don't habits are yes/no, end ≥ start
- Plain `date` columns for days (the user's own calendar day, never shifted by timezones); `timestamptz` for audit times
- RLS on every table: `user_id = auth.uid()` for the `authenticated` role; `anon` has no access

New schema changes go in a new, later-dated file in `supabase/migrations/`, followed by `npm run db:migrate`.

### Moving existing local data

The old SQLite version stored data in `data/tracky.db`. Sign up in the deployed app first, then run:

```bash
npm run db:import-sqlite -- --email you@example.com
```

The import runs in one transaction as your user, remaps ids, and verifies the row counts. It refuses to overwrite an account that already has data unless you pass `--replace`.

## Deploy to Vercel

1. In Vercel: **Add New → Project → Import** the GitHub repo. `vercel.json` sets the build. Leave Framework Preset as **Other**.
2. **Environment Variables** (Production and Preview): `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `DATABASE_URL`.
3. Deploy. Every push to `main` then deploys to production automatically; other branches get preview URLs.
4. Check `https://<your-app>.vercel.app/api/health`. It should return `{"ok":true,"database":"ok"}`.
5. Put the production URL into Supabase's **Site URL** (step 5 above).

How it's packaged: `npm run vercel-build` type-checks, runs `vite build`, then `scripts/build-vercel.mjs` bundles the Express API (`server/vercel.ts`) with esbuild into a single Node function. The output follows Vercel's [Build Output API](https://vercel.com/docs/build-output-api/v3): static files are served first, `/api/*` goes to the function, and any other path serves `index.html`, so refreshing on any page works. The function keeps no state between requests beyond a reused DB connection and a cached copy of Supabase's public signing keys.

> The repo's lockfile was generated against a private npm mirror. `vercel.json`'s install command makes Vercel fetch the same packages, with the same integrity hashes, from the public npm registry.

## Backup and recovery

- **Per-user export**: Settings → Your data → Export JSON. **Import JSON** restores it into the signed-in account; it replaces that account's data and runs in one transaction.
- **Full backup**: `npm run db:backup` writes every table (all accounts) to `backups/tracky-<time>.json`. The file holds private data, so store it safely. `backups/` is git-ignored.
- **Database dump**: with the Postgres client tools, `pg_dump "$DATABASE_URL" --schema=public --data-only > tracky.sql` (the session pooler or direct connection works best for dumps). Restore with `psql "$DATABASE_URL" -f tracky.sql` into a migrated, empty database.
- **Supabase Free plan notes**: there are no downloadable automatic backups, so run one of the above regularly. Projects pause after about a week without activity; resume them from the dashboard, and the data is kept.
- **Disaster recovery**: create a new Supabase project, run `npm run db:migrate`, restore the dump (or have each user import their JSON export), update the three env vars in Vercel, and redeploy.

## Structure

```
shared/      Pure business logic, used by both server and client
  dates.ts       timezone-safe YYYY-MM-DD date math
  scoring.ts     completion %, statuses, weighted daily score
  streaks.ts     per-habit and overall streaks
  analytics.ts   weekly/monthly reports, trends, rankings
  validation.ts  input rules for habits, entries, settings
server/      Express API
  app.ts         routes, validation, per-user transactions
  db.ts          Postgres access; runs each request as the signed-in user (RLS)
  repo.ts        SQL queries
  auth.ts        Supabase access-token verification (JWKS / Auth API)
  index.ts       local server · vercel.ts  Vercel function entry
supabase/migrations/   SQL schema, constraints, RLS policies
src/         React UI (Vite)
  lib/           API client, Supabase Auth client, store, router, formatting
  components/    score ring, charts, heatmap, calendars, forms
  pages/         Login, Dashboard, My Habits, Habit detail, Analytics, Settings
tests/       Scoring, streaks, analytics, API, auth, RLS and import tests
scripts/     migrate, SQLite import, backup, Vercel packaging
```

The UI never computes scores itself. Everything goes through `shared/`, so the dashboard, calendars and analytics always agree.

## Rules

**Completion per habit and day**
- Boolean Do: done = 100%, missed = 0%
- Numeric Do: actual ÷ target, capped at 100%
- Don't: avoided = 100%, slipped = 0%

**Status**: *completed* once the habit reaches its threshold (100% by default; numeric habits can lower it, e.g. 80%), *partial* above 0 but below the threshold, *missed* at 0.

**Daily score** = Σ(completion × weight) ÷ Σ(weights), using only the habits that were active on that day.
- Past days: an untracked habit counts as missed (0%).
- Today: an untracked habit is *pending* and left out, so an unfinished day is never scored as zero. The score is live and updates on every change.
- Future days are never scored.
- Ratings: 90+ Excellent · 75+ Great · 50+ Average · 25+ Needs Improvement · below 25 Poor.

**Habit streaks**: +1 for each completed day; a missed, partial (below threshold) or untracked past day resets the streak. Today only breaks it if you explicitly mark it missed. Days when the habit was paused neither add nor reset.

**Overall streak**: consecutive days scoring at least the threshold (75 by default, configurable).

**History**: any past day can be edited from the dashboard date picker or a habit's calendar, and every score and streak recalculates. Pausing a habit keeps its history; it stops counting from the day it was paused (or from tomorrow, if today was already tracked). Deleting a habit removes it and its entries.
