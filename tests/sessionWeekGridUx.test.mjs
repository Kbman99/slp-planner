// Synthetic unit, SSR, and Windows Electron checks for SessionWeekGrid UX shard:
// - Wed 2026-12-09 9:30 overlap (2-student Group + solo Individual) with reachable drag handles
// - Hover-expanded interactive roster with drag-origin preservation & drop pass-through
// - Top-right status (icon + accessible full label when narrow, full word when expanded)
// - Expandable bounded "No time" tray with per-day counts, keyboard toggle, controlled prop, and selected-untimed auto-open
// - Whole-session pointer trigger prop contract (getSessionDragTriggerProps)
// - 1000x640 and 1360x820 viewports in light and dark themes
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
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

let loader, geom, grid, hover;
before(async () => {
  loader = await createTestLoader({ react: true });
  [geom, grid, hover] = await Promise.all([
    loader.loadLib('sessionWeekGridGeometry'),
    loader.load('/src/components/SessionWeekGrid.tsx'),
    loader.loadLib('sessionHoverGeometry'),
  ]);
});
after(() => loader?.close());

function syntheticDays() {
  return [
    { iso: '2026-12-07', summaryLabel: '2 sessions' },
    { iso: '2026-12-08', isToday: true, isSelected: true, summaryLabel: '3 sessions' },
    { iso: '2026-12-09', summaryLabel: '6 sessions' },
    { iso: '2026-12-10', closure: { label: 'Staff PD', note: 'Half day' } },
    { iso: '2026-12-11', summaryLabel: '2 sessions' },
  ];
}

function crowdedEvent(id, date, startMin, kind, statusLabel, statusTone) {
  const names = ['Iris Vale', 'Jude Marsh', 'Kira Stone', 'Liam Frost', 'Mina Brook', 'Noel Hart'];
  return {
    id,
    date,
    startMin,
    durationMin: 30,
    kind,
    statusLabel,
    statusTone,
    participants: names.map((name, i) => ({
      id: `${id}-${i}`,
      name,
      shortName: `${name.split(' ')[0]} ${name.split(' ')[1][0]}.`,
      status:
        kind === 'mixed' && i % 2
          ? { label: 'Absent', tone: 'owed' }
          : kind === 'mixed'
            ? { label: 'Seen', tone: 'done' }
            : { label: statusLabel, tone: statusTone },
    })),
  };
}

