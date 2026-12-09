import { useEffect, useMemo, useRef, useState, type CSSProperties, type ComponentType } from 'react';
import { DataProvider, useStore } from './lib/store';
import { LogSessionProvider } from './components/LogSession';
import { DialogProvider } from './components/Dialog';
import { AutoBackup } from './components/AutoBackup';
import { AutoLock, LockGate, useAppLock } from './components/AppLock';
import { UpdateBanner } from './components/UpdateBanner';
import { UndoToast } from './components/UndoToast';
import { NavCtx, type Nav, type NavParams, type NavVia, type PageId } from './lib/nav';
import Dashboard from './pages/Dashboard';
import Caseload from './pages/Caseload';
import Availability from './pages/Availability';
import IepMeetings from './pages/IepMeetings';
import CaseloadEvals from './pages/CaseloadEvals';
import InitialEvals from './pages/InitialEvals';
import Dismissals from './pages/Dismissals';
import ProgressReports from './pages/ProgressReports';
import CaregiverLog from './pages/CaregiverLog';
import StaffInfo from './pages/StaffInfo';
import StaffLog from './pages/StaffLog';
import Goals from './pages/Goals';
import SessionTracker from './pages/SessionTracker';
import SessionLogs from './pages/SessionLogs';
import Billing from './pages/Billing';
import AgeCalc from './pages/AgeCalc';
import Settings from './pages/Settings';
import Customize from './pages/Customize';
import { ReportProvider, useReports } from './components/Feedback';
import { bucket, pageTimeBucket, setTelemetryPage, startUsageSignals, track, trackEnvironment, trackStartup } from './lib/telemetry';

interface NavItem {
  id: PageId;
  label: string;
  icon: string;
  component: ComponentType;
}

const SECTIONS: { title: string; items: NavItem[] }[] = [
  {
    title: '',
    items: [{ id: 'dashboard', label: 'Dashboard', icon: '🌟', component: Dashboard }],
  },
  {
    title: 'Students',
    items: [
      { id: 'caseload', label: 'Caseload', icon: '👧🏽', component: Caseload },
      { id: 'goals', label: 'Goals', icon: '🎯', component: Goals },
      { id: 'availability', label: 'Availability', icon: '🕒', component: Availability },
      { id: 'dismissals', label: 'Dismissals', icon: '👋', component: Dismissals },
    ],
  },
  {
    title: 'Paperwork',
    items: [
      { id: 'iep', label: 'IEP Meetings', icon: '🗓️', component: IepMeetings },
      { id: 'caseloadEvals', label: 'Caseload Evals', icon: '📋', component: CaseloadEvals },
      { id: 'initialEvals', label: 'Initial Evals', icon: '🆕', component: InitialEvals },
      { id: 'progressReports', label: 'Progress Reports', icon: '📈', component: ProgressReports },
    ],
  },
  {
    title: 'Sessions',
    items: [
      { id: 'sessionLogs', label: 'Sessions', icon: '📝', component: SessionLogs },
      { id: 'tracker', label: 'Session Tracker', icon: '✅', component: SessionTracker },
      { id: 'billing', label: 'Billing Log', icon: '💲', component: Billing },
    ],
  },
  {
    title: 'Contacts',
    items: [
      { id: 'caregiverLog', label: 'Caregiver Contact Log', icon: '📞', component: CaregiverLog },
      { id: 'staffInfo', label: 'Staff Contact Info', icon: '🏫', component: StaffInfo },
      { id: 'staffLog', label: 'Staff Contact Log', icon: '💬', component: StaffLog },
    ],
  },
  {
    title: 'Tools',
    items: [{ id: 'ageCalc', label: 'Age Calculator', icon: '🎂', component: AgeCalc }],
  },
  {
    title: 'App',
    items: [
      { id: 'customize', label: 'Customize', icon: '🎨', component: Customize },
      { id: 'settings', label: 'Settings', icon: '⚙️', component: Settings },
    ],
  },
];

const ALL = SECTIONS.flatMap((s) => s.items);

