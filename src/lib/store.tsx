/**
 * App state: loads everything from the API once, applies mutations through
 * the API, and derives scores/streaks with the shared domain module.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildHistory } from '../../shared/analytics.ts';
import { todayKey, type DateKey } from '../../shared/dates.ts';
import { buildEntryIndex, type DaySummary, type EntryIndex } from '../../shared/scoring.ts';
import { DEFAULT_SETTINGS, type AppData, type Entry, type Habit, type Settings } from '../../shared/types.ts';
import type { HabitInput } from '../../shared/validation.ts';
import { api } from './api.ts';

export interface Toast {
  id: number;
  message: string;
  kind: 'success' | 'info' | 'error';
}

/** How long a toast stays up (hover or focus pauses it). */
export const TOAST_MS = { success: 3500, info: 4000, error: 7000 } as const;
const MAX_TOASTS = 3;

interface Store {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  data: AppData;
  today: DateKey;
  index: EntryIndex;
  history: Map<DateKey, DaySummary>;
  toasts: Toast[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: Toast['kind']) => void;
  dismiss: (id: number) => void;
  createHabit: (input: HabitInput) => Promise<Habit>;
  updateHabit: (id: number, input: HabitInput) => Promise<Habit>;
  deleteHabit: (id: number) => Promise<void>;
  setHabitActive: (id: number, active: boolean) => Promise<void>;
  reorderHabits: (ids: number[]) => Promise<void>;
  setEntry: (habitId: number, date: DateKey, value: number) => Promise<void>;
  clearEntry: (habitId: number, date: DateKey) => Promise<void>;
  updateSettings: (patch: Partial<Settings>) => Promise<Settings>;
  importData: (raw: unknown) => Promise<void>;
  resetData: () => Promise<void>;
}

const StoreContext = createContext<Store | null>(null);

const EMPTY: AppData = { habits: [], entries: [], settings: DEFAULT_SETTINGS };

/** The local calendar date, refreshed when midnight passes. */
function useToday(): DateKey {
  const [today, setToday] = useState(() => todayKey());
  useEffect(() => {
    const tick = () => setToday((prev) => {
      const now = todayKey();
      return now === prev ? prev : now;
    });
    const timer = setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  return today;
}

function applyTheme(pref: Settings['theme']) {
  const dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  try {
    localStorage.setItem('tracky-theme', pref);
  } catch {
    /* storage unavailable */
  }
}

const replaceEntry = (entries: Entry[], next: Entry) => {
  const out = entries.filter((e) => !(e.habitId === next.habitId && e.date === next.date));
  out.push(next);
  return out;
};

export function StoreProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Store['status']>('loading');
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AppData>(EMPTY);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const today = useToday();
  const toastId = useRef(0);

  // Timing lives in <Toasts> so it can pause on hover and animate out.
  const notify = useCallback((message: string, kind: Toast['kind'] = 'success') => {
    const id = ++toastId.current;
    setToasts((t) => [...t.filter((x) => x.message !== message), { id, message, kind }].slice(-MAX_TOASTS));
  }, []);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const reload = useCallback(async () => {
    try {
      const next = await api.state();
      setData(next);
      setStatus('ready');
      setError(null);
    } catch (err) {
      setError((err as Error).message);
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Theme follows settings, and the OS when set to "system".
  useEffect(() => {
    applyTheme(data.settings.theme);
    if (data.settings.theme !== 'system') return;
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [data.settings.theme]);

  const index = useMemo(() => buildEntryIndex(data.entries), [data.entries]);
  const history = useMemo(() => buildHistory(data.habits, index, today, data.settings), [data.habits, index, today, data.settings]);

  const upsertHabit = (habit: Habit) =>
    setData((d) => ({
      ...d,
      habits: d.habits.some((h) => h.id === habit.id) ? d.habits.map((h) => (h.id === habit.id ? habit : h)) : [...d.habits, habit],
    }));

  const store: Store = {
    status,
    error,
    data,
    today,
    index,
    history,
    toasts,
    reload,
    notify,
    dismiss,

    async createHabit(input) {
      const habit = await api.createHabit(input);
      upsertHabit(habit);
      return habit;
    },
    async updateHabit(id, input) {
      const habit = await api.updateHabit(id, input);
      upsertHabit(habit);
      return habit;
    },
    async deleteHabit(id) {
      await api.deleteHabit(id);
      setData((d) => ({ ...d, habits: d.habits.filter((h) => h.id !== id), entries: d.entries.filter((e) => e.habitId !== id) }));
    },
    async setHabitActive(id, active) {
      upsertHabit(active ? await api.activate(id) : await api.deactivate(id));
    },
    async reorderHabits(ids) {
      const habits = await api.reorder(ids);
      setData((d) => ({ ...d, habits }));
    },

    // Entries update optimistically so the score meter reacts instantly.
    // On failure the server's state is reloaded, so nothing unsaved lingers.
    async setEntry(habitId, date, value) {
      setData((d) => ({ ...d, entries: replaceEntry(d.entries, { habitId, date, value, updatedAt: new Date().toISOString() }) }));
      try {
        const saved = await api.putEntry(habitId, date, value);
        setData((d) => ({ ...d, entries: replaceEntry(d.entries, saved) }));
      } catch (err) {
        notify((err as Error).message, 'error');
        void reload();
      }
    },
    async clearEntry(habitId, date) {
      setData((d) => ({ ...d, entries: d.entries.filter((e) => !(e.habitId === habitId && e.date === date)) }));
      try {
        await api.deleteEntry(habitId, date);
      } catch (err) {
        notify((err as Error).message, 'error');
        void reload();
      }
    },

    async updateSettings(patch) {
      const settings = await api.putSettings(patch);
      setData((d) => ({ ...d, settings }));
      return settings;
    },
    async importData(raw) {
      setData(await api.importData(raw));
    },
    async resetData() {
      setData(await api.reset());
    },
  };

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore must be used inside <StoreProvider>');
  return store;
}
