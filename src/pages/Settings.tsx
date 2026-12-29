import { useRef, useState, type ChangeEvent } from 'react';
import type { Habit, Settings as SettingsT } from '../../shared/types.ts';
import { validateHabitInput, validateSettings } from '../../shared/validation.ts';
import { DatePicker } from '../components/DatePicker.tsx';
import { IconDownload, IconLogout, IconMonitor, IconMoon, IconSun, IconTrash, IconUpload } from '../components/Icons.tsx';
import { Button, Card, ConfirmDialog, Field, Segmented } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { localMode, signOut, useSession } from '../lib/auth.ts';
import { fmtNumber, plural } from '../lib/format.ts';
import { href } from '../lib/router.ts';
import { useStore } from '../lib/store.tsx';

export function Settings() {
  const store = useStore();
  const { data, today } = store;
  const { settings } = data;
  const [threshold, setThreshold] = useState(String(settings.streakThreshold));
  const [journey, setJourney] = useState(settings.journeyStart ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetText, setResetText] = useState('');
  const [importing, setImporting] = useState<unknown | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const session = useSession();

  const doExport = async (run: () => Promise<void>) => {
    setExporting(true);
    try {
      await run();
    } catch (err) {
      store.notify((err as Error).message, 'error');
    } finally {
      setExporting(false);
    }
  };

  const save = async (patch: Partial<SettingsT>, message = 'Settings saved') => {
    const check = validateSettings(patch, settings, today);
    if (!check.ok) {
      setErrors((e) => ({ ...e, ...check.errors }));
      return;
    }
    try {
      await store.updateSettings(patch);
      setErrors({});
      store.notify(message);
    } catch (err) {
      store.notify((err as Error).message, 'error');
    }
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setImporting(JSON.parse(await file.text()));
    } catch {
      store.notify('That file is not valid JSON.', 'error');
    }
  };

  const doImport = async () => {
    setBusy(true);
    try {
      await store.importData(importing);
      store.notify('Data imported');
      setImporting(null);
    } catch (err) {
      store.notify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const doReset = async () => {
    setBusy(true);
    try {
      await store.resetData();
      store.notify('All tracking data was reset');
      setConfirmReset(false);
      setResetText('');
      setThreshold('75');
      setJourney('');
    } catch (err) {
      store.notify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const activeHabits = data.habits.filter((h) => h.active);
  const importSummary = importing as { habits?: unknown[]; entries?: unknown[] } | null;

  return (
    <div className="page narrow">
      <header className="page-header">
        <div>
          <p className="eyebrow">Preferences</p>
          <h1>Settings</h1>
        </div>
      </header>

      <Card title="Appearance">
        <Field label="Theme">
          <Segmented
            label="Theme"
            value={settings.theme}
            onChange={(theme) => save({ theme }, 'Theme updated')}
            options={[
              { value: 'light', label: <><IconSun size={14} /> Light</> },
              { value: 'dark', label: <><IconMoon size={14} /> Dark</> },
              { value: 'system', label: <><IconMonitor size={14} /> System</> },
            ]}
          />
        </Field>
      </Card>

      <Card title="Scoring & streaks">
        <div className="form-row">
          <Field label="Overall streak threshold" error={errors.streakThreshold} hint="A day keeps the overall streak alive when its score reaches this." htmlFor="st-threshold">
            <div className="input-with-button">
              <input id="st-threshold" type="number" min={1} max={100} value={threshold} onChange={(e) => setThreshold(e.target.value)} />
              <Button onClick={() => save({ streakThreshold: Number(threshold) })} disabled={Number(threshold) === settings.streakThreshold}>Save</Button>
            </div>
          </Field>
          <Field label="Week starts on">
            <Segmented
              label="Week starts on"
              value={settings.weekStart}
              onChange={(weekStart) => save({ weekStart })}
              options={[
                { value: 1, label: 'Monday' },
                { value: 0, label: 'Sunday' },
              ]}
            />
          </Field>
        </div>
        <Field label="Journey start date" error={errors.journeyStart} hint="Days before this are ignored in scores, streaks and analytics. Leave empty to use each habit’s own start." htmlFor="st-journey">
          <div className="input-with-button">
            <DatePicker
              id="st-journey"
              ariaLabel="Journey start date"
              placeholder="No start date"
              clearable
              value={journey}
              max={today}
              today={today}
              weekStart={settings.weekStart}
              onChange={setJourney}
            />
            <Button onClick={() => save({ journeyStart: journey || null })} disabled={(journey || null) === settings.journeyStart}>Save</Button>
            {settings.journeyStart && (
              <Button variant="ghost" onClick={() => { setJourney(''); void save({ journeyStart: null }); }}>Clear</Button>
            )}
          </div>
        </Field>
      </Card>

      <Card title="Habit weights & thresholds" action={<a className="link small" href={href('/habits')}>Manage habits →</a>}>
        {activeHabits.length === 0 ? (
          <p className="muted">No active habits.</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Habit</th>
                  <th className="num">Weight (1–10)</th>
                  <th className="num">Counts as done at</th>
                </tr>
              </thead>
              <tbody>
                {activeHabits.map((h) => <WeightRow key={h.id} habit={h} />)}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">Daily score = Σ(completion × weight) ÷ Σ(weights). Thresholds apply to numeric habits.</p>
      </Card>

      {!localMode && (
        <Card title="Account">
          <div className="settings-actions">
            <div>
              <div className="setting-title">Signed in as</div>
              <p className="muted small">{session?.user.email || 'your account'} · your data is private to this account.</p>
            </div>
            <Button icon={<IconLogout />} onClick={() => void signOut()}>Sign out</Button>
          </div>
        </Card>
      )}

      <Card title="Your data">
        <div className="settings-actions">
          <div>
            <div className="setting-title">Export</div>
            <p className="muted small">Download every habit, entry and setting.</p>
          </div>
          <div className="button-row">
            <Button icon={<IconDownload />} disabled={exporting} onClick={() => doExport(api.exportJson)}>JSON</Button>
            <Button icon={<IconDownload />} disabled={exporting} onClick={() => doExport(api.exportCsv)}>CSV</Button>
          </div>
        </div>
        <div className="settings-actions">
          <div>
            <div className="setting-title">Import</div>
            <p className="muted small">Restore from a Tracky JSON export. Replaces current data.</p>
          </div>
          <div className="button-row">
            <Button icon={<IconUpload />} onClick={() => fileRef.current?.click()}>Import JSON</Button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onFile} />
          </div>
        </div>
        <div className="settings-actions danger-zone">
          <div>
            <div className="setting-title">Reset tracking data</div>
            <p className="muted small">Deletes all habits, entries and settings. This can’t be undone, so export first.</p>
          </div>
          <Button variant="danger" icon={<IconTrash />} onClick={() => setConfirmReset(true)}>Reset…</Button>
        </div>
      </Card>

      <p className="muted small center">Tracky · Small Steps. Daily Progress. Better You. · {plural(data.habits.length, 'habit')}, {plural(data.entries.length, 'entry', 'entries')} stored</p>

      {confirmReset && (
        <ConfirmDialog
          title="Reset all tracking data?"
          danger
          busy={busy}
          confirmDisabled={resetText !== 'RESET'}
          confirmLabel="Reset everything"
          onCancel={() => { setConfirmReset(false); setResetText(''); }}
          onConfirm={doReset}
          message={<>This permanently deletes {plural(data.habits.length, 'habit')} and {plural(data.entries.length, 'tracked entry', 'tracked entries')}. Type <strong>RESET</strong> to confirm.</>}
        >
          <input className="confirm-input" value={resetText} onChange={(e) => setResetText(e.target.value)} placeholder="RESET" aria-label="Type RESET to confirm" />
        </ConfirmDialog>
      )}
      {importing != null && (
        <ConfirmDialog
          title="Import this file?"
          busy={busy}
          confirmLabel="Replace my data"
          onCancel={() => setImporting(null)}
          onConfirm={doImport}
          message={
            <>
              The file has {plural(Array.isArray(importSummary?.habits) ? importSummary!.habits!.length : 0, 'habit')} and{' '}
              {plural(Array.isArray(importSummary?.entries) ? importSummary!.entries!.length : 0, 'entry', 'entries')}. Your current habits and entries will be replaced.
            </>
          }
        />
      )}
    </div>
  );
}

function WeightRow({ habit }: { habit: Habit }) {
  const store = useStore();
  const [weight, setWeight] = useState(habit.weight);
  const [threshold, setThreshold] = useState(String(habit.threshold));

  const save = async (patch: { weight?: number; threshold?: number }) => {
    const start = habit.periods.reduce((m, p) => (p.start < m ? p.start : m), habit.periods[0]?.start ?? store.today);
    const check = validateHabitInput({ ...habit, startDate: start, ...patch }, store.today);
    if (!check.ok) {
      store.notify(Object.values(check.errors)[0], 'error');
      setWeight(habit.weight);
      setThreshold(String(habit.threshold));
      return;
    }
    try {
      await store.updateHabit(habit.id, check.value);
      store.notify(`“${habit.name}” updated`);
    } catch (err) {
      store.notify((err as Error).message, 'error');
    }
  };

  return (
    <tr>
      <td>
        <div>{habit.name}</div>
        {habit.trackingType === 'numeric' && <div className="muted small">Target {fmtNumber(habit.target ?? 0)} {habit.unit}</div>}
      </td>
      <td className="num">
        <select value={weight} onChange={(e) => { const w = Number(e.target.value); setWeight(w); void save({ weight: w }); }} aria-label={`Weight for ${habit.name}`}>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </td>
      <td className="num">
        {habit.trackingType === 'numeric' ? (
          <div className="input-suffix small-input">
            <input
              type="number"
              min={1}
              max={100}
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              onBlur={() => Number(threshold) !== habit.threshold && save({ threshold: Number(threshold) })}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              aria-label={`Completion threshold for ${habit.name}`}
            />
            <span>%</span>
          </div>
        ) : (
          <span className="muted">100%</span>
        )}
      </td>
    </tr>
  );
}
