// Standalone Electron harness test for SessionOccurrenceMove keyboard dialog,
// whole-bubble conflict-drop confirmation, Escape focus/card retention,
// exact logged/draft preflight, and atomic commit revalidation.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
    const friSlots = schedule.blankSlots();
    friSlots[schedule.slotOf(13 * 60)] = 'cat-math';
    friSlots[schedule.slotOf(13 * 60 + 15)] = 'cat-math';
    data.availability = [
      {
        id: 'av-s1',
        kind: 'student',
        grade: '',
        studentId: 's1',
        slots: schedule.blankSlots(),
        days: { fri: friSlots },
      },
    ];
    data.students = [
      {
        ...defaults.newStudent(),
        id: 's1',
        firstName: 'Maya',
        lastName: 'Sample',
        grade: '3',
        dateAdded: '2026-08-17',
      },
      {
        ...defaults.newStudent(),
        id: 's2',
        firstName: 'Owen',
        lastName: 'Tate',
        grade: '3',
        dateAdded: '2026-08-17',
      },
      {
        ...defaults.newStudent(),
        id: 's3',
        firstName: 'Nora',
        lastName: 'Vance',
        grade: '4',
        dateAdded: '2026-08-17',
      },
    ];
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
    skip: needsDisplay ? 'Electron integration requires a graphical session' : false,
  },
  async (t) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-occurrence-move-'));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

    const initialData = await buildSyntheticData();
    const harnessEntry = path.join(root, '__session-occurrence-move-harness__.tsx');
    const harnessHtmlPath = path.join(root, 'occurrence-move-harness.html');

    const harnessCode = `
import { useCallback, useEffect, useRef, useState } from 'react';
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

  const [cardOpen, setCardOpen] = useState(true);
  const [openMove, setOpenMove] = useState<{
    source: OccurrenceMoveSource;
    initialDestination?: OccurrenceMoveDestination | null;
    returnFocusTo?: HTMLElement | null;
  } | null>(null);

  const commitsRef = useRef<OccurrenceMoveCommitResult[]>([]);

  // Mirror SessionWeekGrid's calling-card Escape handler: closes the card ONLY when no modal dialog is open.
  useEffect(() => {
    if (!cardOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('dialog[open]')) return;
        e.preventDefault();
        setCardOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cardOpen]);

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
      {cardOpen && (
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
      )}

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

    const harnessHtml = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>SessionOccurrenceMove Harness</title></head>
  <body><div id="root"></div><script type="module" src="/__session-occurrence-move-harness__.tsx"></script></body>
</html>`;

    t.after(async () => {
      await rm(harnessEntry, { force: true });
      await rm(harnessHtmlPath, { force: true });
    });

    await writeFile(harnessEntry, harnessCode, 'utf8');
    await writeFile(harnessHtmlPath, harnessHtml, 'utf8');

    await build({
      root,
      base: './',
      plugins: [react()],
      logLevel: 'silent',
      build: {
        outDir: path.join(dir, 'dist'),
        emptyOutDir: true,
        rollupOptions: {
          input: harnessHtmlPath,
        },
      },
    });

    const electronBin = require('electron');
    const env = { ...process.env, SLP_OCCURRENCE_MOVE_TEST_DIR: dir };
    delete env.ELECTRON_RUN_AS_NODE;

    const child = spawn(electronBin, [path.join(root, 'tests', 'sessionOccurrenceMoveUi.electron.cjs')], {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    const code = await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', resolve);
    });

    assert.equal(code, 0, `Electron harness failed (exit ${code}):\n${stdout}\n${stderr}`);
  },
);
