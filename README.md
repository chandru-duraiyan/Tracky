# Tracky

**Small Steps. Daily Progress. Better You.**

A personal habit tracker: build Do habits, break Don't habits, keep a streak for each, and get a daily score out of 100.

## Run it

Needs Node 22.13+ (it uses the built-in `node:sqlite`; developed on Node 25).

```bash
npm install
npm run dev        # API on :3417 + web on http://localhost:5173
```

Other scripts:

| Script | What it does |
| --- | --- |
| `npm run demo` | Seeds `data/demo.db` with 6 sample habits and ~3 months of history, then runs the app against it. Never touches your real data. |
| `npm run serve` | Production build, served by one process on http://localhost:3417 |
| `npm test` | Domain and API tests (`node:test`) |
| `npm run typecheck` | TypeScript check |

Your data lives in `data/tracky.db` (SQLite). Override with `TRACKY_DB=/path/to.db`, and the port with `TRACKY_PORT`.

## Structure

```
shared/      Pure business logic, used by both server and client
  dates.ts       timezone-safe YYYY-MM-DD date math
  scoring.ts     completion %, statuses, weighted daily score
  streaks.ts     per-habit and overall streaks
  analytics.ts   weekly/monthly reports, trends, rankings
  validation.ts  input rules for habits, entries, settings
server/      Express API + SQLite (migrations, repository, routes)
src/         React UI (Vite)
  lib/           API client, store, router, formatting
  components/    score ring, charts, heatmap, calendars, forms
  pages/         Dashboard, My Habits, Habit detail, Analytics, Settings
tests/       Scoring, streak, analytics and API tests
scripts/     Demo data seeder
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
