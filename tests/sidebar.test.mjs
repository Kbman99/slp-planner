// Tempo sidebar, navModel, and QuickJump targeted tests (pure logic, SSR markup, and real Electron DOM/geometry).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = fileURLToPath(new URL('..', import.meta.url));
const needsDisplay = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

let loader, defaults, dates, nav, navModel, sidebarMod, jumpMod;

before(async () => {
  loader = await createTestLoader({
    react: true,
    plugins: [
      {
        name: 'sidebar-test-mocks',
        enforce: 'pre',
        resolveId(source) {
          if (/\/lib\/store$/.test(source)) return '\0sidebar-store';
          if (/\/AppLock$/.test(source)) return '\0sidebar-applock';
          if (/\/Feedback$/.test(source)) return '\0sidebar-feedback';
          if (/\/LogSession$/.test(source)) return '\0sidebar-logsession';
          return null;
        },
        load(id) {
          if (id === '\0sidebar-store') return 'export const useStore = () => globalThis.__TEST_SIDEBAR_STORE__;';
          if (id === '\0sidebar-applock') return 'export const useAppLock = () => globalThis.__TEST_SIDEBAR_LOCK__ ?? { enabled: false, lockNow: async () => {} };';
          if (id === '\0sidebar-feedback') return 'export const useReports = () => ({ open: () => {} });';
          if (id === '\0sidebar-logsession') {
            return `
              export const useSessionDrafts = () => globalThis.__TEST_SIDEBAR_DRAFTS__ ?? { labels: [], resume: () => {} };
              export const useLogSession = () => () => {};
              export const LogSessionProvider = ({ children }) => children;
            `;
          }
          return null;
        },
      },
    ],
  });
  [defaults, dates, nav, navModel, sidebarMod, jumpMod] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('dates'),
    loader.load('/src/lib/nav.tsx'),
    loader.load('/src/lib/navModel.ts'),
    loader.load('/src/components/Sidebar.tsx'),
    loader.load('/src/components/QuickJump.tsx'),
  ]);
});

after(() => loader?.close());

function fixture() {
  const data = defaults.emptyData();
  data.settings.tutorialSeen = true;
  data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
  data.students.push({ ...defaults.newStudent(), id: 'maya', firstName: 'Maya', lastName: 'Lewis', grade: '2nd', speechOnly: true });
  return data;
}

function renderSidebar({ page = 'dashboard', params = {}, pinned = false, lockEnabled = false, draftLabels = [] } = {}) {
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (k === sidebarMod.PINNED_STORAGE_KEY ? (pinned ? '1' : '0') : null),
    setItem: () => {},
  };
  globalThis.__TEST_SIDEBAR_STORE__ = { data: fixture() };
  globalThis.__TEST_SIDEBAR_LOCK__ = { enabled: lockEnabled, lockNow: async () => {} };
  globalThis.__TEST_SIDEBAR_DRAFTS__ = { labels: draftLabels, resume: () => {} };
  try {
    return renderToStaticMarkup(
      React.createElement(
        nav.NavCtx.Provider,
        { value: { page, params, go() {} } },
        React.createElement(
          jumpMod.QuickJumpProvider,
          null,
          React.createElement(sidebarMod.Sidebar, {
            brand: React.createElement('div', { className: 'brand' }, 'SLP Planner'),
          }),
        ),
      ),
    );
  } finally {
    globalThis.localStorage = prevStorage;
    delete globalThis.__TEST_SIDEBAR_STORE__;
    delete globalThis.__TEST_SIDEBAR_LOCK__;
    delete globalThis.__TEST_SIDEBAR_DRAFTS__;
  }
}

