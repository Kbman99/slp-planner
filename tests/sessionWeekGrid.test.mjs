// Synthetic fixture checks for SessionWeekGrid geometry, SSR markup, and Windows Electron rendering.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { electronSkip, runElectron } from './electronRunner.mjs';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, geom, grid;
before(async () => {
  loader = await createTestLoader({ react: true });
  [geom, grid] = await Promise.all([
    loader.loadLib('sessionWeekGridGeometry'),
    loader.load('/src/components/SessionWeekGrid.tsx'),
  ]);
});
after(() => loader?.close());

function syntheticDays() {
  return [
    { iso: '2026-12-07', isSelected: false, summaryLabel: '3 sessions' },
    { iso: '2026-12-08', isToday: true, isSelected: true, summaryLabel: '4 sessions' },
    { iso: '2026-12-09', summaryLabel: '2 sessions' },
    { iso: '2026-12-10', closure: { label: 'District holiday', note: 'No school' } },
    { iso: '2026-12-11', summaryLabel: '1 session' },
  ];
}

function syntheticEvents() {
  return [
    // Early timed session (7:30) to force auto-expansion before 8:00 school start
    {
      id: 'ev-early',
      date: '2026-12-07',
      startMin: 7 * 60 + 30,
      durationMin: 30,
      kind: 'logged',
      statusLabel: 'Logged',
      statusTone: 'done',
      settingLabel: 'Pull-out',
      participants: [{ id: 's1', name: 'Leo Park', status: { label: 'Seen', tone: 'done' } }],
    },
    // Normal 3-student group — all individual names should appear inline
    {
      id: 'ev-group-3',
      date: '2026-12-07',
      startMin: 9 * 60,
      durationMin: 45,
      kind: 'planned',
      statusLabel: 'Planned',
      statusTone: 'neutral',
      settingLabel: 'Group',
      participants: [
        { id: 's2', name: 'Maya Rivera', shortName: 'Maya R.', status: { label: 'Planned', tone: 'neutral' } },
        { id: 's3', name: 'Owen Tate', shortName: 'Owen T.', status: { label: 'Planned', tone: 'neutral' } },
        { id: 's4', name: 'Nora Vance', shortName: 'Nora V.', status: { label: 'Planned', tone: 'neutral' } },
      ],
    },
    // Short staggered overlaps on Tuesday (9:00–9:30 and 9:15–9:45)
    {
      id: 'ev-overlap-a',
      date: '2026-12-08',
      startMin: 9 * 60,
      durationMin: 30,
      kind: 'planned',
      statusLabel: 'Planned',
      statusTone: 'neutral',
      participants: [{ id: 's5', name: 'Sofia Cruz', shortName: 'Sofia C.', status: { label: 'Planned', tone: 'neutral' } }],
    },
    {
      id: 'ev-overlap-b',
      date: '2026-12-08',
      startMin: 9 * 60 + 15,
      durationMin: 30,
      kind: 'missed',
      statusLabel: 'Missed',
      statusTone: 'owed',
      note: 'Makeup owed',
      participants: [{ id: 's6', name: 'Liam Patel', shortName: 'Liam P.', status: { label: 'Absent', tone: 'owed', detail: 'Makeup owed' } }],
    },
    // Dense 6-student mixed-attendance group in a 30-min block
    {
      id: 'ev-dense-6',
      date: '2026-12-08',
      startMin: 10 * 60 + 30,
      durationMin: 30,
      kind: 'mixed',
      statusLabel: 'Mixed',
      statusTone: 'owed',
      settingLabel: 'Push-in',
      note: '4 seen, 1 absent, 1 excused',
      participants: [
        { id: 'g1', name: 'Amara Brooks', shortName: 'Amara B.', status: { label: 'Seen', tone: 'done' } },
        { id: 'g2', name: 'Caleb Chen', shortName: 'Caleb C.', status: { label: 'Seen', tone: 'done' } },
        { id: 'g3', name: 'Devon Diaz', shortName: 'Devon D.', status: { label: 'Absent', tone: 'owed', detail: 'Makeup owed' } },
        { id: 'g4', name: 'Elena Foster', shortName: 'Elena F.', status: { label: 'Seen', tone: 'done' } },
        { id: 'g5', name: 'Gavin Hale', shortName: 'Gavin H.', status: { label: 'Excused', tone: 'neutral', detail: 'Field trip' } },
        { id: 'g6', name: 'Hannah Kim', shortName: 'Hannah K.', status: { label: 'Seen', tone: 'done' } },
      ],
      actions: [
        { id: 'edit', label: 'Edit session', primary: true },
        { id: 'log', label: 'Log makeup' },
      ],
    },
    // Active edit draft
    {
      id: 'ev-draft-active',
      date: '2026-12-09',
      startMin: 11 * 60,
      durationMin: 30,
      kind: 'draft',
      isDraft: true,
      statusLabel: 'Draft',
      statusTone: 'accent',
      note: 'Unsaved goal scores',
      participants: [{ id: 's7', name: 'Zoe Lin', status: { label: 'Draft', tone: 'accent' } }],
      actions: [{ id: 'resume', label: 'Resume draft', primary: true }],
    },
    // Untimed historical log
    {
      id: 'ev-untimed',
      date: '2026-12-09',
      startMin: null,
      durationMin: 30,
      kind: 'logged',
      statusLabel: 'Logged',
      statusTone: 'done',
      participants: [{ id: 's8', name: 'Isaac Bell', shortName: 'Isaac B.', status: { label: 'Seen', tone: 'done' } }],
    },
    // Late session (3:15–3:45) to verify end auto-expansion beyond 2:45 school end
    {
      id: 'ev-late',
      date: '2026-12-11',
      startMin: 15 * 60 + 15,
      durationMin: 30,
      kind: 'planned',
      statusLabel: 'Planned',
      statusTone: 'neutral',
      participants: [{ id: 's9', name: 'Priya Nair', status: { label: 'Planned', tone: 'neutral' } }],
    },
  ];
}

