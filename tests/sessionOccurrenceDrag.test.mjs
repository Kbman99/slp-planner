// Standalone Electron harness test for unified single-student + whole-occurrence
// pointer drag controller, source slot offset preservation, same-source card ignoring,
// occupied merge blocking, blank-drop overlap confirmation, availability overlay adapter,
// Undo, Escape/pointercancel/click suppression, and multi-member exact clinical guards.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('..', import.meta.url));
const needsDisplay = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

async function buildSyntheticData() {
  const loader = await createTestLoader();
  try {
    const { defaults, schedule } = await loader.loadLibs(['defaults', 'schedule']);
    const data = defaults.emptyData();
    data.settings.schoolDay = { start: 8 * 60, end: 15 * 60 };
    data.settings.tracker = {
      ...data.settings.tracker,
      firstMonday: '2026-08-17',
      lastDay: '2027-05-28',
      indirectWeeks: [],
      noSchoolWeeks: [],
      noSchoolDays: ['2026-12-09'],
    };
    data.availabilityCategories = [{ id: 'cat-math', name: 'Math', color: '#4c8fd6' }];
    const basePainted = schedule.blankSlots();
    basePainted[schedule.slotOf(14 * 60 + 30)] = 'cat-math';
    const s2FriSlots = schedule.blankSlots();
    // Owen (s2) has Math 13:00–13:45 on Fri -> whole-occurrence blank drop at 13:00 hits override confirmation.
    s2FriSlots[schedule.slotOf(13 * 60)] = 'cat-math';
    s2FriSlots[schedule.slotOf(13 * 60 + 15)] = 'cat-math';
    s2FriSlots[schedule.slotOf(13 * 60 + 30)] = 'cat-math';
    data.availability = [
      { id: 'av-s1', kind: 'student', grade: '', studentId: 's1', slots: basePainted, days: {} },
      { id: 'av-s2', kind: 'student', grade: '', studentId: 's2', slots: schedule.blankSlots(), days: { fri: s2FriSlots } },
      { id: 'av-s3', kind: 'student', grade: '', studentId: 's3', slots: basePainted, days: {} },
      { id: 'av-s4', kind: 'student', grade: '', studentId: 's4', slots: basePainted, days: {} },
    ];
    data.students = [
      {
        ...defaults.newStudent(),
        id: 's1',
        firstName: 'Maya',
        lastName: 'Sample',
        grade: '3',
        enrolled: true,
        dateAdded: '2026-08-17',
        perPeriod: 'Weekly',
        sessionsPerPeriod: 2,
        serviceMinutes: 45,
      },
      {
        ...defaults.newStudent(),
        id: 's2',
        firstName: 'Owen',
        lastName: 'Tate',
        grade: '3',
        enrolled: true,
        dateAdded: '2026-08-17',
        perPeriod: 'Weekly',
        sessionsPerPeriod: 2,
        serviceMinutes: 45,
      },
      {
        ...defaults.newStudent(),
        id: 's3',
        firstName: 'Nora',
        lastName: 'Vance',
        grade: '4',
        enrolled: true,
        dateAdded: '2026-08-17',
        perPeriod: 'Weekly',
        sessionsPerPeriod: 1,
        serviceMinutes: 30,
      },
      {
        ...defaults.newStudent(),
        id: 's4',
        firstName: 'Leo',
        lastName: 'Park',
        grade: '4',
        enrolled: true,
        dateAdded: '2026-08-17',
        perPeriod: 'Weekly',
        sessionsPerPeriod: 1,
        serviceMinutes: 30,
      },
    ];
    data.plannedSessions = [
      // 45-min repeating group on Thu 9:00–9:45 (s1 & s2)
      {
        ...defaults.newPlannedSession(),
        id: 'plan-thu-group',
        studentIds: ['s1', 's2'],
        start: 9 * 60,
        minutes: 45,
        date: '2026-12-03',
        everyWeeks: 1,
        weekdays: ['thu'],
        setting: 'Group',
      },
      // 30-min dated one-off on Fri 10:00–10:30 (s3) — also serves as occupied drop target + in-place one-off move test
      {
        ...defaults.newPlannedSession(),
        id: 'plan-fri-oneoff',
        studentIds: ['s3'],
        start: 10 * 60,
        minutes: 30,
        date: '2026-12-11',
        everyWeeks: 0,
        weekdays: [],
        setting: 'Individual',
      },
      // Partially logged group on Thu 12:00–12:30 (s1 logged for exact occurrence, s2 unlogged)
      {
        ...defaults.newPlannedSession(),
        id: 'plan-partial-log',
        studentIds: ['s1', 's2'],
        start: 12 * 60,
        minutes: 30,
        date: '2026-12-03',
        everyWeeks: 1,
        weekdays: ['thu'],
        setting: 'Group',
      },
      // Active-draft group on Thu 13:00–13:30 (s2 drafted for exact occurrence)
      {
        ...defaults.newPlannedSession(),
        id: 'plan-partial-draft',
        studentIds: ['s1', 's2'],
        start: 13 * 60,
        minutes: 30,
        date: '2026-12-03',
        everyWeeks: 1,
        weekdays: ['thu'],
        setting: 'Group',
      },
      // Group on Thu 14:00–14:30 with ONLY an unlinked same-day log for s4 (must remain movable!)
      {
        ...defaults.newPlannedSession(),
        id: 'plan-unlinked',
        studentIds: ['s4'],
        start: 14 * 60,
        minutes: 30,
        date: '2026-12-03',
        everyWeeks: 1,
        weekdays: ['thu'],
        setting: 'Individual',
      },
    ];
    data.sessionLogs = [
      {
        ...defaults.newSessionLog(),
        id: 'log-partial-s1',
        date: '2026-12-10',
        studentId: 's1',
        attendance: 'Present',
        setting: 'Group',
        minutes: 30,
        plannedOccurrence: { planId: 'plan-partial-log', date: '2026-12-10', start: 12 * 60 },
      },
      {
        ...defaults.newSessionLog(),
        id: 'log-unlinked-s4',
        date: '2026-12-10',
        studentId: 's4',
        attendance: 'Present',
        setting: 'Individual',
        minutes: 20,
      },
    ];
    data.sessionDrafts = [
      {
        id: 'draft-partial-s2',
        kind: 'planned',
        updatedAt: '2026-12-10T18:00:00.000Z',
        draft: {
          mode: 'log',
          date: '2026-12-10',
          setting: 'Group',
          originalIds: [],
          plannedOccurrence: { planId: 'plan-partial-draft', date: '2026-12-10', start: 13 * 60 },
          entries: [
            {
              studentId: 's2',
              attendance: 'Present',
              minutes: 30,
              note: '',
              trials: {},
              goalIds: [],
              supports: [],
            },
          ],
        },
      },
    ];
    return data;
  } finally {
    await loader.close();
  }
}

