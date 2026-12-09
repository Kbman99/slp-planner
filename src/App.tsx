import { useEffect, useMemo, useState, type CSSProperties, type ComponentType } from 'react';
import { DataProvider, useStore } from './lib/store';
import { LogSessionProvider } from './components/LogSession';
import { DialogProvider } from './components/Dialog';
import { AutoBackup } from './components/AutoBackup';
import { AutoLock, LockGate, useAppLock } from './components/AppLock';
import { UpdateBanner } from './components/UpdateBanner';
import { UndoToast } from './components/UndoToast';
import { EaseToast } from './components/EaseToast';
import { effectivePalette } from './lib/defaults';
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
import { ReportProvider } from './components/Feedback';
import { PageTabs, Sidebar } from './components/Sidebar';
import { bucket, pageTimeBucket, setTelemetryPage, startUsageSignals, track, trackEnvironment, trackStartup } from './lib/telemetry';

/** Every page's component; the sidebar layout lives in lib/navModel.ts. */
const PAGES: Record<PageId, ComponentType> = {
  dashboard: Dashboard,
  caseload: Caseload,
  goals: Goals,
  availability: Availability,
  dismissals: Dismissals,
  iep: IepMeetings,
  caseloadEvals: CaseloadEvals,
  initialEvals: InitialEvals,
  progressReports: ProgressReports,
  sessionLogs: SessionLogs,
  tracker: SessionTracker,
  billing: Billing,
  caregiverLog: CaregiverLog,
  staffInfo: StaffInfo,
  staffLog: StaffLog,
  ageCalc: AgeCalc,
  customize: Customize,
  settings: Settings,
};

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

// ----- Page views (with how the user got there) and time spent on each page -----
let firstViewTracked = false;
const visit = { page: '', start: 0 };
function enterPage(page: PageId, via: NavVia) {
  if (page === visit.page) return;
  if (visit.page) track('page_time', visit.page, pageTimeBucket(Date.now() - visit.start));
  track('page_view', page, via);
  visit.page = page;
  visit.start = Date.now();
  setTelemetryPage(page);
}

function Shell() {
  const { data, saveError } = useStore();
  const { enabled: lockEnabled } = useAppLock();
  const [state, setState] = useState<{ page: PageId; params: NavParams }>({ page: 'dashboard', params: {} });
  // Recorded when navigating (not in an effect) so the page view comes before anything the new page records.
  if (!firstViewTracked) {
    firstViewTracked = true;
    enterPage('dashboard', 'start');
  }
  const nav = useMemo<Nav>(
    () => ({
      page: state.page,
      params: state.params,
      go: (page, params = {}, via = 'link') => {
        enterPage(page, via);
        setState({ page, params });
        document.querySelector('.main')?.scrollTo(0, 0);
      },
    }),
    [state],
  );
  const dark = useDarkTheme(data.settings.theme);
  // The loading screen in index.html uses this to start in the right theme next time.
  useEffect(() => {
    localStorage.setItem('slp-dark', dark ? '1' : '0');
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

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
  const p = effectivePalette(data.settings.palette);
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
  const Current = PAGES[state.page];

  return (
    <NavCtx.Provider value={nav}>
      <div className="app" style={vars} data-theme={dark ? 'dark' : 'light'}>
        <AutoBackup />
        <AutoLock />
        <UndoToast />
        <EaseToast />
        <DialogProvider>
        <ReportProvider>
        <LogSessionProvider>
        <Sidebar brand={<Brand />} />
        <main className="main">
          <UpdateBanner />
          <PageTabs />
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

/** Logo and name; development runs show a DEV badge (and window title) so they aren't mistaken for the installed app. */
function Brand() {
  const [dev, setDev] = useState(false);
  useEffect(() => {
    void window.desktop?.isDev().then((d) => {
      setDev(d);
      if (d) document.title = 'SLP Planner (DEV)';
    });
  }, []);
  return (
    <div className="brand">
      <img src={dev ? './icon-dev.png' : './icon.png'} alt="" className="brand-icon" />
      SLP Planner
      {dev && <span className="dev-pill">DEV</span>}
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