test('navModel places Calendar immediately after Dashboard with Tempo sections and exact route targets', () => {
  assert.deepEqual(
    navModel.NAV_SECTIONS.map((s) => s.id),
    ['dashboard', 'calendar', 'caseload', 'sessions', 'goals', 'paperwork', 'contacts', 'reports'],
  );

  const cal = navModel.NAV_SECTIONS[1];
  assert.equal(cal.label, 'Calendar');
  assert.deepEqual(cal.target, { page: 'calendar', params: { view: 'week' } });
  assert.deepEqual(
    cal.children.map((c) => [c.label, c.target]),
    [
      ['Week', { page: 'calendar', params: { view: 'week' } }],
      ['Month', { page: 'calendar', params: { view: 'month' } }],
      ['Availability', { page: 'availability' }],
    ],
  );

  const sessions = navModel.NAV_SECTIONS.find((s) => s.id === 'sessions');
  assert.deepEqual(sessions.target, { page: 'sessionLogs', params: { view: 'today' } });
  assert.deepEqual(
    sessions.children.map((c) => [c.label, c.target]),
    [
      ['Today', { page: 'sessionLogs', params: { view: 'today' } }],
      ['History', { page: 'sessionLogs', params: { view: 'table' } }],
      ['Tracker', { page: 'tracker' }],
      ['Billing', { page: 'billing' }],
    ],
  );
  assert.deepEqual(sessions.within, ['logSession']);

  // Active child matching handles view params cleanly
  assert.equal(navModel.isChildActive(cal.children[0], 'calendar', { view: 'week' }), true);
  assert.equal(navModel.isChildActive(cal.children[0], 'calendar', {}), true);
  assert.equal(navModel.isChildActive(cal.children[0], 'calendar', { view: 'month' }), false);
  assert.equal(navModel.isChildActive(cal.children[1], 'calendar', { view: 'month' }), true);
  assert.equal(navModel.isChildActive(cal.children[2], 'availability', {}), true);

  assert.equal(navModel.isChildActive(sessions.children[0], 'sessionLogs', { view: 'today' }), true);
  assert.equal(navModel.isChildActive(sessions.children[0], 'logSession', {}), true);
  assert.equal(navModel.isChildActive(sessions.children[1], 'sessionLogs', { view: 'table' }), true);
  assert.equal(navModel.isChildActive(sessions.children[0], 'sessionLogs', { view: 'table' }), false);

  // Every PageId in PAGE_META appears once in QUICK_JUMP_PAGES
  const allMetaIds = Object.keys(navModel.PAGE_META);
  const qjIds = navModel.QUICK_JUMP_PAGES.map((p) => p.id);
  assert.equal(qjIds.length, allMetaIds.length);
  assert.equal(new Set(qjIds).size, allMetaIds.length);
  assert.equal(qjIds[0], 'dashboard');
  assert.equal(qjIds[1], 'calendar');
  assert.equal(qjIds[qjIds.length - 1], 'customize');

  // Tabs preserved for Calendar, Sessions, Evals, Contacts, Settings
  assert.deepEqual(navModel.tabsFor('calendar')?.pages, ['calendar', 'availability']);
  assert.deepEqual(navModel.tabsFor('availability')?.pages, ['calendar', 'availability']);
  assert.deepEqual(navModel.tabsFor('sessionLogs')?.pages, ['sessionLogs', 'tracker', 'billing']);
  assert.deepEqual(navModel.tabsFor('caseloadEvals')?.pages, ['caseloadEvals', 'initialEvals']);
  assert.deepEqual(navModel.tabsFor('caregiverLog')?.pages, ['caregiverLog', 'staffLog', 'staffInfo']);
  assert.deepEqual(navModel.tabsFor('settings')?.pages, ['settings', 'customize']);
  assert.deepEqual(navModel.defaultTabParams('calendar'), { view: 'week' });
  assert.deepEqual(navModel.defaultTabParams('availability'), {});
});

test('QuickJump includes Calendar immediately after Dashboard and opens Week view by default', () => {
  const data = fixture();
  const people = jumpMod.jumpPeople(data, dates.todayISO());
  const empty = jumpMod.jumpSections(data, people, { page: 'dashboard', params: {} }, '');
  assert.equal(empty[0].items.length, 21);
  assert.equal(empty[0].items[0].key, 'page-dashboard');
  assert.equal(empty[0].items[1].key, 'page-calendar');
  assert.deepEqual(empty[0].items[1].to, { page: 'calendar', params: { view: 'week' } });

  const calSearch = jumpMod.jumpSections(data, people, { page: 'dashboard', params: {} }, 'calendar');
  assert.deepEqual(
    calSearch[0].items.map((i) => i.label),
    ['Calendar', 'Availability'],
  );

  // Already on Calendar week -> to is null; on Calendar month -> offers jumping to week
  const onWeek = jumpMod.jumpSections(data, people, { page: 'calendar', params: { view: 'week' } }, 'calendar');
  assert.equal(onWeek[0].items[0].to, null);
  assert.equal(onWeek[0].items[0].note, 'You’re here');
  const onMonth = jumpMod.jumpSections(data, people, { page: 'calendar', params: { view: 'month' } }, 'calendar');
  assert.deepEqual(onMonth[0].items[0].to, { page: 'calendar', params: { view: 'week' } });
});