/** Resolve the theme setting, following the OS for 'system'. */
function useDarkTheme(theme: 'light' | 'dark' | 'system'): boolean {
  const query = '(prefers-color-scheme: dark)';
  const [osDark, setOsDark] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = (e: MediaQueryListEvent) => setOsDark(e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return theme === 'dark' || (theme === 'system' && osDark);
}

function Shell() {
  const { data, saveError } = useStore();
  const { enabled: lockEnabled } = useAppLock();
  const [state, setState] = useState<{ page: PageId; params: NavParams; via: NavVia }>({ page: 'dashboard', params: {}, via: 'start' });
  const nav = useMemo<Nav>(
    () => ({
      page: state.page,
      params: state.params,
      go: (page, params = {}, via = 'link') => {
        setState({ page, params, via });
        document.querySelector('.main')?.scrollTo(0, 0);
      },
    }),
    [state],
  );
  const dark = useDarkTheme(data.settings.theme);

  // Page views (with how the user got there) and time spent on each page.
  const visit = useRef({ page: '', start: 0 });
  useEffect(() => {
    const prev = visit.current;
    if (prev.page && prev.page !== state.page) track('page_time', prev.page, pageTimeBucket(Date.now() - prev.start));
    if (prev.page !== state.page) {
      track('page_view', state.page, state.via);
      visit.current = { page: state.page, start: Date.now() };
      setTelemetryPage(state.page);
    }
  }, [state]);

  // Once per launch: how the app is set up and the screen it runs on (no data).
  useEffect(() => {
    startUsageSignals();
    if (!lockEnabled) trackStartup();
    trackEnvironment(dark);
    const s = data.settings;
    track('state', 'theme', s.theme);
    track('state', 'auto_backup', s.backupFolder ? 'on' : 'off');
    track('state', 'lock', lockEnabled ? 'on' : 'off');
    if (lockEnabled) track('state', 'auto_lock', s.autoLockMinutes);
    track('state', 'caseload', bucket(data.students.filter((x) => !x.dismissed).length));
  }, []);
  const p = data.settings.palette;
  const vars = {
    '--purple': p.purple,
    '--pink': p.pink,
    '--green': p.green,
    '--yellow': p.yellow,
    '--red': p.red,
    // The dark theme supplies its own background.
    ...(dark ? {} : { '--offwhite': p.offWhite }),
    '--blue': p.blue,
    '--orange': p.orange,
  } as CSSProperties;
  const Current = ALL.find((i) => i.id === state.page)!.component;

  return (
    <NavCtx.Provider value={nav}>
      <div className="app" style={vars} data-theme={dark ? 'dark' : 'light'}>
        <AutoBackup />
        <AutoLock />
        <UndoToast />
        <DialogProvider>
        <ReportProvider>
        <LogSessionProvider>
        <nav className="sidebar">
          <div className="brand">
            <img src="./icon.png" alt="" className="brand-icon" />
            SLP Planner
          </div>
          {SECTIONS.map((s) => (
            <div key={s.title} className="nav-section">
              {s.title && <div className="nav-title">{s.title}</div>}
              {s.items.map((i) => (
                <button
                  key={i.id}
                  type="button"
                  className={`nav-item${i.id === state.page ? ' active' : ''}`}
                  onClick={() => nav.go(i.id, {}, 'sidebar')}
                >
                  <span className="nav-icon">{i.icon}</span>
                  {i.label}
                </button>
              ))}
            </div>
          ))}
          <SidebarFooter />
        </nav>
        <main className="main">
          <UpdateBanner />
          {saveError && <div className="banner error">{saveError}</div>}
          <Current key={state.page + JSON.stringify(state.params)} />
        </main>
        </LogSessionProvider>
        </ReportProvider>
        </DialogProvider>
      </div>
    </NavCtx.Provider>
  );
}

/** Bug report / feedback, and the lock button when the app lock is on, at the bottom of the sidebar. */
function SidebarFooter() {
  const { enabled, lockNow } = useAppLock();
  const reports = useReports();
  return (
    <div className="nav-footer">
      <button type="button" className="footer-btn" title="Report a bug" onClick={() => reports.open('bug')}>
        🐞 <span>Bug</span>
      </button>
      <button type="button" className="footer-btn" title="Send feedback" onClick={() => reports.open('feedback')}>
        💬 <span>Feedback</span>
      </button>
      {enabled && (
        <button type="button" className="footer-btn" title="Lock now" onClick={() => void lockNow()}>
          🔒 <span>Lock</span>
        </button>
      )}
    </div>
  );
}

export default function App() {
  return (
    <LockGate>
      <DataProvider>
        <Shell />
      </DataProvider>
    </LockGate>
  );
}
