import { existsSync } from 'node:fs';
import { join } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { isValidKey, isValidTimeZone, todayKey, type DateKey } from '../shared/dates.ts';
import { isActiveOn } from '../shared/scoring.ts';
import { validateEntryValue, validateHabitInput, validateSettings, type FieldErrors } from '../shared/validation.ts';
import type { VerifyToken } from './auth.ts';
import type { Db, Tx } from './db.ts';
import * as repo from './repo.ts';

class HttpError extends Error {
  status: number;
  fields?: FieldErrors;
  constructor(status: number, message: string, fields?: FieldErrors) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

/**
 * "Today" in the user's timezone. The browser sends its IANA zone with each
 * request so dates are never judged by the server's clock (UTC on Vercel).
 */
function today(req: Request): DateKey {
  const tz = req.get('x-timezone');
  return todayKey(isValidTimeZone(tz) ? tz : undefined);
}

function habitId(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid habit id.');
  return id;
}

export interface AppOptions {
  db: Db;
  /** Checks an access token and returns the user id (or null). */
  verifyToken: VerifyToken;
  /** Serve the built frontend from this folder when it exists (local production mode). */
  staticDir?: string;
}

export function createApp({ db, verifyToken, staticDir }: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));

  const api = express.Router();

  // No user data here: just confirms the function runs and the database answers.
  api.get('/health', async (_req, res) => {
    try {
      await db.ping();
      res.json({ ok: true, database: 'ok' });
    } catch {
      res.status(503).json({ ok: false, database: 'unreachable' });
    }
  });

  // Everything else requires a signed-in user.
  api.use(async (req, res, next) => {
    const header = req.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const userId = token ? await verifyToken(token) : null;
    if (!userId) {
      res.status(401).json({ error: 'Please sign in again.' });
      return;
    }
    res.locals.userId = userId;
    next();
  });

  /** Run in one transaction as the signed-in user (RLS enforced). */
  const asUser = <T>(res: Response, fn: (tx: Tx) => Promise<T>) => db.asUser(res.locals.userId as string, fn);

  /** Everything the client needs in one request. */
  api.get('/state', async (_req, res) => {
    res.json(await asUser(res, (tx) => repo.getAll(tx)));
  });

  // ---------------------------------------------------------------- habits

  api.post('/habits', async (req, res) => {
    const result = validateHabitInput(req.body, today(req));
    if (!result.ok) throw new HttpError(422, 'Please fix the highlighted fields.', result.errors);
    res.status(201).json(await asUser(res, (tx) => repo.createHabit(tx, result.value)));
  });

  api.put('/habits/:id', async (req, res) => {
    const id = habitId(req);
    const result = validateHabitInput(req.body, today(req));
    if (!result.ok) throw new HttpError(422, 'Please fix the highlighted fields.', result.errors);
    const input = result.value;
    const habit = await asUser(res, async (tx) => {
      const current = await repo.getHabit(tx, id);
      if (!current) throw new HttpError(404, 'Habit not found.');
      if (input.trackingType !== current.trackingType && (await repo.countEntries(tx, id)) > 0) {
        throw new HttpError(422, 'Tracking type can\u2019t change once a habit has entries.', {
          trackingType: 'This habit already has tracked days. Create a new habit instead.',
        });
      }
      const first = [...current.periods].sort((a, b) => (a.start < b.start ? -1 : 1))[0];
      if (first?.end && input.startDate > first.end) {
        throw new HttpError(422, 'Start date is after the habit was paused.', {
          startDate: `Pick a date on or before ${first.end}.`,
        });
      }
      return repo.updateHabit(tx, id, input);
    });
    res.json(habit);
  });

  api.post('/habits/:id/deactivate', async (req, res) => {
    const id = habitId(req);
    res.json(
      await asUser(res, async (tx) => {
        if (!(await repo.getHabit(tx, id))) throw new HttpError(404, 'Habit not found.');
        return repo.deactivateHabit(tx, id, today(req));
      }),
    );
  });

  api.post('/habits/:id/activate', async (req, res) => {
    const id = habitId(req);
    res.json(
      await asUser(res, async (tx) => {
        if (!(await repo.getHabit(tx, id))) throw new HttpError(404, 'Habit not found.');
        return repo.activateHabit(tx, id, today(req));
      }),
    );
  });

  api.delete('/habits/:id', async (req, res) => {
    const id = habitId(req);
    const deleted = await asUser(res, (tx) => repo.deleteHabit(tx, id));
    if (!deleted) throw new HttpError(404, 'Habit not found.');
    res.status(204).end();
  });

  api.put('/habit-order', async (req, res) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.every((x) => Number.isInteger(x))) throw new HttpError(400, 'ids must be a list of habit ids.');
    res.json(
      await asUser(res, async (tx) => {
        await repo.reorderHabits(tx, ids);
        return repo.listHabits(tx);
      }),
    );
  });

  // --------------------------------------------------------------- entries

  async function entryTarget(tx: Tx, req: Request) {
    const id = Number(req.body?.habitId ?? req.query.habitId);
    const date = String(req.body?.date ?? req.query.date ?? '');
    if (!Number.isInteger(id)) throw new HttpError(400, 'habitId is required.');
    if (!isValidKey(date)) throw new HttpError(400, 'date must be YYYY-MM-DD.', { date: 'Invalid date.' });
    const habit = await repo.getHabit(tx, id);
    if (!habit) throw new HttpError(404, 'Habit not found.');
    if (date > today(req)) throw new HttpError(422, 'Future days can\u2019t be tracked yet.', { date: 'Future date.' });
    if (!isActiveOn(habit, date)) throw new HttpError(422, `"${habit.name}" wasn\u2019t active on ${date}.`, { date: 'Habit inactive on this date.' });
    return { habit, date };
  }

  /** Create or update the single entry for a habit on a day. */
  api.put('/entries', async (req, res) => {
    res.json(
      await asUser(res, async (tx) => {
        const { habit, date } = await entryTarget(tx, req);
        const value = validateEntryValue(habit.trackingType, req.body?.value);
        if (!value.ok) throw new HttpError(422, value.errors.value, value.errors);
        return repo.upsertEntry(tx, habit.id, date, value.value);
      }),
    );
  });

  /** Clear an entry (back to untracked). */
  api.delete('/entries', async (req, res) => {
    await asUser(res, async (tx) => {
      const { habit, date } = await entryTarget(tx, req);
      await repo.deleteEntry(tx, habit.id, date);
    });
    res.status(204).end();
  });

  // -------------------------------------------------------------- settings

  api.get('/settings', async (_req, res) => {
    res.json(await asUser(res, (tx) => repo.getSettings(tx)));
  });

  api.put('/settings', async (req, res) => {
    res.json(
      await asUser(res, async (tx) => {
        const result = validateSettings(req.body, await repo.getSettings(tx), today(req));
        if (!result.ok) throw new HttpError(422, 'Please fix the highlighted fields.', result.errors);
        return repo.saveSettings(tx, result.value);
      }),
    );
  });

  // ------------------------------------------------------- export / import

  api.get('/export', async (req, res) => {
    const all = await asUser(res, (tx) => repo.getAll(tx));
    res.setHeader('Content-Disposition', `attachment; filename="tracky-export-${today(req)}.json"`);
    res.json({ app: 'tracky', version: 1, exportedAt: new Date().toISOString(), ...all });
  });

  api.get('/export.csv', async (req, res) => {
    const { habits, entries } = await asUser(res, (tx) => repo.getAll(tx));
    const byId = new Map(habits.map((h) => [h.id, h]));
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = ['date,habit,category,tracking_type,value,target,unit'];
    for (const e of entries) {
      const h = byId.get(e.habitId);
      if (!h) continue;
      lines.push([e.date, h.name, h.category, h.trackingType, e.value, h.target ?? '', h.unit].map(esc).join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="tracky-entries-${today(req)}.csv"`);
    res.send(lines.join('\n') + '\n');
  });

  api.post('/import', async (req, res) => {
    const check = repo.checkImport(req.body);
    if (!check.ok) throw new HttpError(422, check.error);
    try {
      res.json(
        await asUser(res, async (tx) => {
          await repo.importAll(tx, check.data);
          return repo.getAll(tx);
        }),
      );
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(422, `Import failed: ${(err as Error).message}`);
    }
  });

  api.post('/reset', async (req, res) => {
    if (req.body?.confirm !== 'RESET') throw new HttpError(400, 'Type RESET to confirm.');
    res.json(
      await asUser(res, async (tx) => {
        await repo.resetAll(tx);
        return repo.getAll(tx);
      }),
    );
  });

  api.use(() => {
    throw new HttpError(404, 'Not found.');
  });

  app.use('/api', api);

  if (staticDir && existsSync(join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir));
  }

  // Errors → JSON { error, fields? }
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, fields: err.fields });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Request body is not valid JSON.' });
      return;
    }
    // Constraint violations (check / unique / foreign key) are bad input:
    // Postgres SQLSTATE class 23, or SQLITE_CONSTRAINT (19) locally.
    const { code, errcode } = (err ?? {}) as { code?: string; errcode?: number };
    if ((typeof code === 'string' && code.startsWith('23')) || (typeof errcode === 'number' && (errcode & 0xff) === 19)) {
      res.status(422).json({ error: 'That change breaks a data rule and was not saved.' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  return app;
}
