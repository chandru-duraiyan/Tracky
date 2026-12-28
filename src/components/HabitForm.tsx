import { useState, type FormEvent } from 'react';
import { type DateKey } from '../../shared/dates.ts';
import type { Category, Habit, TrackingType } from '../../shared/types.ts';
import { LIMITS, validateHabitInput, type FieldErrors, type HabitInput } from '../../shared/validation.ts';
import { ApiError } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import { DatePicker } from './DatePicker.tsx';
import { IconBan, IconCircleCheck } from './Icons.tsx';
import { Button, Field, Modal, Segmented } from './ui.tsx';

interface Draft {
  name: string;
  category: Category;
  description: string;
  trackingType: TrackingType;
  target: string;
  unit: string;
  weight: number;
  threshold: string;
  startDate: DateKey;
}

const SUGGESTIONS: (Partial<Draft> & { name: string })[] = [
  { name: 'Walk 10,000 steps', trackingType: 'numeric', target: '10000', unit: 'steps', weight: 2 },
  { name: 'Read for 30 minutes', trackingType: 'numeric', target: '30', unit: 'minutes', weight: 2 },
  { name: 'Learn something new', weight: 3 },
  { name: 'Exercise for 20 minutes', trackingType: 'numeric', target: '20', unit: 'minutes', weight: 2 },
  { name: 'Practice English speaking', weight: 2 },
  { name: 'Quit tea', category: 'dont', weight: 2 },
  { name: 'Avoid junk food', category: 'dont', weight: 2 },
  { name: 'No social media scrolling', category: 'dont', weight: 1 },
];

function toDraft(habit: Habit | undefined, today: DateKey): Draft {
  if (!habit) {
    return { name: '', category: 'do', description: '', trackingType: 'boolean', target: '', unit: '', weight: 2, threshold: '100', startDate: today };
  }
  const start = habit.periods.reduce((m, p) => (p.start < m ? p.start : m), habit.periods[0]?.start ?? today);
  return {
    name: habit.name,
    category: habit.category,
    description: habit.description,
    trackingType: habit.trackingType,
    target: habit.target != null ? String(habit.target) : '',
    unit: habit.unit,
    weight: habit.weight,
    threshold: String(habit.threshold),
    startDate: start,
  };
}

export function HabitForm({ habit, onClose, onSaved }: { habit?: Habit; onClose: () => void; onSaved?: (h: Habit) => void }) {
  const store = useStore();
  const { today } = store;
  const [draft, setDraft] = useState<Draft>(() => toDraft(habit, today));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const hasEntries = !!habit && store.data.entries.some((e) => e.habitId === habit.id);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => {
      const next = { ...d, [key]: value };
      if (key === 'category' && value === 'dont') next.trackingType = 'boolean';
      return next;
    });
    setErrors((e) => ({ ...e, [key]: '' }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const payload = {
      ...draft,
      target: draft.trackingType === 'numeric' ? draft.target : null,
      threshold: draft.trackingType === 'numeric' ? draft.threshold : 100,
    };
    const check = validateHabitInput(payload, today);
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const input: HabitInput = check.value;
      const saved = habit ? await store.updateHabit(habit.id, input) : await store.createHabit(input);
      store.notify(habit ? 'Habit updated' : `“${saved.name}” added`);
      onSaved?.(saved);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      setFormError((err as Error).message);
      setSaving(false);
    }
  };

  const numeric = draft.trackingType === 'numeric';

  return (
    <Modal
      title={habit ? 'Edit habit' : 'New habit'}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="habit-form" disabled={saving}>
            {saving ? 'Saving…' : habit ? 'Save changes' : 'Create habit'}
          </Button>
        </>
      }
    >
      <form id="habit-form" className="form" onSubmit={submit} noValidate>
        {!habit && (
          <div className="suggestions">
            <span className="field-label">Quick start</span>
            <div className="chips">
              {SUGGESTIONS.map((s) => (
                <button
                  type="button"
                  key={s.name}
                  className="chip"
                  onClick={() => {
                    setDraft((d) => ({ ...toDraft(undefined, today), startDate: d.startDate, ...s }));
                    setErrors({});
                  }}
                >
                  {s.category === 'dont' ? <IconBan size={13} /> : <IconCircleCheck size={13} />}
                  {s.name}
                </button>
              ))}
            </div>
          </div>
        )}

        <Field label="Name" error={errors.name} htmlFor="hf-name">
          <input id="hf-name" value={draft.name} maxLength={LIMITS.nameMax} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Read for 30 minutes" />
        </Field>

        <div className="form-row">
          <Field label="Category" error={errors.category}>
            <Segmented
              label="Category"
              value={draft.category}
              onChange={(v) => set('category', v)}
              options={[
                { value: 'do', label: <><IconCircleCheck size={14} /> Do</> },
                { value: 'dont', label: <><IconBan size={14} /> Don’t</> },
              ]}
            />
          </Field>
          <Field
            label="Tracking"
            error={errors.trackingType}
            hint={draft.category === 'dont' ? 'Don’t habits: avoided or slipped' : hasEntries ? 'Locked: habit has tracked days' : undefined}
          >
            <Segmented
              label="Tracking type"
              value={draft.trackingType}
              onChange={(v) => {
                if (draft.category === 'dont' || hasEntries) return;
                set('trackingType', v);
              }}
              options={[
                { value: 'boolean', label: 'Yes / No' },
                { value: 'numeric', label: 'Number' },
              ]}
            />
          </Field>
        </div>

        {numeric && (
          <div className="form-row three">
            <Field label="Daily target" error={errors.target} htmlFor="hf-target">
              <input id="hf-target" type="number" min={0} step="any" inputMode="decimal" value={draft.target} onChange={(e) => set('target', e.target.value)} placeholder="10000" />
            </Field>
            <Field label="Unit" error={errors.unit} htmlFor="hf-unit">
              <input id="hf-unit" value={draft.unit} maxLength={LIMITS.unitMax} onChange={(e) => set('unit', e.target.value)} placeholder="steps" />
            </Field>
            <Field label="Counts as done at" error={errors.threshold} htmlFor="hf-threshold" hint="% of target for streaks">
              <div className="input-suffix">
                <input id="hf-threshold" type="number" min={1} max={100} step={1} value={draft.threshold} onChange={(e) => set('threshold', e.target.value)} />
                <span>%</span>
              </div>
            </Field>
          </div>
        )}

        <div className="form-row">
          <Field label={`Importance (weight ${draft.weight})`} error={errors.weight} hint="Higher weight = bigger share of the daily score" htmlFor="hf-weight">
            <div className="weight-input">
              <input id="hf-weight" type="range" min={LIMITS.weightMin} max={LIMITS.weightMax} step={1} value={draft.weight} onChange={(e) => set('weight', Number(e.target.value))} />
              <span className="weight-value">{draft.weight}</span>
            </div>
          </Field>
          <Field label="Start date" error={errors.startDate} hint="Counts towards scores from this day" htmlFor="hf-start">
            <DatePicker
              id="hf-start"
              ariaLabel="Start date"
              value={draft.startDate}
              max={today}
              today={today}
              weekStart={store.data.settings.weekStart}
              onChange={(d) => d && set('startDate', d)}
            />
          </Field>
        </div>

        <Field label="Description (optional)" error={errors.description} htmlFor="hf-desc">
          <textarea id="hf-desc" rows={2} maxLength={LIMITS.descriptionMax} value={draft.description} onChange={(e) => set('description', e.target.value)} placeholder="Why this habit matters to you" />
        </Field>

        {formError && <div className="form-error" role="alert">{formError}</div>}
      </form>
    </Modal>
  );
}