function syntheticEvents() {
  return [
    // Mon 9:00 uncrowded 2-student group (inline handles beside both names)
    {
      id: 'ev-mon-group',
      date: '2026-12-07',
      startMin: 9 * 60,
      durationMin: 30,
      kind: 'planned',
      statusLabel: 'Planned',
      statusTone: 'neutral',
      settingLabel: 'Group',
      participants: [
        { id: 's-mon-1', name: 'Ava Lin', shortName: 'Ava L.', status: { label: 'Planned', tone: 'neutral' } },
        { id: 's-mon-2', name: 'Ben Cruz', shortName: 'Ben C.', status: { label: 'Planned', tone: 'neutral' } },
      ],
    },
    // Wed 2026-12-09 at 9:30: overlapping 2-student Group + solo Individual
    {
      id: 'ev-wed-overlap-group',
      date: '2026-12-09',
      startMin: 9 * 60 + 30,
      durationMin: 30,
      kind: 'planned',
      statusLabel: 'Planned',
      statusTone: 'neutral',
      settingLabel: 'Group',
      participants: [
        { id: 's-wed-g1', name: 'Maya Rivera', shortName: 'Maya R.', status: { label: 'Planned', tone: 'neutral' } },
        { id: 's-wed-g2', name: 'Owen Tate', shortName: 'Owen T.', status: { label: 'Planned', tone: 'neutral' } },
      ],
    },
    {
      id: 'ev-wed-overlap-solo',
      date: '2026-12-09',
      startMin: 9 * 60 + 30,
      durationMin: 30,
      kind: 'draft',
      isDraft: true,
      statusLabel: 'Draft',
      statusTone: 'accent',
      settingLabel: 'Individual',
      participants: [
        { id: 's-wed-solo', name: 'Nora Vance', shortName: 'Nora V.', status: { label: 'Draft', tone: 'accent' } },
      ],
    },
    // Tue 10:30 logged session
    {
      id: 'ev-tue-logged',
      date: '2026-12-08',
      startMin: 10 * 60 + 30,
      durationMin: 30,
      kind: 'logged',
      statusLabel: 'Logged',
      statusTone: 'done',
      participants: [
        { id: 's-tue-1', name: 'Leo Park', shortName: 'Leo P.', status: { label: 'Seen', tone: 'done' } },
      ],
    },
    // Crowded cards in each status, for the hover bubble's tint and growth direction
    crowdedEvent('ev-tue-crowd', '2026-12-08', 9 * 60, 'logged', 'Logged', 'done'),
    crowdedEvent('ev-mon-crowd', '2026-12-07', 10 * 60 + 30, 'missed', 'Missed', 'owed'),
    crowdedEvent('ev-fri-crowd', '2026-12-11', 8 * 60 + 30, 'mixed', 'Part seen', 'owed'),
    crowdedEvent('ev-fri-late', '2026-12-11', 14 * 60 + 30, 'planned', 'Planned', 'neutral'),
    // Many untimed rows (5 total, 3 on Wed) to trigger compact default collapse
    {
      id: 'ev-ut-mon-1',
      date: '2026-12-07',
      startMin: null,
      kind: 'logged',
      statusLabel: 'Logged',
      statusTone: 'done',
      participants: [{ id: 'u1', name: 'Isaac Bell', shortName: 'Isaac B.', status: { label: 'Seen', tone: 'done' } }],
    },
    {
      id: 'ev-ut-tue-1',
      date: '2026-12-08',
      startMin: null,
      kind: 'missed',
      statusLabel: 'Missed',
      statusTone: 'owed',
      participants: [{ id: 'u2', name: 'Sofia Kim', shortName: 'Sofia K.', status: { label: 'Absent', tone: 'owed' } }],
    },
    {
      id: 'ev-ut-wed-1',
      date: '2026-12-09',
      startMin: null,
      kind: 'logged',
      statusLabel: 'Logged',
      statusTone: 'done',
      participants: [{ id: 'u3', name: 'Caleb Chen', shortName: 'Caleb C.', status: { label: 'Seen', tone: 'done' } }],
    },
    {
      id: 'ev-ut-wed-2',
      date: '2026-12-09',
      startMin: null,
      kind: 'logged',
      statusLabel: 'Logged',
      statusTone: 'done',
      participants: [{ id: 'u4', name: 'Devon Diaz', shortName: 'Devon D.', status: { label: 'Seen', tone: 'done' } }],
    },
    {
      id: 'ev-ut-wed-3',
      date: '2026-12-09',
      startMin: null,
      kind: 'draft',
      isDraft: true,
      statusLabel: 'Draft',
      statusTone: 'accent',
      participants: [{ id: 'u5', name: 'Elena Foster', shortName: 'Elena F.', status: { label: 'Draft', tone: 'accent' } }],
    },
    {
      id: 'ev-ut-wed-4',
      date: '2026-12-09',
      startMin: null,
      kind: 'logged',
      statusLabel: 'Logged',
      statusTone: 'done',
      participants: [{ id: 'u6', name: 'Gavin Hale', shortName: 'Gavin H.', status: { label: 'Seen', tone: 'done' } }],
    },
    {
      id: 'ev-ut-wed-5',
      date: '2026-12-09',
      startMin: null,
      kind: 'logged',
      statusLabel: 'Logged',
      statusTone: 'done',
      participants: [{ id: 'u7', name: 'Hannah Moore', shortName: 'Hannah M.', status: { label: 'Seen', tone: 'done' } }],
    },
  ];
}

