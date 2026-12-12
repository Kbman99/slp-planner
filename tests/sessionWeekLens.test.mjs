// Week Lens time transform and Tempo calendar marks for SessionWeekGrid: pure geometry,
// SSR markup, and a Windows Electron pass proving labels, cards, clicks, overlays, drop
// hit testing and keyboard lens moves all share one forward/inverse transform.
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

let loader, geom, grid;
before(async () => {
  loader = await createTestLoader({ react: true });
  [geom, grid] = await Promise.all([
    loader.loadLib('sessionWeekGridGeometry'),
    loader.load('/src/components/SessionWeekGrid.tsx'),
  ]);
});
after(() => loader?.close());

const DAYS = [
  { iso: '2026-12-07' },
  { iso: '2026-12-08', isToday: true },
  { iso: '2026-12-09' },
  { iso: '2026-12-10' },
  { iso: '2026-12-11' },
];

const person = (id, name, tone = 'neutral', label = 'Planned') => ({ id, name, shortName: name.split(' ')[0], status: { label, tone } });

function lensEvents() {
  return [
    { id: 'solo-830', date: '2026-12-07', startMin: 510, durationMin: 30, kind: 'planned', statusLabel: 'Planned', participants: [person('a', 'Ava Stone')] },
    { id: 'solo-900', date: '2026-12-07', startMin: 540, durationMin: 30, kind: 'planned', statusLabel: 'Planned', participants: [person('b', 'Ben Hall')] },
    { id: 'group-1000', date: '2026-12-08', startMin: 600, durationMin: 30, kind: 'planned', statusLabel: 'Planned', participants: [person('c', 'Cara Lee'), person('d', 'Dev Shah'), person('e', 'Eli Ford')] },
    { id: 'logged-1030', date: '2026-12-08', startMin: 630, durationMin: 30, kind: 'logged', statusLabel: 'Logged', statusTone: 'done', participants: [person('f', 'Faye Moss', 'done', 'Seen')] },
    { id: 'ard-1100', date: '2026-12-09', startMin: 660, durationMin: 45, calendarKind: 'meeting', title: 'ARD · Harper', statusLabel: 'Scheduled', participants: [] },
    { id: 'eval-1300', date: '2026-12-10', startMin: 780, durationMin: 60, calendarKind: 'appointment', title: 'Eval · Zoe', statusLabel: 'Scheduled', participants: [] },
    { id: 'short-1400', date: '2026-12-11', startMin: 840, durationMin: 15, kind: 'planned', statusLabel: 'Planned', participants: [person('g', 'Gus Park')] },
    { id: 'short-1415', date: '2026-12-11', startMin: 855, durationMin: 15, kind: 'planned', statusLabel: 'Planned', participants: [person('h', 'Hana Yu'), person('i', 'Ian Cole')] },
  ];
}

test('uniform scale matches the legacy linear transform and snapping exactly', () => {
  const scale = geom.createWeekTimeScale({ startMin: 480, endMin: 900 }, 96, null);
  assert.equal(scale.lensStartMin, null);
  assert.equal(scale.totalHeightPx, 7 * 96);
  for (const m of [480, 495, 537, 600, 899]) {
    assert.equal(geom.minuteToOffsetPx(scale, m), ((m - 480) / 60) * 96);
  }
  for (const px of [0, 1, 23.9, 24, 100, 400.5, 9999]) {
    assert.equal(geom.snapOffsetPxToSlot(scale, px, 15, 'floor'), geom.minuteFromOffsetPx(px, 480, 900, 96, 15), `floor @${px}`);
  }
});

test('lens scale expands the same two hours, compresses the rest, and round-trips', () => {
  const scale = geom.createWeekTimeScale({ startMin: 480, endMin: 900 }, 96, 600);
  assert.equal(scale.lensStartMin, 600);
  assert.equal(scale.lensEndMin, 720);
  assert.equal(scale.lensHourHeightPx, 96 * geom.WEEK_LENS_EXPAND_FACTOR);
  assert.ok(scale.outsideHourHeightPx < 96 && scale.outsideHourHeightPx >= 48);
  assert.ok(Math.abs(scale.totalHeightPx - 7 * 96) < 1e-9, 'canvas keeps its full-week height');
  // Monotonic, continuous at the lens edges, and exact inverse.
  let prev = -1;
  for (let m = 480; m <= 900; m += 5) {
    const px = geom.minuteToOffsetPx(scale, m);
    assert.ok(px > prev, `monotonic at ${m}`);
    prev = px;
    assert.ok(Math.abs(geom.offsetPxToMinute(scale, px) - m) < 1e-9, `inverse at ${m}`);
  }
  assert.ok(Math.abs(geom.spanToPx(scale, 600, 60) - scale.lensHourHeightPx) < 1e-9);
  assert.ok(Math.abs(geom.spanToPx(scale, 480, 60) - scale.outsideHourHeightPx) < 1e-9);
  // Snap the pointer inside a lens slot and inside a compressed slot.
  const inLens = geom.minuteToOffsetPx(scale, 645) + 3;
  assert.equal(geom.snapOffsetPxToSlot(scale, inLens, 15, 'floor'), 645);
  const compressed = geom.minuteToOffsetPx(scale, 495) + 1;
  assert.equal(geom.snapOffsetPxToSlot(scale, compressed, 15, 'floor'), 495);
  assert.equal(geom.snapOffsetPxToSlot(scale, geom.minuteToOffsetPx(scale, 660) - 2, 15, 'round'), 660);
});