test(
  'Unified student + whole-occurrence pointer drag controller works end-to-end in Electron',
  { skip: needsDisplay ? 'No graphical display in headless Linux environment' : false },
  async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'slp-occ-drag-'));
    try {
      const syntheticData = await buildSyntheticData();

      const harnessEntry = `
import React, { useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './src/styles.css';
import './src/components/SessionWeekGrid.css';
import { effectivePlanStudentIds, plansOn } from './src/lib/schedule';
import {
  SessionDragAvailabilityLegend,
  createDragAvailabilityDayOverlayRenderer,
  useDragAvailabilityMap,
} from './src/components/SessionDragAvailabilityLayer';
import {
  SessionStudentDragHandle,
  SessionStudentDragPreview,
  SessionStudentSlotHighlight,
  createWeekGridDropResolver,
  useSessionStudentDrag,
} from './src/components/SessionStudentMove';

const INITIAL_DATA = ${JSON.stringify(syntheticData)};
const DAYS = ['2026-12-10', '2026-12-11'];
const HOUR_PX = 72;
const RANGE_START = 8 * 60;
const RANGE_END = 15 * 60;

function Harness() {
  const [data, setDataState] = useState(INITIAL_DATA);
  const [undoStack, setUndoStack] = useState([]);
  const [detailOpens, setDetailOpens] = useState(0);
  const [occCommits, setOccCommits] = useState([]);
  const [studentCommits, setStudentCommits] = useState([]);
  const [occConfirmations, setOccConfirmations] = useState([]);
  const [occBlocked, setOccBlocked] = useState([]);
  const [cancels, setCancels] = useState(0);

  const dataRef = useRef(data);
  dataRef.current = data;

  const setData = (fn, undoLabel) => {
    const prev = dataRef.current;
    const next = fn(prev);
    if (next === prev) return false;
    dataRef.current = next;
    setDataState(next);
    setUndoStack((u) => [...u, { prev, undoLabel }]);
    return true;
  };

  const undoLast = () => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const last = u[u.length - 1];
      dataRef.current = last.prev;
      setDataState(last.prev);
      return u.slice(0, -1);
    });
  };

  const cardsByDay = useMemo(() => {
    const out = {};
    for (const iso of DAYS) {
      out[iso] = plansOn(data, iso, '2026-12-10').map((plan) => ({
        eventId: 'ev:' + plan.id + ':' + iso,
        plan,
        iso,
        participantIds: effectivePlanStudentIds(data, plan, iso, '2026-12-10'),
      }));
    }
    return out;
  }, [data]);

  const cardByEventId = useMemo(() => {
    const m = new Map();
    for (const iso of DAYS) {
      for (const c of cardsByDay[iso]) m.set(c.eventId, c);
    }
    return m;
  }, [cardsByDay]);

  const resolveDestination = useMemo(
    () =>
      createWeekGridDropResolver({
        rangeStartMin: RANGE_START,
        rangeEndMin: RANGE_END,
        hourHeightPx: HOUR_PX,
        slotMinutes: 15,
        resolveEventTarget: (eventId) => {
          const card = cardByEventId.get(eventId);
          if (!card) return null;
          return {
            targetPlanId: card.plan.id,
            targetDate: card.iso,
            startMin: card.plan.start,
            durationMin: card.plan.minutes,
          };
        },
        getSourceDurationMin: (src) => data.plannedSessions.find((p) => p.id === src.sourcePlanId)?.minutes ?? 30,
      }),
    [cardByEventId, data.plannedSessions],
  );

  const drag = useSessionStudentDrag({
    data,
    resolveDestination,
    asOf: '2026-12-10',
    setData,
    onMoveCommitted: (res, req) => setStudentCommits((c) => [...c, { res, req }]),
    onOccurrenceMoveCommitted: (res, req) => setOccCommits((c) => [...c, { res, req }]),
    onRequestOccurrenceConfirmation: ({ source, initialDestination, reason, evaluation }) => {
      setOccConfirmations((p) => [...p, { source, initialDestination, reason, evaluation }]);
    },
    onOccurrenceMoveBlocked: (ev, req) => setOccBlocked((b) => [...b, { ev, req }]),
    onDragCancel: () => setCancels((n) => n + 1),
  });

  // Track referential stability of activeDragSource across pointermove renders!
  const stabilityRef = useRef({ lastSource: null, changesDuringDrag: 0, wasDragging: false });
  if (drag.isDragging) {
    if (!stabilityRef.current.wasDragging) {
      stabilityRef.current.wasDragging = true;
      stabilityRef.current.lastSource = drag.activeDragSource;
      stabilityRef.current.changesDuringDrag = 0;
    } else if (stabilityRef.current.lastSource !== drag.activeDragSource) {
      stabilityRef.current.changesDuringDrag += 1;
      stabilityRef.current.lastSource = drag.activeDragSource;
    }
  } else {
    stabilityRef.current.wasDragging = false;
    stabilityRef.current.lastSource = null;
  }

  const availabilityMap = useDragAvailabilityMap({
    data,
    source: drag.activeDragSource,
    dayIsos: DAYS,
    rangeStartMin: RANGE_START,
    rangeEndMin: RANGE_END,
    asOf: '2026-12-10',
  });

  const renderDayOverlay = useMemo(
    () =>
      createDragAvailabilityDayOverlayRenderer(availabilityMap, {
        activeSlot: drag.hoveredSlot,
        rangeEndMin: RANGE_END,
        renderForegroundOverlay: (dayIso, rangeStartMin, hourHeightPx) => (
          <SessionStudentSlotHighlight
            dragState={drag.dragState}
            dayIso={dayIso}
            rangeStartMin={rangeStartMin}
            hourHeightPx={hourHeightPx}
          />
        ),
      }),
    [availabilityMap, drag.hoveredSlot, drag.dragState],
  );

  window.__OCC_HARNESS__ = {
    undoLast,
    getState: () => ({
      detailOpens,
      occCommitsCount: occCommits.length,
      lastOccCommit: occCommits[occCommits.length - 1] ?? null,
      studentCommitsCount: studentCommits.length,
      occConfirmationsCount: occConfirmations.length,
      lastOccConfirmation: occConfirmations[occConfirmations.length - 1] ?? null,
      occBlockedCount: occBlocked.length,
      lastOccBlocked: occBlocked[occBlocked.length - 1] ?? null,
      cancels,
      undoCount: undoStack.length,
      sourceChangesDuringDrag: stabilityRef.current.changesDuringDrag,
      hasAvailabilityMap: Boolean(availabilityMap),
      dropTargetEventId: drag.dropTargetEventId,
      dropTargetTone: drag.dropTargetTone,
      dragMode: drag.dragMode,
      hoveredSlot: drag.hoveredSlot,
      thuGroupParticipants: effectivePlanStudentIds(
        data,
        data.plannedSessions.find((p) => p.id === 'plan-thu-group'),
        '2026-12-10',
        '2026-12-10',
      ),
      thuGroupTemplate: data.plannedSessions.find((p) => p.id === 'plan-thu-group')?.studentIds ?? [],
      friOneOffPlan: data.plannedSessions.find((p) => p.id === 'plan-fri-oneoff') ?? null,
      allPlans: data.plannedSessions.map((p) => ({
        id: p.id,
        date: p.date,
        start: p.start,
        minutes: p.minutes,
        everyWeeks: p.everyWeeks,
        studentIds: p.studentIds,
      })),
    }),
  };

  return (
    <div style={{ padding: 12, fontFamily: 'sans-serif' }}>
      <SessionDragAvailabilityLegend map={availabilityMap} hoveredSlot={drag.hoveredSlot} />
      <div
        className="swg-body"
        data-range-start-min={RANGE_START}
        data-range-end-min={RANGE_END}
        data-hour-height-px={HOUR_PX}
        style={{ display: 'flex', gap: 16, marginTop: 8 }}
      >
        {DAYS.map((iso) => (
          <div
            key={iso}
            data-day-col={iso}
            style={{
              position: 'relative',
              width: 300,
              height: ((RANGE_END - RANGE_START) / 60) * HOUR_PX,
              border: '1px solid #cbd5e1',
              background: '#fff',
            }}
          >
            {renderDayOverlay(iso, RANGE_START, HOUR_PX)}
            {cardsByDay[iso].map((card) => {
              const topPx = ((card.plan.start - RANGE_START) / 60) * HOUR_PX;
              const heightPx = Math.max(26, (card.plan.minutes / 60) * HOUR_PX);
              const occBind = drag.getOccurrenceDragHandleProps(
                { sourcePlanId: card.plan.id, sourceDate: iso },
                { eventId: card.eventId, durationMin: card.plan.minutes },
              );
              const isDropTarget = drag.dropTargetEventId === card.eventId;
              return (
                <button
                  key={card.eventId}
                  type="button"
                  className="swg-event"
                  data-event-id={card.eventId}
                  data-start-min={card.plan.start}
                  data-drop-tone={isDropTarget ? (drag.dropTargetTone ?? '') : ''}
                  style={{
                    position: 'absolute',
                    top: topPx,
                    left: 4,
                    right: 4,
                    height: heightPx,
                    zIndex: 4,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    padding: 4,
                    border: '1px solid #64748b',
                    background: '#f8fafc',
                  }}
                  onClick={() => {
                    if (drag.wasRecentlyDragged()) return;
                    setDetailOpens((n) => n + 1);
                  }}
                >
                  <span
                    role="presentation"
                    className="swg-session-drag-trigger"
                    data-session-drag-handle="true"
                    {...occBind}
                  >
                    Grip {card.plan.id}
                    {card.plan.id === 'plan-thu-group' && card.participantIds[0] && (
                      <SessionStudentDragHandle
                        source={{ studentId: card.participantIds[0], sourcePlanId: card.plan.id, sourceDate: iso }}
                        studentName={card.participantIds[0]}
                        bindProps={drag.getDragHandleProps(
                          { studentId: card.participantIds[0], sourcePlanId: card.plan.id, sourceDate: iso },
                          { studentName: 'Nested ' + card.participantIds[0], eventId: card.eventId },
                        )}
                        className="nested-participant-grip"
                      />
                    )}
                  </span>
                  <span style={{ display: 'inline-flex', gap: 4 }}>
                    {card.participantIds.map((sid) => (
                      <SessionStudentDragHandle
                        key={sid}
                        source={{ studentId: sid, sourcePlanId: card.plan.id, sourceDate: iso }}
                        studentName={sid}
                        bindProps={drag.getDragHandleProps(
                          { studentId: sid, sourcePlanId: card.plan.id, sourceDate: iso },
                          { studentName: sid, eventId: card.eventId },
                        )}
                      />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <SessionStudentDragPreview dragState={drag.dragState} availabilityMap={availabilityMap} />
    </div>
  );
}

createRoot(document.getElementById('root')).render(<Harness />);
`;

      const harnessHtml = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>SessionOccurrenceDrag Harness</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/virtual-occ-harness.tsx"></script>
  </body>
</html>`;

      const virtualEntryPlugin = {
        name: 'virtual-occ-harness',
        resolveId(id) {
          if (id === '/virtual-occ-harness.tsx' || id.endsWith('virtual-occ-harness.tsx')) {
            return path.join(root, 'virtual-occ-harness.tsx');
          }
          if (id.endsWith('occ-harness.html')) {
            return path.join(root, 'occ-harness.html');
          }
          return null;
        },
        load(id) {
          if (id.endsWith('virtual-occ-harness.tsx')) return harnessEntry;
          if (id.endsWith('occ-harness.html')) return harnessHtml;
          return null;
        },
      };

      await build({
        root,
        base: './',
        logLevel: 'error',
        plugins: [virtualEntryPlugin, react()],
        build: {
          outDir: path.join(tmpDir, 'dist'),
          emptyOutDir: true,
          rollupOptions: {
            input: path.join(root, 'occ-harness.html'),
          },
        },
      });

      const env = { ...process.env, SLP_OCC_DRAG_TEST_DIR: tmpDir };
      delete env.ELECTRON_RUN_AS_NODE;

      const child = spawn(require('electron'), [path.join(root, 'tests', 'sessionOccurrenceDrag.electron.cjs')], { env });
      let out = '';
      child.stdout.on('data', (d) => {
        out += d.toString();
      });
      child.stderr.on('data', (d) => {
        out += d.toString();
      });
      const code = await new Promise((resolve) => child.on('close', resolve));
      assert.equal(code, 0, `Electron harness failed (exit ${code}):\n${out}`);
      assert.match(out, /all sessionOccurrenceDrag Electron checks passed/, out);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  },
);