test('computeWeekGridLayout reports untimed totals and preserves exact Wed 9:30 overlap lanes', () => {
  const layout = geom.computeWeekGridLayout({
    days: syntheticDays(),
    events: syntheticEvents(),
    schoolStartMin: 8 * 60,
    schoolEndMin: 15 * 60,
    hourHeightPx: 96,
  });
  assert.equal(layout.totalUntimedCount, 7);
  assert.equal(layout.maxUntimedInDay, 5);

  const wedTimed = layout.days['2026-12-09'].timed;
  const grp = wedTimed.find((p) => p.event.id === 'ev-wed-overlap-group');
  const solo = wedTimed.find((p) => p.event.id === 'ev-wed-overlap-solo');
  assert.ok(grp && solo);
  assert.equal(grp.topPx, 144, '9:30 is exact 144px below 8:00');
  assert.equal(solo.topPx, 144, 'solo 9:30 shares exact 144px anchor');
  assert.equal(grp.laneCount, 2);
  assert.equal(solo.laneCount, 2);
  assert.notEqual(grp.laneIndex, solo.laneIndex);
});

test('hover growth pins the card edge that stays put and always covers the card', () => {
  const viewport = { width: 1000, height: 640 };
  const bounds = { top: 10, left: 10, right: 990, bottom: 630 };
  const content = { width: 228, height: 200 };

  const down = hover.computeHoverGrowth({ top: 100, left: 300, width: 90, height: 48 }, content, bounds, viewport);
  assert.deepEqual(down.vertical, { edge: 'start', rest: 100, open: 100 }, 'grows down from a fixed top');
  assert.deepEqual(down.horizontal, { edge: 'start', rest: 300, open: 300 }, 'grows right from a fixed left');
  assert.deepEqual([down.width, down.height, down.capped], [228, 200, false]);

  const upLeft = hover.computeHoverGrowth({ top: 560, left: 880, width: 90, height: 48 }, content, bounds, viewport);
  assert.deepEqual(upLeft.vertical, { edge: 'end', rest: 32, open: 32 }, 'grows up from a fixed bottom');
  assert.deepEqual(upLeft.horizontal, { edge: 'end', rest: 30, open: 30 }, 'grows left from a fixed right');

  const tall = hover.computeHoverGrowth({ top: 300, left: 300, width: 90, height: 48 }, { width: 228, height: 900 }, bounds, viewport);
  assert.equal(tall.capped, true);
  assert.deepEqual([tall.vertical.open, tall.height], [10, 620], 'a roster taller than the window scrolls');

  const both = hover.computeHoverGrowth({ top: 300, left: 300, width: 90, height: 48 }, { width: 228, height: 500 }, bounds, viewport);
  assert.ok(both.vertical.open <= 300 && both.vertical.open + both.height >= 348, 'growing both ways still covers the card');

  const wide = hover.computeHoverGrowth({ top: 100, left: 300, width: 320, height: 240 }, content, bounds, viewport);
  assert.deepEqual([wide.width, wide.height], [320, 240], 'never smaller than its card');

  const clip = { top: 60, left: 0, right: 1000, bottom: 600 };
  assert.deepEqual(hover.visibleCardRect({ top: 40, left: 10, width: 90, height: 48 }, clip), { top: 60, left: 10, width: 90, height: 28 });
  assert.equal(hover.visibleCardRect({ top: 5, left: 10, width: 90, height: 48 }, clip), null, 'scrolled out of view');
});

