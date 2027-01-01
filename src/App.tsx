import { useMemo, type ReactNode } from 'react';
import { scoreCategory } from '../shared/scoring.ts';
import { overallStreak } from '../shared/streaks.ts';
import { MiniRing } from './components/charts.tsx';
import { fmtScore, plural } from './lib/format.ts';
import { IconChart, IconFlame, IconHome, IconList, IconSettings, Logo } from './components/Icons.tsx';
import { ErrorState, Spinner, Toasts } from './components/ui.tsx';
import { href, useRoute } from './lib/router.ts';
import { useStore } from './lib/store.tsx';
import { Analytics } from './pages/Analytics.tsx';
import { Dashboard } from './pages/Dashboard.tsx';
import { HabitDetail } from './pages/HabitDetail.tsx';
import { Habits } from './pages/Habits.tsx';
import { Settings } from './pages/Settings.tsx';

const NAV: { to: string; label: string; icon: ReactNode; match: (seg: string | undefined) => boolean }[] = [
  { to: '/', label: 'Dashboard', icon: <IconHome />, match: (s) => s === undefined },
  { to: '/habits', label: 'Habits', icon: <IconList />, match: (s) => s === 'habits' },
  { to: '/analytics', label: 'Analytics', icon: <IconChart />, match: (s) => s === 'analytics' },
  { to: '/settings', label: 'Settings', icon: <IconSettings />, match: (s) => s === 'settings' },
];

export function App() {
  const { status, error, reload, data, history, today } = useStore();
  const route = useRoute();
  const [first, second] = route.segments;
  const todayScore = history.get(today)?.score ?? null;
  const streak = useMemo(() => overallStreak([...history.values()], data.settings.streakThreshold), [history, data.settings.streakThreshold]);

  let page: ReactNode;
  if (status === 'loading') page = <Spinner label="Loading your habits" />;
  else if (status === 'error') page = <ErrorState message={error ?? 'Could not load data.'} onRetry={reload} />;
  else if (first === undefined) page = <Dashboard />;
  else if (first === 'habits' && second) page = <HabitDetail id={Number(second)} />;
  else if (first === 'habits') page = <Habits />;
  else if (first === 'analytics') page = <Analytics />;
  else if (first === 'settings') page = <Settings />;
  else page = <ErrorState message="This page doesn’t exist." />;

  const todayCard =
    status === 'ready' && data.habits.length > 0 ? (
      <a className="sidebar-today" href={href('/')} title="Open today">
        <MiniRing score={todayScore} size={40} stroke={3.5}>{todayScore == null ? '–' : Math.round(todayScore)}</MiniRing>
        <div>
          <div className="sidebar-today-title">Today · {todayScore == null ? 'not started' : scoreCategory(todayScore).label}</div>
          <div className="sidebar-today-sub" aria-label={`Score ${fmtScore(todayScore)}, ${plural(streak.current, 'day')} streak`}>
            <IconFlame size={12} /> {plural(streak.current, 'day')} streak
          </div>
        </div>
      </a>
    ) : (
      <div className="sidebar-foot">Better you.</div>
    );

  return (
    <div className="app">
      {/* Phones: slim top bar; the sidebar becomes the bottom tab bar. */}
      <header className="topbar">
        <a className="topbar-brand" href={href('/')}>
          <Logo size={26} />
          <span>Tracky</span>
        </a>
        {status === 'ready' && data.habits.length > 0 && (
          <a className="topbar-today" href={href('/')} aria-label={`Today: score ${fmtScore(todayScore)}, ${plural(streak.current, 'day')} streak`}>
            <span className="topbar-streak"><IconFlame size={14} /> {streak.current}</span>
            <MiniRing score={todayScore} size={30} stroke={3}>{todayScore == null ? '–' : Math.round(todayScore)}</MiniRing>
          </a>
        )}
      </header>
      <aside className="sidebar">
        <a className="brand" href={href('/')}>
          <Logo />
          <div>
            <div className="brand-name">Tracky</div>
            <div className="brand-tag">Small steps. Daily progress.</div>
          </div>
        </a>
        <nav className="nav" aria-label="Main">
          {NAV.map((n) => (
            <a key={n.to} href={href(n.to)} className={`nav-item ${n.match(first) ? 'active' : ''}`} aria-current={n.match(first) ? 'page' : undefined}>
              {n.icon}
              <span>{n.label}</span>
            </a>
          ))}
        </nav>
        {todayCard}
      </aside>
      <main className="main">{page}</main>
      <Toasts />
    </div>
  );
}