test('lens start clamps inside the range and disables itself for ranges too short to lens', () => {
  assert.equal(geom.clampWeekLensStart(null, 480, 900), null);
  assert.equal(geom.clampWeekLensStart(420, 480, 900), 480);
  assert.equal(geom.clampWeekLensStart(840, 480, 900), 780, 'last hour pulls the lens up so two hours fit');
  assert.equal(geom.clampWeekLensStart(600, 480, 600), null);
  assert.equal(geom.createWeekTimeScale({ startMin: 480, endMin: 600 }, 96, 480).lensStartMin, null);
});

test('scale mirrors onto data attributes and rebuilds identically for DOM hit testing', () => {
  for (const lens of [null, 600]) {
    const scale = geom.createWeekTimeScale({ startMin: 420, endMin: 960 }, 96, lens);
    const attrs = geom.weekTimeScaleDataAttributes(scale);
    const dataset = {};
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined) continue;
      dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
    }
    const rebuilt = geom.readWeekTimeScale(dataset);
    assert.ok(geom.sameWeekTimeScale(scale, rebuilt), `lens ${lens}`);
    assert.ok(Math.abs(rebuilt.totalHeightPx - scale.totalHeightPx) < 1e-6);
  }
  assert.equal(geom.readWeekTimeScale({}), null);
});

test('lens layout anchors every card through the transform and never paints over the next card', () => {
  const layout = geom.computeWeekGridLayout({ days: DAYS, events: lensEvents(), schoolStartMin: 480, schoolEndMin: 900, hourHeightPx: 96, lensStartMin: 600 });
  const { scale } = layout;
  assert.equal(layout.range.totalHeightPx, scale.totalHeightPx);
  for (const day of DAYS) {
    for (const p of layout.days[day.iso].timed) {
      assert.equal(p.topPx, geom.minuteToOffsetPx(scale, p.startMin), `${p.event.id} top`);
    }
  }
  const mon = layout.days['2026-12-07'].timed;
  const a = mon.find((p) => p.event.id === 'solo-830');
  const b = mon.find((p) => p.event.id === 'solo-900');
  assert.ok(a.topPx + a.heightPx <= b.topPx + 1e-9, 'compressed back-to-back cards do not overlap');
  const fri = layout.days['2026-12-11'].timed;
  const s1 = fri.find((p) => p.event.id === 'short-1400');
  const s2 = fri.find((p) => p.event.id === 'short-1415');
  assert.ok(s1.topPx + s1.heightPx <= s2.topPx + 1e-9, '15-minute cards stay separate');
  assert.ok(s1.heightPx >= geom.spanToPx(scale, 840, 15) - 1e-9, 'never shorter than its true duration');
  const tue = layout.days['2026-12-08'].timed.find((p) => p.event.id === 'group-1000');
  assert.ok(Math.abs(tue.heightPx - geom.spanToPx(scale, 600, 30)) < 1e-9, 'lens cards use their expanded height');
  assert.ok(tue.heightPx > 80);
});