test('sidebar presentation state, pin persistence, narrow-viewport fallback, and drag suppression', () => {
  const mem = new Map();
  const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.equal(sidebarMod.readPinnedPreference(store), false, 'compact rail by default');
  sidebarMod.writePinnedPreference(true, store);
  assert.equal(sidebarMod.readPinnedPreference(store), true);
  sidebarMod.writePinnedPreference(false, store);
  assert.equal(sidebarMod.readPinnedPreference(store), false);
  assert.equal(sidebarMod.readPinnedPreference(null), false);

  // Desktop wide (1280px): pinned docks; unpinned expands as overlay
  assert.deepEqual(
    sidebarMod.resolveSidebarState({ pinned: false, viewportWidth: 1280, hoverOpen: false, focusOpen: false, manualOpen: false }),
    { effectivePinned: false, expanded: false, mode: 'collapsed' },
  );
  assert.deepEqual(
    sidebarMod.resolveSidebarState({ pinned: false, viewportWidth: 1280, hoverOpen: true, focusOpen: false, manualOpen: false }),
    { effectivePinned: false, expanded: true, mode: 'overlay' },
  );
  assert.deepEqual(
    sidebarMod.resolveSidebarState({ pinned: true, viewportWidth: 1280, hoverOpen: false, focusOpen: false, manualOpen: false }),
    { effectivePinned: true, expanded: true, mode: 'pinned' },
  );

  // 1000x640 or high zoom (< 1100px): pinning never reserves space; uses temporary overlay instead
  assert.deepEqual(
    sidebarMod.resolveSidebarState({ pinned: true, viewportWidth: 1000, hoverOpen: false, focusOpen: false, manualOpen: false }),
    { effectivePinned: false, expanded: false, mode: 'collapsed' },
  );
  assert.deepEqual(
    sidebarMod.resolveSidebarState({ pinned: true, viewportWidth: 1000, hoverOpen: false, focusOpen: false, manualOpen: true }),
    { effectivePinned: false, expanded: true, mode: 'overlay' },
  );

  // Hover suppression guards
  const cleanMouse = {
    pointerType: 'mouse',
    buttons: 0,
    pointerDownOutside: false,
    nativeDrag: false,
    hasDragPreview: false,
    hasBlockingOverlay: false,
  };
  assert.equal(sidebarMod.shouldSuppressHoverExpand(cleanMouse), false);
  assert.equal(sidebarMod.shouldSuppressHoverExpand({ ...cleanMouse, pointerType: 'touch' }), true);
  assert.equal(sidebarMod.shouldSuppressHoverExpand({ ...cleanMouse, buttons: 1 }), true);
  assert.equal(sidebarMod.shouldSuppressHoverExpand({ ...cleanMouse, pointerDownOutside: true }), true);
  assert.equal(sidebarMod.shouldSuppressHoverExpand({ ...cleanMouse, nativeDrag: true }), true);
  assert.equal(sidebarMod.shouldSuppressHoverExpand({ ...cleanMouse, hasDragPreview: true }), true);
  assert.equal(sidebarMod.shouldSuppressHoverExpand({ ...cleanMouse, hasBlockingOverlay: true }), true);
});

