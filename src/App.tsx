import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ComponentType } from 'react';
import { DataProvider, useStore } from './lib/store';
import { LogSessionPage, LogSessionProvider } from './components/LogSession';
import { QuickJumpProvider } from './components/QuickJump';
import { WelcomeTour } from './components/WelcomeTour';
import { DialogProvider } from './components/Dialog';
import { AutoBackup } from './components/AutoBackup';
import { AutoLock, LockGate, useAppLock } from './components/AppLock';
import { UpdateBanner } from './components/UpdateBanner';
import { UndoToast } from './components/UndoToast';
import { EaseToast } from './components/EaseToast';
import { SaveErrorBanner } from './components/SaveErrorBanner';
import { effectivePalette, washPartner } from './lib/defaults';
import { NavCtx, enterVisit, leaveVisit, leftAt, type Nav, type NavVia, type PageId, type Place } from './lib/nav';
import { deferredPage, loadWhenIdle, type DeferredPage } from './lib/deferredPage';
import Dashboard from './pages/Dashboard';
import { ReportProvider } from './components/Feedback';
import { ErrorBoundary, PageProblem, ProblemToast } from './components/Problems';
import { PageTabs, Sidebar } from './components/Sidebar';
import { PipDressProvider } from './components/Mascot';
import { bucket, pageTimeBucket, setTelemetryPage, startUsageSignals, track, trackEnvironment, trackStartup } from './lib/telemetry';

/**
 * Pages kept out of the startup file. Dashboard and Log Session stay in it so the first screen and logging are ready
 * immediately. The sidebar layout lives in lib/navModel.ts.
 */
const DEFERRED: Record<Exclude<PageId, 'dashboard' | 'logSession'>, DeferredPage> = {
  calendar: deferredPage(() => import('./pages/SessionLogs')),
  sessionLogs: deferredPage(() => import('./pages/SessionLogs')),
  caseload: deferredPage(() => import('./pages/Caseload')),
  availability: deferredPage(() => import('./pages/Availability')),
  tracker: deferredPage(() => import('./pages/SessionTracker')),
  goals: deferredPage(() => import('./pages/Goals')),
  billing: deferredPage(() => import('./pages/Billing')),
  iep: deferredPage(() => import('./pages/IepMeetings')),
  caseloadEvals: deferredPage(() => import('./pages/CaseloadEvals')),
  initialEvals: deferredPage(() => import('./pages/InitialEvals')),
  progressReports: deferredPage(() => import('./pages/ProgressReports')),
  reports: deferredPage(() => import('./pages/Reports')),
  caregiverLog: deferredPage(() => import('./pages/CaregiverLog')),
  staffLog: deferredPage(() => import('./pages/StaffLog')),
  staffInfo: deferredPage(() => import('./pages/StaffInfo')),
  dismissals: deferredPage(() => import('./pages/Dismissals')),
  ageCalc: deferredPage(() => import('./pages/AgeCalc')),
  settings: deferredPage(() => import('./pages/Settings')),
  customize: deferredPage(() => import('./pages/Customize')),
};

const PRELOAD_PAGES = [DEFERRED.sessionLogs, DEFERRED.caseload, DEFERRED.availability, DEFERRED.tracker];

const deferred = (page: PageId): DeferredPage | null =>
  page === 'dashboard' || page === 'logSession' ? null : DEFERRED[page];

const pageComponent = (page: PageId): ComponentType =>
  page === 'dashboard' ? Dashboard : page === 'logSession' ? LogSessionPage : DEFERRED[page].Page;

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

/** Back on a page that was left earlier: the same spot, with focus on the control that led away. */
function returnToVisit({ params }: Place) {
  const left = leftAt(params);
  const main = document.querySelector('.main');
  if (!left || !main) return;
  main.scrollTop = left.scroll;
  const target = left.focus.map((id) => main.querySelector<HTMLElement>(`[data-return-id="${CSS.escape(id)}"]`)).find(Boolean);
  if (!target) return;
  target.focus({ preventScroll: true });
  const { top, bottom } = target.getBoundingClientRect();
  if (top < 0 || bottom > window.innerHeight) target.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
}