test('SSR collapses many untimed rows with per-day counts, opens when an untimed event is selected, and renders narrow icon status + session drag trigger', () => {
  const collapsedHtml = renderToStaticMarkup(
    React.createElement(grid.SessionWeekGrid, {
      days: syntheticDays(),
      events: syntheticEvents(),
      renderCardParticipantHandle: (_ev, p) =>
        React.createElement('span', { className: 'swg-card-handle', 'data-drag-student-id': p.id }, '::'),
      getSessionDragTriggerProps: (ev) => ({ 'data-drag-session-id': ev.id }),
    }),
  );

  // Collapsed by default because Wed has 5 untimed rows (7 total)
  assert.ok(collapsedHtml.includes('data-untimed-expanded="false"'), 'defaults to compact collapsed tray');
  assert.ok(collapsedHtml.includes('data-untimed-count-day="2026-12-09"'), 'per-day count button for Wed');
  assert.ok(!collapsedHtml.includes('data-event-id="ev-ut-wed-3"'), 'hidden untimed chips omitted while collapsed');

  // Narrow overlap status uses icon-only pill with accessible full label
  assert.ok(collapsedHtml.includes('is-icon-only'), 'narrow overlap cards use icon-only status pill');
  assert.ok(collapsedHtml.includes('swg-sr-only'), 'icon-only status pill carries sr-only full word');

  // Solo Individual in 2-lane overlap keeps inline handle beside name
  assert.ok(collapsedHtml.includes('data-drag-student-id="s-wed-solo"'), 'solo overlapping card keeps inline handle');
  // Whole-session pointer trigger attached without nested buttons
  assert.ok(collapsedHtml.includes('data-drag-session-id="ev-wed-overlap-group"'), 'session drag trigger rendered');
  assert.ok(collapsedHtml.includes('data-session-drag-handle="true"'));

  // Selected untimed event opens hidden tray even when untimedExpanded is false
  const selectedUntimedHtml = renderToStaticMarkup(
    React.createElement(grid.SessionWeekGrid, {
      days: syntheticDays(),
      events: syntheticEvents(),
      untimedExpanded: false,
      selectedEventId: 'ev-ut-wed-3',
    }),
  );
  assert.ok(selectedUntimedHtml.includes('data-untimed-expanded="true"'), 'selected untimed event opens hidden tray');
  assert.ok(selectedUntimedHtml.includes('data-event-id="ev-ut-wed-3"'), 'selected untimed chip rendered');
});

