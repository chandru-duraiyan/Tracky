import { useMemo, useState } from 'react';
import { addDays, eachDay } from '../../shared/dates.ts';
import { habitStats } from '../../shared/streaks.ts';
import type { Habit } from '../../shared/types.ts';
import { HabitForm } from '../components/HabitForm.tsx';
import {
  IconBan,
  IconChevronDown,
  IconChevronUp,
  IconCircleCheck,
  IconEdit,
  IconFlame,
  IconList,
  IconPause,
  IconPlay,
  IconPlus,
  IconTrash,
} from '../components/Icons.tsx';
import { Badge, Button, Card, ConfirmDialog, EmptyState, Segmented } from '../components/ui.tsx';
import { fmtPct, fmtShortYear, habitTargetText, plural } from '../lib/format.ts';
import { navigate } from '../lib/router.ts';
import { useStore } from '../lib/store.tsx';
import { habitCell } from './HabitDetail.tsx';

type Filter = 'active' | 'inactive' | 'all';

export function Habits() {
  const store = useStore();
  const { data, today, index } = store;
  const [filter, setFilter] = useState<Filter>('active');
  const [editing, setEditing] = useState<Habit | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Habit | null>(null);
  const [busy, setBusy] = useState(false);

  const lastWeek = useMemo(() => eachDay(addDays(today, -6), today), [today]);
  const stats = useMemo(() => new Map(data.habits.map((h) => [h.id, habitStats(h, index, today, data.settings)])), [data.habits, index, today, data.settings]);
  const shown = data.habits.filter((h) => (filter === 'all' ? true : filter === 'active' ? h.active : !h.active));
  const counts = { active: data.habits.filter((h) => h.active).length, inactive: data.habits.filter((h) => !h.active).length };

  const toggleActive = async (h: Habit) => {
    try {
      await store.setHabitActive(h.id, !h.active);
      store.notify(h.active ? `“${h.name}” paused. History kept.` : `“${h.name}” is active again`);
    } catch (err) {
      store.notify((err as Error).message, 'error');
    }
  };

  const move = async (h: Habit, dir: -1 | 1) => {
    const ids = data.habits.map((x) => x.id);
    const i = ids.indexOf(h.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try {
      await store.reorderHabits(ids);
    } catch (err) {
      store.notify((err as Error).message, 'error');
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await store.deleteHabit(deleting.id);
      store.notify(`“${deleting.name}” deleted`);
      setDeleting(null);
    } catch (err) {
      store.notify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const groups: { key: Habit['category']; title: string; items: Habit[] }[] = [
    { key: 'do', title: 'Do habits', items: shown.filter((h) => h.category === 'do') },
    { key: 'dont', title: 'Don’t habits', items: shown.filter((h) => h.category === 'dont') },
  ];

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Manage</p>
          <h1>My Habits</h1>
        </div>
        <Button variant="primary" icon={<IconPlus />} onClick={() => setEditing('new')}>New habit</Button>
      </header>

      {data.habits.length === 0 ? (
        <Card>
          <EmptyState icon={<IconList size={26} />} title="No habits yet" action={<Button variant="primary" icon={<IconPlus />} onClick={() => setEditing('new')}>Create a habit</Button>}>
            Create Do habits to build and Don’t habits to break. Each gets its own streak and calendar.
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="toolbar">
            <Segmented
              label="Filter habits"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'active', label: `Active (${counts.active})` },
                { value: 'inactive', label: `Paused (${counts.inactive})` },
                { value: 'all', label: 'All' },
              ]}
            />
          </div>
          {shown.length === 0 && (
            <Card>
              <EmptyState title={filter === 'inactive' ? 'No paused habits' : 'No active habits'}>
                {filter === 'inactive' ? 'Paused habits keep their history and stop counting towards your score.' : 'Resume a paused habit or create a new one.'}
              </EmptyState>
            </Card>
          )}
          {groups.map(
            (g) =>
              g.items.length > 0 && (
                <Card key={g.key} title={<>{g.key === 'dont' ? <IconBan size={16} /> : <IconCircleCheck size={16} />} {g.title}</>}>
                  <div className="habit-list">
                    {g.items.map((h) => {
                      const s = stats.get(h.id)!;
                      const start = h.periods.reduce((m, p) => (p.start < m ? p.start : m), h.periods[0]?.start ?? today);
                      return (
                        <div key={h.id} className={`habit-item ${h.active ? '' : 'inactive'}`}>
                          <div className="order-buttons">
                            <button type="button" onClick={() => move(h, -1)} aria-label={`Move ${h.name} up`}><IconChevronUp size={14} /></button>
                            <button type="button" onClick={() => move(h, 1)} aria-label={`Move ${h.name} down`}><IconChevronDown size={14} /></button>
                          </div>
                          <button type="button" className="habit-item-main" onClick={() => navigate(`/habits/${h.id}`)}>
                            <div className="habit-name">
                              {h.name}
                              {!h.active && <Badge>Paused</Badge>}
                            </div>
                            {h.description && <div className="muted small clamp hide-sm">{h.description}</div>}
                            <div className="habit-meta">
                              <span>{habitTargetText(h)}</span>
                              <span>Weight {h.weight}</span>
                              <span className="hide-sm">Since {fmtShortYear(start)}</span>
                            </div>
                          </button>
                          <div className="week-dots" role="img" aria-label="Last 7 days">
                            {lastWeek.map((d) => {
                              const c = habitCell(h, d, today, store);
                              return <span key={d} className={`week-dot cell-${c.tone} ${d === today ? 'is-today' : ''}`} title={c.label} />;
                            })}
                          </div>
                          <div className="habit-item-stats">
                            <div title="Current streak"><IconFlame size={14} className="flame" /> {plural(s.current, 'day')}</div>
                            <div className="muted small">{fmtPct(s.completionRate)} success</div>
                          </div>
                          <div className="habit-item-actions">
                            <Button size="sm" variant="ghost" icon={<IconEdit />} onClick={() => setEditing(h)} aria-label={`Edit ${h.name}`} title="Edit" />
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={h.active ? <IconPause /> : <IconPlay />}
                              onClick={() => toggleActive(h)}
                              aria-label={h.active ? `Pause ${h.name}` : `Resume ${h.name}`}
                              title={h.active ? 'Pause (keeps history)' : 'Resume'}
                            />
                            <Button size="sm" variant="ghost" icon={<IconTrash />} onClick={() => setDeleting(h)} aria-label={`Delete ${h.name}`} title="Delete" />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              ),
          )}
        </>
      )}

      {editing && <HabitForm habit={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {deleting && (
        <ConfirmDialog
          title={`Delete “${deleting.name}”?`}
          danger
          busy={busy}
          confirmLabel="Delete habit"
          onCancel={() => setDeleting(null)}
          onConfirm={confirmDelete}
          message={
            <>
              This permanently removes the habit and its {plural(data.entries.filter((e) => e.habitId === deleting.id).length, 'tracked day')}. Past scores will be
              recalculated without it. To stop tracking but keep history, pause it instead.
            </>
          }
        >
          {deleting.active && (
            <Button
              variant="secondary"
              icon={<IconPause />}
              onClick={() => {
                void toggleActive(deleting);
                setDeleting(null);
              }}
            >
              Pause instead
            </Button>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