function Shell() {
  const { data } = useStore();
  const { enabled: lockEnabled } = useAppLock();
  const [state, setState] = useState<Place>(() => ({ page: 'dashboard', params: enterVisit(null, 'dashboard', {}) }));
  // The page on screen, for callers holding on to an earlier `go`.
  const current = useRef(state);
  const calendarReturns = useRef(new WeakMap<Nav['params'], Nav['params']>());
  const calendarOrigin = calendarReturns.current.get(state.params);
  // Recorded when navigating (not in an effect) so the page view comes before anything the new page records.
  if (!firstViewTracked) {
    firstViewTracked = true;
    enterPage('dashboard', 'start');
  }
  // Counts navigations, so one still waiting on its page gives way to a newer one.
  const latestGo = useRef(0);
  const [visitKey, setVisitKey] = useState(0);
  const [activeView, reportView] = useState<string>();
  const nav = useMemo<Nav>(
    () => ({
      page: state.page,
      params: state.params,
      activeView, reportView,
      go: (page, params = {}, via = 'link') => {
        const turn = ++latestGo.current;
        const show = (nextParams = params) => {
          if (turn !== latestGo.current) return;
          enterPage(page, via);
          const main = document.querySelector('.main');
          leaveVisit(current.current.params, main?.scrollTop ?? 0, document.activeElement);
          const previous = current.current;
          current.current = { page, params: enterVisit(previous, page, nextParams) };
          if (previous.page === 'calendar' && via === 'link' &&
              ['iep', 'caseloadEvals', 'initialEvals', 'progressReports'].includes(page)) {
            calendarReturns.current.set(current.current.params, previous.params);
          }
          reportView(undefined);
          setVisitKey(turn);
          setState(current.current);
          main?.scrollTo(0, 0);
        };
        // A tour step points at something on its page, so it waits for the page rather than open pointing at nothing.
        const target = deferred(page);
        if (params.tour && target && !target.isReady()) {
          void target.load().then(() => show(), () => {
            const outsideTour = { ...params };
            delete outsideTour.tour;
            show(outsideTour);
          });
        } else show();
      },
    }),
    [state, activeView],
  );
  useLayoutEffect(() => returnToVisit(state), [state]);
  const dark = useDarkTheme(data.settings.theme);
  // The loading screen in index.html uses this to start in the right theme next time.
  useEffect(() => {
    localStorage.setItem('slp-dark', dark ? '1' : '0');
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => loadWhenIdle(PRELOAD_PAGES), []);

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
  const Current = pageComponent(state.page);

  return (
    <NavCtx.Provider value={nav}>
      <PipDressProvider firstMonday={data.settings.tracker.firstMonday} lastDay={data.settings.tracker.lastDay} dark={dark}>
      <div className="app" data-page={state.page} style={vars} data-theme={dark ? 'dark' : 'light'}>
        <AutoBackup />
        <AutoLock />
        <UndoToast />
        <EaseToast />
        <DialogProvider>
        <ReportProvider>
        <LogSessionProvider>
        <QuickJumpProvider>
        <Sidebar brand={<Brand />} />
        <main className="main">
          <UpdateBanner />
          {state.page !== 'calendar' && state.page !== 'availability' && <PageTabs />}
          <SaveErrorBanner />
          {calendarOrigin && <button type="button" className="link-btn tempo-back"
            onClick={() => nav.go('calendar', calendarOrigin)}>Back to calendar</button>}
          <ErrorBoundary key={visitKey} fallback={(error, retry) => <PageProblem error={error} retry={retry} />}>
            <Current />
          </ErrorBoundary>
        </main>
        <ProblemToast />
        <WelcomeTour />
        </QuickJumpProvider>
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
