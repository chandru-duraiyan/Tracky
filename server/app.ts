import { existsSync } from 'node:fs';
import { join } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { isValidKey, isValidTimeZone, todayKey, type DateKey } from '../shared/dates.ts';
import { isActiveOn } from '../shared/scoring.ts';
import { validateEntryValue, validateHabitInput, validateSettings, type FieldErrors } from '../shared/validation.ts';
import type { Db } from './db.ts';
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
 * request so dates are never judged by the server's clock alone.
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
  /** Serve the built frontend from this folder when it exists. */
  staticDir?: string;
}

export function createApp(db: Db, options: AppOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));

  const api = express.Router();

  api.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  /** Everything the client needs in one request. */
  api.get('/state', (_req, res) => {
    res.json(repo.getAll(db));
  });

  // ---------------------------------------------------------------- habits

  api.post('/habits', (req, res) => {
    const result = validateHabitInput(req.body, today(req));
    if (!result.ok) throw new HttpError(422, 'Please fix the highlighted fields.', result.errors);
    res.status(201).json(repo.createHabit(db, result.value));
  });

  api.put('/habits/:id', (req, res) => {
    const id = habitId(req);
    const habit = repo.getHabit(db, id);
    if (!habit) throw new HttpError(404, 'Habit not found.');
    const result = validateHabitInput(req.body, today(req));
    if (!result.ok) throw new HttpError(422, 'Please fix the highlighted fields.', result.errors);
    const input = result.value;
    if (input.trackingType !== habit.trackingType && repo.countEntries(db, id) > 0) {
      throw new HttpError(422, 'Tracking type can\u2019t change once a habit has entries.', {
        trackingType: 'This habit already has tracked days. Create a new habit instead.',
      });
    }
    const first = [...habit.periods].sort((a, b) => (a.start < b.start ? -1 : 1))[0];
    if (first?.end && input.startDate > first.end) {
      throw new HttpError(422, 'Start date is after the habit was paused.', {
        startDate: `Pick a date on or before ${first.end}.`,
      });
    }
    res.json(repo.updateHabit(db, id, input));
  });

  api.post('/habits/:id/deactivate', (req, res) => {
    const id = habitId(req);
    if (!repo.getHabit(db, id)) throw new HttpError(404, 'Habit not found.');
    res.json(repo.deactivateHabit(db, id, today(req)));
  });

  api.post('/habits/:id/activate', (req, res) => {
    const id = habitId(req);
    if (!repo.getHabit(db, id)) throw new HttpError(404, 'Habit not found.');
    res.json(repo.activateHabit(db, id, today(req)));
  });

  api.delete('/habits/:id', (req, res) => {
    if (!repo.deleteHabit(db, habitId(req))) throw new HttpError(404, 'Habit not found.');
    res.status(204).end();
  });

  api.put('/habit-order', (req, res) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.every((x) => Number.isInteger(x))) throw new HttpError(400, 'ids must be a list of habit ids.');
    repo.reorderHabits(db, ids);
    res.json(repo.listHabits(db));
  });

  // --------------------------------------------------------------- entries

  function checkEntryTarget(req: Request) {
    const id = Number(req.body?.habitId ?? req.query.habitId);
    const date = String(req.body?.date ?? req.query.date ?? '');
    if (!Number.isInteger(id)) throw new HttpError(400, 'habitId is required.');
    if (!isValidKey(date)) throw new HttpError(400, 'date must be YYYY-MM-DD.', { date: 'Invalid date.' });
    const habit = repo.getHabit(db, id);
    if (!habit) throw new HttpError(404, 'Habit not found.');
    if (date > today(req)) throw new HttpError(422, 'Future days can\u2019t be tracked yet.', { date: 'Future date.' });
    if (!isActiveOn(habit, date)) throw new HttpError(422, `"${habit.name}" wasn\u2019t active on ${date}.`, { date: 'Habit inactive on this date.' });
    return { habit, date };
  }

  /** Create or update the single entry for a habit on a day. */
  api.put('/entries', (req, res) => {
    const { habit, date } = checkEntryTarget(req);
    const value = validateEntryValue(habit.trackingType, req.body?.value);
    if (!value.ok) throw new HttpError(422, value.errors.value, value.errors);
    res.json(repo.upsertEntry(db, habit.id, date, value.value));
  });

  /** Clear an entry (back to untracked). */
  api.delete('/entries', (req, res) => {
    const { habit, date } = checkEntryTarget(req);
    repo.deleteEntry(db, habit.id, date);
    res.status(204).end();
  });

  // -------------------------------------------------------------- settings

  api.get('/settings', (_req, res) => {
    res.json(repo.getSettings(db));
  });

  api.put('/settings', (req, res) => {
    const result = validateSettings(req.body, repo.getSettings(db), today(req));
    if (!result.ok) throw new HttpError(422, 'Please fix the highlighted fields.', result.errors);
    res.json(repo.saveSettings(db, result.value));
  });

  // ------------------------------------------------------- export / import

  api.get('/export', (_req, res) => {
    const data = { app: 'tracky', version: 1, exportedAt: new Date().toISOString(), ...repo.getAll(db) };
    res.setHeader('Content-Disposition', `attachment; filename="tracky-export-${todayKey()}.json"`);
    res.json(data);
  });

  api.get('/export.csv', (_req, res) => {
    const { habits, entries } = repo.getAll(db);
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
    res.setHeader('Content-Disposition', `attachment; filename="tracky-entries-${todayKey()}.csv"`);
    res.send(lines.join('\n') + '\n');
  });

  api.post('/import', (req, res) => {
    const check = repo.checkImport(req.body);
    if (!check.ok) throw new HttpError(422, check.error);
    try {
      repo.importAll(db, check.data);
    } catch (err) {
      throw new HttpError(422, `Import failed: ${(err as Error).message}`);
    }
    res.json(repo.getAll(db));
  });

  api.post('/reset', (req, res) => {
    if (req.body?.confirm !== 'RESET') throw new HttpError(400, 'Type RESET to confirm.');
    repo.resetAll(db);
    res.json(repo.getAll(db));
  });

  api.use((_req, _res) => {
    throw new HttpError(404, 'Not found.');
  });

  app.use('/api', api);

  if (options.staticDir && existsSync(join(options.staticDir, 'index.html'))) {
    app.use(express.static(options.staticDir));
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
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  return app;
}
