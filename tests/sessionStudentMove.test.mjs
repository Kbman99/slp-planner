// Standalone Electron harness test for SessionStudentMove keyboard flow,
// exact-readiness guard, and composable pointer drag controller (mouse + touch).
import { test } from 'node:test';
import { electronSkip, runElectron } from './electronRunner.mjs';
import { moveMathBase } from './fixtures.mjs';
import { createTestLoader } from './viteLoader.mjs';

async function buildSyntheticData() {
  const loader = await createTestLoader();
  try {
    const { defaults, schedule } = await loader.loadLibs(['defaults', 'schedule']);
    const data = moveMathBase(defaults, schedule, { count: 4 });
    data.plannedSessions = [
      {
        ...defaults.newPlannedSession(),
        id: 'plan-thu-group',
        studentIds: ['s1', 's2'],
        start: 9 * 60,
        minutes: 30,
        date: '2026-12-03',
        everyWeeks: 1,
        weekdays: ['thu'],
        setting: 'Group',
      },
      {
        ...defaults.newPlannedSession(),
        id: 'plan-fri-join',
        studentIds: ['s3'],
        start: 10 * 60,
        minutes: 30,
        date: '2026-12-04',
        everyWeeks: 1,
        weekdays: ['fri'],
        setting: 'Individual',
      },
      {
        ...defaults.newPlannedSession(),
        id: 'plan-fri-logged',
        studentIds: ['s4'],
        start: 11 * 60,
        minutes: 30,
        date: '2026-12-04',
        everyWeeks: 1,
        weekdays: ['fri'],
        setting: 'Individual',
      },
    ];
    data.sessionLogs = [
      {
        ...defaults.newSessionLog(),
        id: 'log-fri-s4',
        date: '2026-12-11',
        startMinute: 11 * 60,
        studentId: 's4',
        attendance: 'Present',
        setting: 'Individual',
        minutes: 30,
        plannedOccurrence: { planId: 'plan-fri-logged', date: '2026-12-11', start: 11 * 60 },
      },
    ];
    return data;
  } finally {
    await loader.close();
  }
}

