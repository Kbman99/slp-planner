import { useEffect, useMemo, useRef, useState, type CSSProperties, type ComponentType } from 'react';
import { DataProvider, useStore } from './lib/store';
import { LogSessionPage, LogSessionProvider } from './components/LogSession';
import { WelcomeTour } from './components/WelcomeTour';
import { DialogProvider } from './components/Dialog';
import { AutoBackup } from './components/AutoBackup';
import { AutoLock, LockGate, useAppLock } from './components/AppLock';
import { UpdateBanner } from './components/UpdateBanner';
import { UndoToast } from './components/UndoToast';
import { EaseToast } from './components/EaseToast';
import { SaveErrorBanner } from './components/SaveErrorBanner';
import { effectivePalette, washPartner } from './lib/defaults';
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
import Reports from './pages/Reports';
import AgeCalc from './pages/AgeCalc';
import Settings from './pages/Settings';
import Customize from './pages/Customize';
import { ReportProvider } from './components/Feedback';
import { ErrorBoundary, PageProblem, ProblemToast } from './components/Problems';
import { PageTabs, Sidebar } from './components/Sidebar';
import { PipDressProvider } from './components/Mascot';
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
  logSession: LogSessionPage,
  tracker: SessionTracker,
  billing: Billing,
  caregiverLog: CaregiverLog,
  staffInfo: StaffInfo,
  staffLog: StaffLog,
  reports: Reports,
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
    // Printing reports a light system for a moment; following it would flash the whole app.
    const on = () => {
      if (!window.matchMedia('print').matches) setOsDark(mq.matches);
    };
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
  const { data } = useStore();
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
    '--wash-partner': washPartner(p.purple),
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
      <PipDressProvider firstMonday={data.settings.tracker.firstMonday} lastDay={data.settings.tracker.lastDay} dark={dark}>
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
          <SaveErrorBanner />
          <ErrorBoundary key={state.page + JSON.stringify(state.params)} fallback={(error, retry) => <PageProblem error={error} retry={retry} />}>
            <Current />
          </ErrorBoundary>
        </main>
        <ProblemToast />
        <WelcomeTour />
        </LogSessionProvider>
        </ReportProvider>
        </DialogProvider>
      </div>
      </PipDressProvider>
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
      <BrandIcon />
      SLP Planner
      {dev && <span className="dev-pill">DEV</span>}
    </div>
  );
}

/** The icon's sound-wave bars from build/icon.svg: x, y, height. */
const BRAND_BARS: [number, number, number][] = [
  [318, 430, 100],
  [404, 370, 220],
  [490, 320, 320],
  [576, 390, 180],
  [662, 440, 80],
];

/**
 * The app icon (build/icon.svg) drawn inline so its sound-wave bars can hop, staggered, each time a session is saved.
 * The class is removed and re-added so a second save restarts the hop cleanly; reduced motion skips it.
 */
function BrandIcon() {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onSaved = () => {
      const svg = ref.current;
      if (!svg || reduce.matches) return;
      svg.classList.remove('is-hopping');
      void svg.getBoundingClientRect();
      svg.classList.add('is-hopping');
    };
    window.addEventListener('slp:session-saved', onSaved);
    return () => window.removeEventListener('slp:session-saved', onSaved);
  }, []);
  return (
    <svg ref={ref} className="brand-icon" viewBox="0 0 1024 1024" aria-hidden focusable="false">
      <defs>
        <linearGradient id="brand-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7B78D6" />
          <stop offset="0.55" stopColor="#B07FD0" />
          <stop offset="1" stopColor="#FD83B9" />
        </linearGradient>
        <linearGradient id="brand-shine" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.28" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="brand-bars" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#7B78D6" />
          <stop offset="1" stopColor="#FD83B9" />
        </linearGradient>
        <filter id="brand-shadow" x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx="0" dy="18" stdDeviation="22" floodColor="#3a2a6b" floodOpacity="0.35" />
        </filter>
      </defs>
      <rect x="72" y="72" width="880" height="880" rx="200" fill="url(#brand-bg)" />
      <rect x="72" y="72" width="880" height="880" rx="200" fill="url(#brand-shine)" />
      <path
        d="M300 250 h424 a120 120 0 0 1 120 120 v220 a120 120 0 0 1 -120 120 h-250 l-150 120 l30 -120 h-54 a120 120 0 0 1 -120 -120 v-220 a120 120 0 0 1 120 -120 z"
        fill="#ffffff"
        filter="url(#brand-shadow)"
      />
      <g fill="url(#brand-bars)">
        {BRAND_BARS.map(([x, y, h], i) => (
          <rect key={x} className="brand-bar" x={x} y={y} width="56" height={h} rx="28" style={{ '--i': i } as CSSProperties} />
        ))}
      </g>
      <path d="M800 170 C812 232 830 250 892 262 C830 274 812 292 800 354 C788 292 770 274 708 262 C770 250 788 232 800 170 Z" fill="#FFD95A" />
      <circle cx="862" cy="380" r="18" fill="#FFD95A" />
    </svg>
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