test('SessionWeekGrid UX shard passes in Windows Electron at 1000x640 and 1360x820 light/dark with overlap hover drag and keyboard', {
  timeout: 120_000,
  // Synthetic hover after a keyboard Escape doesn't open the bubble on GitHub's macOS runners; this shard is the Windows pass.
  skip: needsDisplay ? 'Electron integration requires a graphical session' : process.platform === 'darwin' ? 'Windows hover shard' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-week-grid-ux-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  const fixturePayload = JSON.stringify({ days: syntheticDays(), events: syntheticEvents() });
  const harnessEntry = path.join(root, '__session-week-grid-ux-harness__.tsx');
  const harnessCode = `import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './src/styles.css';
import { SessionWeekGrid, type SessionWeekEvent, type SessionWeekParticipant } from './src/components/SessionWeekGrid';

const FIXTURE = ${fixturePayload};

declare global {
  interface Window {
    __UX_STATE__: {
      isDragging: boolean;
      dragEvents: Array<{ kind: string; studentId?: string; eventId: string; dropEventId?: string | null; dropDay?: string | null }>;
      sessionDragStarts: string[];
      selectedEventId: string | null;
      untimedToggleCalls: boolean[];
      detailOpenCount: number;
    };
    __UX_CONTROLS__: {
      setTheme: (t: 'light' | 'dark') => void;
      setAccent: (c: string) => void;
      selectEvent: (id: string | null) => void;
      setControlledUntimed: (v: boolean | undefined) => void;
    };
  }
}

window.__UX_STATE__ = {
  isDragging: false,
  dragEvents: [],
  sessionDragStarts: [],
  selectedEventId: null,
  untimedToggleCalls: [],
  detailOpenCount: 0,
};

function Harness() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [accent, setAccent] = useState('#7c5cfa');
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [controlledUntimed, setControlledUntimed] = useState<boolean | undefined>(undefined);
  const [isDragging, setIsDragging] = useState(false);
  const suppressUntilRef = useRef(0);

  window.__UX_CONTROLS__ = {
    setTheme,
    setAccent,
    selectEvent: (id) => {
      setSelectedEventId(id);
      window.__UX_STATE__.selectedEventId = id;
    },
    setControlledUntimed,
  };

  const startSyntheticStudentDrag = (ev: SessionWeekEvent, p: SessionWeekParticipant, e: React.PointerEvent<HTMLElement>) => {
    const startX = e.clientX;
    const startY = e.clientY;
    let started = false;
    const onMove = (me: PointerEvent) => {
      if (!started && Math.hypot(me.clientX - startX, me.clientY - startY) >= 6) {
        started = true;
        setIsDragging(true);
        window.__UX_STATE__.isDragging = true;
        window.__UX_STATE__.dragEvents.push({ kind: 'start', studentId: p.id, eventId: ev.id });
      }
    };
    const onUp = (ue: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp, true);
      if (started) {
        const hits = document.elementsFromPoint(ue.clientX, ue.clientY);
        let dropEventId: string | null = null;
        let dropDay: string | null = null;
        for (const el of hits) {
          if (!(el instanceof HTMLElement)) continue;
          if (!dropEventId) dropEventId = el.closest<HTMLElement>('[data-event-id]')?.dataset.eventId ?? null;
          if (!dropDay) dropDay = el.closest<HTMLElement>('[data-day-col]')?.dataset.dayCol ?? null;
        }
        window.__UX_STATE__.dragEvents.push({ kind: 'drop', studentId: p.id, eventId: ev.id, dropEventId, dropDay });
        suppressUntilRef.current = performance.now() + 250;
        setIsDragging(false);
        window.__UX_STATE__.isDragging = false;
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, true);
  };

  return (
    <div className="app" data-theme={theme} style={{ '--purple': accent } as React.CSSProperties}>
      <aside className="sidebar" aria-label="Sidebar">
        <div className="brand"><span>SLP Planner</span></div>
      </aside>
      <main className="main">
        <div className="page">
          <div className="page-head">
            <h1>Sessions</h1>
          </div>
          <SessionWeekGrid
            days={FIXTURE.days}
            events={FIXTURE.events}
            nowMin={10 * 60 + 15}
            selectedEventId={selectedEventId}
            onSelectedEventChange={(id) => {
              setSelectedEventId(id);
              window.__UX_STATE__.selectedEventId = id;
              if (id) window.__UX_STATE__.detailOpenCount += 1;
            }}
            untimedExpanded={controlledUntimed}
            onUntimedExpandedChange={(exp) => {
              window.__UX_STATE__.untimedToggleCalls.push(exp);
              if (controlledUntimed !== undefined) setControlledUntimed(exp);
            }}
            renderCardParticipantHandle={(ev, p) => (
              <span
                role="presentation"
                className="swg-card-handle"
                data-drag-student-id={p.id}
                data-drag-event-id={ev.id}
                onPointerDown={(e) => startSyntheticStudentDrag(ev, p, e)}
              >
                ::
              </span>
            )}
            getSessionDragTriggerProps={(ev) => ({
              'data-drag-session-id': ev.id,
              onPointerDown: () => {
                window.__UX_STATE__.sessionDragStarts.push(ev.id);
              },
            })}
            isDragging={isDragging}
            shouldIgnoreClick={() => performance.now() <= suppressUntilRef.current}
          />
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
`;

  const harnessHtmlPath = path.join(root, 'ux-harness.html');
  const harnessHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>SessionWeekGrid UX Harness</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/__session-week-grid-ux-harness__.tsx"></script>
  </body>
</html>`;

  await build({
    root,
    configFile: false,
    plugins: [
      {
        name: 'virtual-week-grid-ux-harness',
        enforce: 'pre',
        resolveId(source) {
          if (source === harnessHtmlPath || source === '/ux-harness.html') return harnessHtmlPath;
          if (source === '/__session-week-grid-ux-harness__.tsx' || source === harnessEntry) return harnessEntry;
          return null;
        },
        load(id) {
          if (id === harnessHtmlPath) return harnessHtml;
          if (id === harnessEntry) return harnessCode;
          return null;
        },
      },
      react(),
    ],
    base: './',
    logLevel: 'error',
    build: {
      outDir: path.join(dir, 'dist'),
      emptyOutDir: true,
      rollupOptions: {
        input: harnessHtmlPath,
      },
      chunkSizeWarningLimit: 2000,
      reportCompressedSize: false,
    },
  });

  const env = { ...process.env, SLP_WEEK_GRID_UX_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require('electron'), [path.join(root, 'tests', 'sessionWeekGridUx.electron.cjs')], { env });
  t.signal.addEventListener('abort', () => child.kill(), { once: true });

  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => child.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /all sessionWeekGridUx Electron checks passed/, out);
});