test('computeWeekGridLayout auto-expands configured school hours for early and late timed events', () => {
  const layout = geom.computeWeekGridLayout({
    days: syntheticDays(),
    events: syntheticEvents(),
    schoolStartMin: 8 * 60,
    schoolEndMin: 14 * 60 + 45,
    hourHeightPx: 96,
  });
  assert.equal(layout.range.startMin, 7 * 60, 'expands down to 7:00 for 7:30 event');
  assert.equal(layout.range.endMin, 16 * 60, 'expands up to 4:00 for 3:45 end');
  assert.deepEqual(layout.range.hourMarks, [420, 480, 540, 600, 660, 720, 780, 840, 900]);
  assert.equal(layout.hasAnyUntimed, true);
  assert.equal(layout.hasAnyEvents, true);
});

test('overlapping timed events keep exact top anchors and partition into side-by-side lanes', () => {
  const layout = geom.computeWeekGridLayout({
    days: syntheticDays(),
    events: syntheticEvents(),
    schoolStartMin: 8 * 60,
    schoolEndMin: 14 * 60 + 45,
    hourHeightPx: 96,
  });
  const tue = layout.days['2026-12-08'].timed;
  const a = tue.find((p) => p.event.id === 'ev-overlap-a');
  const b = tue.find((p) => p.event.id === 'ev-overlap-b');
  const dense = tue.find((p) => p.event.id === 'ev-dense-6');

  assert.equal(a.topPx, ((9 * 60 - 7 * 60) / 60) * 96, 'exact 9:00 anchor');
  assert.equal(b.topPx, ((9 * 60 + 15 - 7 * 60) / 60) * 96, 'exact 9:15 anchor');
  assert.equal(a.laneCount, 2);
  assert.equal(b.laneCount, 2);
  assert.notEqual(a.laneIndex, b.laneIndex, 'overlapping events get distinct horizontal lanes');
  assert.equal(dense.laneCount, 1, 'non-overlapping later session uses full column width');
  assert.equal(dense.isDense, true, '6-person 30-min group flagged dense');
});