test('SSR renders Tempo marks, explicit type words, an interactive lens rail and scale attributes', () => {
  const html = renderToStaticMarkup(
    React.createElement(grid.SessionWeekGrid, {
      days: DAYS,
      events: lensEvents(),
      schoolStartMin: 480,
      schoolEndMin: 900,
      lensStartMin: 600,
      onLensStartChange() {},
    }),
  );
  assert.ok(html.includes('data-lens-start-min="600"') && html.includes('data-lens-end-min="720"'));
  assert.match(html, /class="swg-body is-lens"/);
  assert.match(html, /role="group" aria-label="Week lens hours"/);
  assert.match(html, /data-lens-hour="600"[^>]*aria-pressed="true"/);
  assert.match(html, /data-lens-hour="480"[^>]*aria-pressed="false"[^>]*aria-label="Expand 8:00 to 10:00 across all five days"/);
  assert.match(html, /data-lens-hour="840"[^>]*aria-label="Expand 1:00 to 3:00 across all five days"/, 'last hour opens the last two hours');
  assert.equal((html.match(/data-lens-hour="\d+"[^>]*tabindex="0"/g) || []).length, 1, 'one rail tab stop');
  assert.ok(html.includes('Lens 10:00–12:00 expanded across all five days'));
  // Tempo marks: one pulse per participant, words beside colour.
  assert.match(html, /swg-edge-solo/);
  assert.match(html, /swg-edge-group/);
  assert.match(html, /swg-edge-logged/);
  assert.match(html, /swg-edge-meeting/);
  assert.match(html, /swg-edge-appointment/);
  assert.ok(html.includes('Group · 3'));
  assert.ok(html.includes('Individual'));
  assert.match(html, /data-event-id="logged-1030"[\s\S]*?swg-event-check/);
  assert.match(html, /data-calendar-kind="meeting"[^>]*aria-label="Meeting, /);
  assert.match(html, /swg-event-kind-label">Meeting</);
  assert.match(html, /swg-event-kind-label">Assessment</);
  assert.ok(html.includes('ARD · Harper') && html.includes('Eval · Zoe'));
  assert.match(html, /aria-label="Group of 3, /);
  assert.equal((html.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*<button/g) || []).length, 0, 'no nested buttons');
});

test('SSR without a lens keeps the uniform scale and a static rail', () => {
  const html = renderToStaticMarkup(
    React.createElement(grid.SessionWeekGrid, { days: DAYS, events: lensEvents(), schoolStartMin: 480, schoolEndMin: 900 }),
  );
  assert.ok(!html.includes('data-lens-start-min'));
  assert.ok(!html.includes('swg-hour-btn'));
  assert.match(html, /class="swg-rail" aria-hidden="true"/);
  assert.ok(html.includes('data-hour-height-px="96"'));
});

test('Week Lens aligns labels, cards, clicks, overlays, drops and keyboard in Windows Electron', {
  timeout: 180_000,
  skip: needsDisplay ? 'Electron integration requires a graphical session' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-week-lens-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  const fixture = JSON.stringify({ days: DAYS, events: lensEvents() });
  const harnessEntry = path.join(root, '__session-week-lens-harness__.tsx');
  const harnessCode = `import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import './src/styles.css';
import { SessionWeekGrid } from './src/components/SessionWeekGrid';
import { SessionDragAvailabilityLayer } from './src/components/SessionDragAvailabilityLayer';
import { SessionStudentSlotHighlight, createWeekGridDropResolver } from './src/components/SessionStudentMove';

const FIXTURE = ${fixture};
const MAP: any = {
  mode: 'student', rangeStartMin: 480, rangeEndMin: 900, slotMinutes: 15,
  days: { '2026-12-09': { runs: [{ startMin: 600, endMin: 660, status: 'free', reasonCode: 'free', reasonLabel: 'Free' }] } },
};
const DRAG: any = { mode: 'student', resolvedTarget: { highlight: { date: '2026-12-07', startMin: 615, durationMin: 30 } }, evaluation: { status: 'ready' } };
const w = window as any;
w.__LENS__ = { slots: [], lensCalls: [] };
w.__RESOLVE__ = createWeekGridDropResolver({ rangeStartMin: 480, rangeEndMin: 900 });

function Harness() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [accent, setAccent] = useState('#7c5cfa');
  const [lens, setLens] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  w.__CTRL__ = { setTheme, setAccent, setLens, setDragging, setSelected };
  return (
    <div className="app" data-theme={theme} style={{ ['--purple' as string]: accent }}>
      <main className="main">
        <div className="page">
          <SessionWeekGrid
            days={FIXTURE.days}
            events={FIXTURE.events}
            schoolStartMin={480}
            schoolEndMin={900}
            maxHeight="none"
            nowMin={10 * 60 + 40}
            isDragging={dragging}
            lensStartMin={lens}
            onLensStartChange={(start) => { w.__LENS__.lensCalls.push(start); setLens(start); }}
            selectedEventId={selected}
            onSelectedEventChange={setSelected}
            onSelectSlot={(slot) => w.__LENS__.slots.push(slot)}
            renderDayOverlay={(iso, start, hourPx) => (
              <>
                <SessionDragAvailabilityLayer map={MAP} dayIso={iso} rangeStartMin={start} hourHeightPx={hourPx} />
                <SessionStudentSlotHighlight dragState={DRAG} dayIso={iso} rangeStartMin={start} hourHeightPx={hourPx} />
              </>
            )}
          />
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
`;
  const harnessHtmlPath = path.join(root, 'lens-harness.html');
  const harnessHtml = `<!doctype html><html lang="en"><head><meta charset="UTF-8" /><title>Week Lens Harness</title></head>
<body><div id="root"></div><script type="module" src="/__session-week-lens-harness__.tsx"></script></body></html>`;

  await build({
    root,
    configFile: false,
    plugins: [
      {
        name: 'virtual-week-lens-harness',
        enforce: 'pre',
        resolveId(source) {
          if (source === harnessHtmlPath || source === '/lens-harness.html') return harnessHtmlPath;
          if (source === '/__session-week-lens-harness__.tsx' || source === harnessEntry) return harnessEntry;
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
      rollupOptions: { input: harnessHtmlPath },
      chunkSizeWarningLimit: 4000,
      reportCompressedSize: false,
    },
  });

  const env = { ...process.env, SLP_WEEK_LENS_TEST_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require('electron'), [path.join(root, 'tests', 'sessionWeekLens.electron.cjs')], { env });
  t.signal.addEventListener('abort', () => child.kill(), { once: true });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => child.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /all sessionWeekLens Electron checks passed/, out);
});
