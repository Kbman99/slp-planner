// Standalone Electron harness test for SessionOccurrenceMove keyboard dialog,
// whole-bubble conflict-drop confirmation, Escape focus/card retention,
// exact logged/draft preflight, and atomic commit revalidation.
import { test } from 'node:test';
import { electronSkip, runElectron } from './electronRunner.mjs';
import { moveMathBase } from './fixtures.mjs';
import { createTestLoader } from './viteLoader.mjs';

async function buildSyntheticData() {
  const loader = await createTestLoader();
  try {
    const { defaults, schedule } = await loader.loadLibs(['defaults', 'schedule']);
    const data = moveMathBase(defaults, schedule, { count: 3 });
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
        id: 'plan-fri-logged',
        studentIds: ['s3'],
        start: 11 * 60,
        minutes: 30,
        date: '2026-12-04',
        everyWeeks: 1,
        weekdays: ['fri'],
        setting: 'Individual',
      },
      {
        ...defaults.newPlannedSession(),
        id: 'plan-tue-oneoff',
        studentIds: ['s3'],
        start: 10 * 60,
        minutes: 30,
        date: '2026-12-08',
        everyWeeks: 0,
        weekdays: [],
        setting: 'Individual',
      },
    ];
    data.sessionLogs = [
      {
        ...defaults.newSessionLog(),
        id: 'log-fri-s3',
        date: '2026-12-11',
        startMinute: 11 * 60,
        studentId: 's3',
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
  'SessionOccurrenceMove keyboard flow, conflict-drop confirmation, Escape retention, and commit revalidation work in Electron',
  {
    timeout: 120_000,
    skip: electronSkip,
  },
  async (t) => {
    const initialData = await buildSyntheticData();

    const harnessCode = `
import { useCallback, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './src/styles.css';
import { newSessionLog } from './src/lib/defaults';
import { effectivePlanStudentIds } from './src/lib/schedule';
import type { AppData, PlannedSession } from './src/lib/types';
import {
  MoveSessionActionButton,
  SessionOccurrenceMoveDialog,
  type OccurrenceMoveCommitResult,
  type OccurrenceMoveDestination,
  type OccurrenceMoveSource,
} from './src/components/SessionOccurrenceMove';

const INITIAL_DATA: AppData = ${JSON.stringify(initialData)};

declare global {
  interface Window {
    __OCCURRENCE_HARNESS__: {
      commits: OccurrenceMoveCommitResult[];
      injectRaceLog: (planId: string, date: string) => void;
      getSummary: () => {
        commits: OccurrenceMoveCommitResult[];
        thuParticipants: string[];
        thuTemplateIds: string[];
        createdOneOff: PlannedSession | null;
      };
    };
  }
}

function Harness() {
  const [data, setDataState] = useState<AppData>(INITIAL_DATA);
  const latestRef = useRef(data);
  latestRef.current = data;

  const [openMove, setOpenMove] = useState<{
    source: OccurrenceMoveSource;
    initialDestination?: OccurrenceMoveDestination | null;
    returnFocusTo?: HTMLElement | null;
  } | null>(null);

  const commitsRef = useRef<OccurrenceMoveCommitResult[]>([]);

  const setData = useCallback((fn: (d: AppData) => AppData) => {
    const prev = latestRef.current;
    const next = fn(prev);
    if (next === prev) return false;
    latestRef.current = next;
    setDataState(next);
    return true;
  }, []);

  window.__OCCURRENCE_HARNESS__ = {
    get commits() {
      return commitsRef.current;
    },
    injectRaceLog(planId: string, date: string) {
      // Mutate only the latest store ref (simulating a concurrent write before React re-renders the dialog).
      const prev = latestRef.current;
      latestRef.current = {
        ...prev,
        sessionLogs: [
          ...prev.sessionLogs,
          {
            ...newSessionLog(),
            id: 'log-race-' + planId,
            date,
            startMinute: 10 * 60,
            studentId: 's3',
            attendance: 'Present',
            setting: 'Individual',
            minutes: 30,
            plannedOccurrence: { planId, date, start: 10 * 60 },
          },
        ],
      };
    },
    getSummary() {
      const cur = latestRef.current;
      const thuPlan = cur.plannedSessions.find((p) => p.id === 'plan-thu-group');
      const created = cur.plannedSessions.find((p) => p.everyWeeks === 0 && p.date === '2026-12-11') ?? null;
      return {
        commits: commitsRef.current,
        thuParticipants: thuPlan ? effectivePlanStudentIds(cur, thuPlan, '2026-12-10', '2026-12-10') : [],
        thuTemplateIds: thuPlan?.studentIds ?? [],
        createdOneOff: created,
      };
    },
  };

  return (
    <div className="app" style={{ padding: 20 }}>
      <section data-calling-card="open" aria-label="Session details card">
        <MoveSessionActionButton
          data={data}
          source={{ sourcePlanId: 'plan-thu-group', sourceDate: '2026-12-10' }}
          onOpenMove={(source, triggerEl) => setOpenMove({ source, returnFocusTo: triggerEl })}
        />
        <MoveSessionActionButton
          data={data}
          source={{ sourcePlanId: 'plan-fri-logged', sourceDate: '2026-12-11' }}
          label="Move logged…"
          onOpenMove={(source, triggerEl) => setOpenMove({ source, returnFocusTo: triggerEl })}
        />
        <MoveSessionActionButton
          data={data}
          source={{ sourcePlanId: 'plan-tue-oneoff', sourceDate: '2026-12-08' }}
          label="Move one-off…"
          onOpenMove={(source, triggerEl) => setOpenMove({ source, returnFocusTo: triggerEl })}
        />
        <button
          type="button"
          className="btn btn-small"
          data-open-conflict-drop=""
          onClick={(e) =>
            setOpenMove({
              source: { sourcePlanId: 'plan-thu-group', sourceDate: '2026-12-10' },
              initialDestination: { date: '2026-12-11', start: 13 * 60, minutes: 30 },
              returnFocusTo: e.currentTarget,
            })
          }
        >
          Simulate conflict drop
        </button>
      </section>

      {openMove && (
        <SessionOccurrenceMoveDialog
          data={data}
          source={openMove.source}
          initialDestination={openMove.initialDestination}
          returnFocusTo={openMove.returnFocusTo}
          asOf="2026-12-10"
          setData={setData}
          onMoved={(res) => {
            commitsRef.current.push(res);
          }}
          onClose={() => setOpenMove(null)}
        />
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
`;

    await runElectron(t, 'sessionOccurrenceMoveUi', {
      envVar: 'SLP_OCCURRENCE_MOVE_TEST_DIR',
      prefix: 'slp-occurrence-move-',
      harness: { html: 'occurrence-move-harness.html', title: 'SessionOccurrenceMove Harness', code: harnessCode },
      match: null,
    });
  },
);