test('collapsed rail markup preserves brand, small Pip, tooltips/names, and hides student draft names', () => {
  const html = renderSidebar({
    page: 'calendar',
    params: { view: 'week' },
    pinned: false,
    lockEnabled: true,
    draftLabels: ['Maya Lewis'],
  });
  assert.match(html, /data-expanded="false"/);
  assert.match(html, /data-pinned="false"/);
  assert.match(html, /data-mode="collapsed"/);
  assert.match(html, /<div class="brand">SLP Planner<\/div>/);
  assert.match(html, /aria-label="Expand sidebar"/);
  assert.match(html, /aria-label="Calendar"[^>]*title="Calendar"[^>]*aria-current="true"/);
  assert.match(html, /aria-label="Settings"[^>]*title="Settings"/);
  assert.match(html, /aria-label="Report a bug"[^>]*title="Report a bug"/);
  assert.match(html, /aria-label="Feedback"[^>]*title="Feedback"/);
  assert.match(html, /aria-label="Lock now"[^>]*title="Lock now"/);
  assert.match(html, /sb-pip-svg/);
  // Privacy: student name must NOT appear anywhere in the collapsed rail
  assert.doesNotMatch(html, /Maya Lewis/);
  assert.match(html, /sb-draft-badge"[^>]*>1<\/span>/);
});

test('expanded pinned markup exposes separate disclosures, active subpage, drafts, and pin state', () => {
  const calHtml = renderSidebar({
    page: 'calendar',
    params: { view: 'month' },
    pinned: true,
    draftLabels: ['Maya Lewis'],
  });
  assert.match(calHtml, /data-expanded="true"/);
  assert.match(calHtml, /data-pinned="true"/);
  assert.match(calHtml, /aria-pressed="true"[^>]*aria-label="Unpin sidebar"/);
  assert.match(calHtml, /aria-expanded="true"[^>]*aria-controls="sb-sub-calendar"/);
  assert.match(calHtml, /id="sb-sub-calendar"[^>]*role="group"/);
  assert.match(calHtml, /class="sb-sub-btn current"[^>]*aria-current="page">Month<\/button>/);
  assert.match(calHtml, />Week<\/button>/);
  assert.match(calHtml, />Availability<\/button>/);
  // Expanded state shows full draft subline
  assert.match(calHtml, /Maya Lewis/);

  const histHtml = renderSidebar({
    page: 'sessionLogs',
    params: { view: 'table' },
    pinned: true,
  });
  assert.match(histHtml, /class="sb-sub-btn current"[^>]*aria-current="page">History<\/button>/);
  assert.match(histHtml, />Today<\/button>/);
  assert.match(histHtml, />Tracker<\/button>/);
  assert.match(histHtml, />Billing<\/button>/);

  const settingsHtml = renderSidebar({ page: 'customize', pinned: true });
  assert.match(settingsHtml, /aria-controls="sb-sub-settings"/);
  assert.match(settingsHtml, /class="sb-sub-btn current"[^>]*aria-current="page">Customize<\/button>/);
});

test('Sidebar.css preserves --wash gradient in both states, 68px rail, 252px panel, narrow fallback and static Pip', () => {
  const css = readFileSync(new URL('../src/components/Sidebar.css', import.meta.url), 'utf8');
  assert.match(css, /--sb-rail:\s*68px;/);
  assert.match(css, /--sb-expanded:\s*252px;/);
  assert.match(css, /background:\s*var\(--wash\);/);
  assert.match(css, /@media \(max-width:\s*1099px\)/);
  assert.match(css, /@media \(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /\.sb-pip-svg[\s\S]*animation:\s*none\s*!important/);
});

test('Tempo sidebar hover, focus, Escape, accordion, pin persistence, 1000x640, and drag safety in Electron', {
  timeout: 120_000,
  skip: needsDisplay ? 'Electron integration requires a graphical session' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-sidebar-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  await writeFile(path.join(dir, 'data.json'), JSON.stringify(fixture()));
  await build({
    root,
    configFile: false,
    plugins: [react()],
    base: './',
    logLevel: 'error',
    build: { outDir: path.join(dir, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 2000, reportCompressedSize: false },
  });
  const env = { ...process.env, SLP_SIDEBAR_TEST_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(require('electron'), [path.join(root, 'tests', 'sidebar.electron.cjs')], { env });
  t.signal.addEventListener('abort', () => app.kill(), { once: true });
  let out = '';
  app.stdout.on('data', (d) => (out += d));
  app.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => app.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /all checks passed/, out);
});