test(
  'SessionStudentMove keyboard flow, exact-readiness guard, and pointer drag controller work end-to-end in Electron',
  {
    timeout: 120_000,
    skip: electronSkip,
  },
  async (t) => {
    const initialData = await buildSyntheticData();

    const harnessCode = `
import { useCallback, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './src/styles.css';
import { effectivePlanStudentIds } from './src/lib/schedule';
import type { AppData } from './src/lib/types';
import {
  MoveStudentActionButton,
  SessionStudentDragHandle,
  SessionStudentDragPreview,
  SessionStudentMoveDialog,
  SessionStudentSlotHighlight,
  createWeekGridDropResolver,
  useSessionStudentDrag,
  type PendingMoveConfirmation,
  type StudentMoveCommitResult,
  type StudentMoveSource,
} from './src/components/SessionStudentMove';

const INITIAL_DATA: AppData = ${JSON.stringify(initialData)};

declare global {
  interface Window {
    __MOVE_HARNESS__: {
      commits: StudentMoveCommitResult[];
      cancels: number;
      normalClicks: number;
      cardClicks: number;
      slotClicks: number;
      getSummary: () => {
        commits: StudentMoveCommitResult[];
        thuParticipants: string[];
        thuTemplateIds: string[];
        friJoinParticipants: string[];
        logsCount: number;
        slotClicks: number;
      };
    };
  }
}

function Harness() {
  const [data, setDataState] = useState<AppData>(INITIAL_DATA);
  const latestRef = useRef(data);
  latestRef.current = data;

  const [openMove, setOpenMove] = useState<{
    source: StudentMoveSource;
    initialDestination?: PendingMoveConfirmation['initialDestination'] | null;
    returnFocusTo?: HTMLElement | null;
  } | null>(null);

  const metricsRef = useRef({
    commits: [] as StudentMoveCommitResult[],
    cancels: 0,
    normalClicks: 0,
    cardClicks: 0,
    slotClicks: 0,
  });

  const setData = useCallback((fn: (d: AppData) => AppData) => {
    const prev = latestRef.current;
    const next = fn(prev);
    if (next === prev) return false;
    latestRef.current = next;
    setDataState(next);
    return true;
  }, []);

  const resolveDestination = useMemo(
    () =>
      createWeekGridDropResolver({
        rangeStartMin: 8 * 60,
        rangeEndMin: 15 * 60,
        hourHeightPx: 96,
        slotMinutes: 15,
        resolveEventTarget: (eventId) => {
          if (eventId === 'ev-fri-join') {
            return {
              targetPlanId: 'plan-fri-join',
              targetDate: '2026-12-11',
              startMin: 10 * 60,
              durationMin: 30,
              label: 'Join Fri 12/11 · 10:00–10:30',
            };
          }
          return null;
        },
      }),
    [],
  );

  const drag = useSessionStudentDrag({
    data,
    asOf: '2026-12-10',
    resolveDestination,
    setData,
    onMoveCommitted: (res) => {
      metricsRef.current.commits.push(res);
    },
    onRequestConfirmation: (pending) => {
      setOpenMove({
        source: pending.source,
        initialDestination: pending.initialDestination,
        returnFocusTo: pending.returnFocusTo,
      });
    },
    onDragCancel: () => {
      metricsRef.current.cancels += 1;
    },
  });

  window.__MOVE_HARNESS__ = {
    get commits() {
      return metricsRef.current.commits;
    },
    get cancels() {
      return metricsRef.current.cancels;
    },
    get normalClicks() {
      return metricsRef.current.normalClicks;
    },
    get cardClicks() {
      return metricsRef.current.cardClicks;
    },
    get slotClicks() {
      return metricsRef.current.slotClicks;
    },
    getSummary: () => {
      const cur = latestRef.current;
      const thu = cur.plannedSessions.find((p) => p.id === 'plan-thu-group');
      const friJoin = cur.plannedSessions.find((p) => p.id === 'plan-fri-join');
      return {
        commits: metricsRef.current.commits,
        thuParticipants: thu ? effectivePlanStudentIds(cur, thu, '2026-12-10', '2026-12-10') : [],
        thuTemplateIds: thu ? thu.studentIds : [],
        friJoinParticipants: friJoin ? effectivePlanStudentIds(cur, friJoin, '2026-12-11', '2026-12-10') : [],
        logsCount: cur.sessionLogs.length,
        slotClicks: metricsRef.current.slotClicks,
      };
    },
  };

  const thuPlan = data.plannedSessions.find((p) => p.id === 'plan-thu-group')!;
  const thuIds = effectivePlanStudentIds(data, thuPlan, '2026-12-10', '2026-12-10');

  return (
    <div className="app" data-theme="light">
      <main className="main">
        <div className="page">
          <div style={{ display: 'flex', gap: '24px', alignItems: 'flex-start' }}>
            <section style={{ width: '320px' }}>
              <h2>Thu 12/10 · 9:00–9:30</h2>
              <ul style={{ listStyle: 'none', padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {thuIds.map((sid) => {
                  const source: StudentMoveSource = {
                    studentId: sid,
                    sourcePlanId: 'plan-thu-group',
                    sourceDate: '2026-12-10',
                  };
                  const student = data.students.find((s) => s.id === sid)!;
                  const bindProps = drag.getDragHandleProps(source);
                  return (
                    <li key={sid} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span onClick={() => { metricsRef.current.normalClicks += 1; }}>
                        <SessionStudentDragHandle
                          source={source}
                          studentName={student.firstName + ' ' + student.lastName}
                          bindProps={bindProps}
                        />
                      </span>
                      <span>{student.firstName} {student.lastName}</span>
                      <MoveStudentActionButton
                        data={data}
                        source={source}
                        onOpenMove={(src, triggerEl) => setOpenMove({ source: src, returnFocusTo: triggerEl })}
                      />
                    </li>
                  );
                })}
              </ul>
            </section>

            <div
              data-day-col="2026-12-11"
              onClick={() => { metricsRef.current.slotClicks += 1; }}
              style={{
                position: 'relative',
                width: '260px',
                height: '672px',
                border: '1px solid var(--line-strong)',
                background: 'var(--surface)',
              }}
            >
              <SessionStudentSlotHighlight
                dragState={drag.dragState}
                dayIso="2026-12-11"
                rangeStartMin={8 * 60}
                hourHeightPx={96}
              />
              <button
                type="button"
                data-event-id="ev-fri-join"
                onClick={(e) => {
                  e.stopPropagation();
                  metricsRef.current.cardClicks += 1;
                }}
                style={{
                  position: 'absolute',
                  top: '192px',
                  left: '8px',
                  right: '8px',
                  height: '48px',
                }}
              >
                10:00–10:30 · Nora V.
              </button>
            </div>
          </div>

          <SessionStudentDragPreview dragState={drag.dragState} />

          {openMove && (
            <SessionStudentMoveDialog
              data={data}
              source={openMove.source}
              initialDestination={openMove.initialDestination}
              returnFocusTo={openMove.returnFocusTo}
              asOf="2026-12-10"
              setData={setData}
              onMoved={(res) => {
                metricsRef.current.commits.push(res);
              }}
              onClose={() => setOpenMove(null)}
            />
          )}
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
`;

    await runElectron(t, 'sessionStudentMove', {
      envVar: 'SLP_STUDENT_MOVE_TEST_DIR',
      prefix: 'slp-student-move-',
      harness: { html: 'move-harness.html', title: 'SessionStudentMove Harness', code: harnessCode },
      match: /all sessionStudentMove Electron checks passed/,
    });
  },
);