test('SessionWeekGrid SSR renders all 5 weekdays, normal group names, dense details, untimed tray, and closures', () => {
  const html = renderToStaticMarkup(
    React.createElement(grid.SessionWeekGrid, {
      days: syntheticDays(),
      events: syntheticEvents(),
      selectedEventId: 'ev-dense-6',
      emptyState: { title: 'No sessions scheduled this week' },
      onOpenEvent() {},
    }),
  );

  // All 5 Mon-Fri columns present
  for (const iso of ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']) {
    assert.ok(html.includes(`data-day-iso="${iso}"`), `header for ${iso}`);
    assert.ok(html.includes(`data-day-col="${iso}"`), `column for ${iso}`);
  }
  // Normal 3-student group shows every individual name inline
  assert.ok(html.includes('Maya R.'), 'shows Maya R.');
  assert.ok(html.includes('Owen T.'), 'shows Owen T.');
  assert.ok(html.includes('Nora V.'), 'shows Nora V.');
  // Closure banner and badge present
  assert.ok(html.includes('District holiday'));
  // Untimed tray present
  assert.ok(html.includes('data-untimed="true"'));
  assert.ok(html.includes('Isaac B.'));
  // Active draft rendered
  assert.ok(html.includes('data-event-id="ev-draft-active"'));
  // Named focusable details for dense 6-person group includes actions
  assert.match(html, /role="dialog"[^>]*aria-labelledby=/);
  assert.ok(html.includes('Edit session'));
  assert.ok(html.includes('Log makeup'));
});

test('SessionWeekGrid SSR renders empty state without hiding Mon-Fri headers', () => {
  const html = renderToStaticMarkup(
    React.createElement(grid.SessionWeekGrid, {
      days: syntheticDays(),
      events: [],
      selectedEventId: null,
      emptyState: { title: 'No sessions scheduled this week' },
    }),
  );
  assert.ok(html.includes('No sessions scheduled this week'));
  assert.ok(html.includes('data-day-iso="2026-12-07"'));
  assert.ok(html.includes('data-day-iso="2026-12-11"'));
});

test('SessionWeekGrid renders cleanly in Windows Electron at 1000x640 light/dark with dense 6-person data', {
  timeout: 120_000,
  skip: electronSkip,
}, async (t) => {
  const fixturePayload = JSON.stringify({ days: syntheticDays(), events: syntheticEvents() });
  const harnessCode = `import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import './src/styles.css';
import { SessionWeekGrid } from './src/components/SessionWeekGrid';

const FIXTURE = ${fixturePayload};

declare global {
  interface Window {
    __HARNESS_STATE__: { lastAction: { eventId: string; actionId?: string } | null; lastSlot: { date: string; startMin: number } | null };
    __HARNESS_CONTROLS__: { setTheme: (t: 'light' | 'dark') => void; setAccent: (hex: string) => void; setEmpty: (v: boolean) => void };
  }
}

window.__HARNESS_STATE__ = { lastAction: null, lastSlot: null };

function Harness() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [accent, setAccent] = useState('#7c5cfa');
  const [empty, setEmpty] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);

  window.__HARNESS_CONTROLS__ = { setTheme, setAccent, setEmpty };

  return (
    <div className="app" data-theme={theme} style={{ ['--purple' as string]: accent }}>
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
            events={empty ? [] : FIXTURE.events}
            nowMin={10 * 60 + 15}
            selectedEventId={selectedEventId}
            onSelectedEventChange={setSelectedEventId}
            emptyState={{ title: 'No sessions scheduled this week' }}
            onOpenEvent={(ev, actionId) => {
              window.__HARNESS_STATE__.lastAction = { eventId: ev.id, actionId };
            }}
            onSelectSlot={(slot) => {
              window.__HARNESS_STATE__.lastSlot = slot;
            }}
          />
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
`;

  await runElectron(t, 'sessionWeekGrid', {
    envVar: 'SLP_WEEK_GRID_TEST_DIR',
    prefix: 'slp-week-grid-',
    harness: { html: 'harness.html', title: 'SessionWeekGrid Harness', code: harnessCode },
    match: /all sessionWeekGrid Electron checks passed/,
  });
});
