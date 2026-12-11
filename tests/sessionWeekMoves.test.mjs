// Synthetic Windows/desktop Electron integration test for live Sessions Week student moves:
// direct card drag handles, 15-min snap, repeating-series isolation across weeks, 1-click Undo,
// dense card details roster drag (with details pass-through), keyboard precise move & explicit join,
// blocked logged/draft source & target (no date-only inference), Escape cancellation & no click-through,
// Availability Calendar parity, and 1000x640 light/dark + custom accent layout.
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

const root = fileURLToPath(new URL('..', import.meta.url));
const needsDisplay = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

async function fixture() {
  const loader = await createTestLoader();
  try {
    const { defaults, dates, schedule } = await loader.loadLibs(['defaults', 'dates', 'schedule']);
    const data = defaults.emptyData();
    const now = dates.today();
    const monday = dates.toISO(dates.mondayOf(now));
    const tue = dates.addDaysISO(monday, 1);
    const wed = dates.addDaysISO(monday, 2);
    const thu = dates.addDaysISO(monday, 3);
    const fri = dates.addDaysISO(monday, 4);
    const nextMon = dates.addDaysISO(monday, 7);

    data.settings.tutorialSeen = true;
    data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
    data.settings.schoolDay = { start: 8 * 60, end: 15 * 60 };
    data.settings.tracker = {
      ...data.settings.tracker,
      firstMonday: dates.addDaysISO(monday, -56),
      lastDay: dates.addDaysISO(monday, 140),
      indirectWeeks: [],
      noSchoolWeeks: [],
      noSchoolDays: [],
    };

    const mkStudent = (id, firstName, lastName, grade) => ({
      ...defaults.newStudent(),
      id,
      firstName,
      lastName,
      grade,
      enrolled: true,
      dateAdded: data.settings.tracker.firstMonday,
      perPeriod: 'Weekly',
      sessionsPerPeriod: 2,
      serviceMinutes: 30,
    });

    data.students = [
      mkStudent('s1', 'Maya', 'Lopez', '3rd'),
      mkStudent('s2', 'Owen', 'Torres', '3rd'),
      mkStudent('s3', 'Nora', 'Kim', '4th'),
      mkStudent('s4', 'Liam', 'Brooks', '4th'),
      mkStudent('s5', 'Priya', 'Nair', '5th'),
      mkStudent('s6', 'Eli', 'Park', '5th'),
    ];
    const fridaySlots = schedule.blankSlots();
    fridaySlots[schedule.slotOf(8 * 60)] = 'test-lunch';
    data.availabilityCategories = [{ id: 'test-lunch', name: 'Lunch', color: '#4c8fd6' }];
    data.availability = [{
      id: 'test-grade-availability', kind: 'grade', grade: '3rd', studentId: '',
      slots: schedule.blankSlots(), days: { fri: fridaySlots },
    }];
    data.goals = data.students.map((s, i) => ({
      ...defaults.newGoal(),
      id: `g${i + 1}`,
      studentId: s.id,
      goal: 'Goal 1',
      nickname: 'Articulation',
      start: data.settings.tracker.firstMonday,
      status: 'Active',
    }));

    data.plannedSessions = [
      // 1. Repeating Mon 9:00-9:30 group (s1, s2): uncrowded card with direct inline drag handles.
      {
        ...defaults.newPlannedSession(),
        id: 'p-repeat',
        studentIds: ['s1', 's2'],
        start: 9 * 60,
        minutes: 30,
        date: monday,
        everyWeeks: 1,
        weekdays: ['mon'],
        setting: 'Group',
      },
      // 2. Dense 5-student Wed 9:00-9:30 group: exposes all 5 handles in details roster.
      {
        ...defaults.newPlannedSession(),
        id: 'p-dense',
        studentIds: ['s1', 's2', 's3', 's5', 's6'],
        start: 9 * 60,
        minutes: 30,
        date: wed,
        everyWeeks: 0,
        weekdays: [],
        setting: 'Group',
      },
      // 3. Clean joinable Thu 11:00-11:30 repeating session (s3).
      {
        ...defaults.newPlannedSession(),
        id: 'p-thu-join',
        studentIds: ['s3'],
        start: 11 * 60,
        minutes: 30,
        date: thu,
        everyWeeks: 1,
        weekdays: ['thu'],
        setting: 'Individual',
      },
      // 4. Logged read-only Thu 13:00-13:30 session (s4): cannot be joined.
      {
        ...defaults.newPlannedSession(),
        id: 'p-thu-logged',
        studentIds: ['s4'],
        start: 13 * 60,
        minutes: 30,
        date: thu,
        everyWeeks: 0,
        weekdays: [],
        setting: 'Individual',
      },
      // 5. Partial Fri 9:00-9:45 group: s4 logged, s5 active draft, s6 unlogged (with unlinked same-day log).
      {
        ...defaults.newPlannedSession(),
        id: 'p-partial',
        studentIds: ['s4', 's5', 's6'],
        start: 9 * 60,
        minutes: 45,
        date: fri,
        everyWeeks: 0,
        weekdays: [],
        setting: 'Group',
      },
    ];

    data.sessionLogs = [
      {
        ...defaults.newSessionLog(),
        id: 'log-wed-unlinked',
        date: wed,
        startMinute: 10 * 60 + 30,
        studentId: 's4',
        attendance: 'Present',
        setting: 'Individual',
        minutes: 30,
      },
      // Exact-occurrence log on p-thu-logged (makes target read-only).
      {
        ...defaults.newSessionLog(),
        id: 'log-thu-ro',
        date: thu,
        startMinute: 13 * 60,
        studentId: 's4',
        attendance: 'Present',
        setting: 'Individual',
        minutes: 30,
        plannedOccurrence: { planId: 'p-thu-logged', date: thu, start: 13 * 60 },
      },
      // Exact-occurrence log on p-partial for s4 only.
      {
        ...defaults.newSessionLog(),
        id: 'log-fri-s4',
        date: fri,
        startMinute: 9 * 60,
        studentId: 's4',
        attendance: 'Present',
        setting: 'Group',
        minutes: 45,
        plannedOccurrence: { planId: 'p-partial', date: fri, start: 9 * 60 },
      },
      // Unlinked legacy log on fri for s6 (no plannedOccurrence): must NOT block moving s6!
      {
        ...defaults.newSessionLog(),
        id: 'log-fri-s6-unlinked',
        date: fri,
        studentId: 's6',
        attendance: 'Present',
        setting: 'Individual',
        minutes: 15,
      },
    ];

    data.sessionDrafts = [
      // Exact-occurrence active draft on p-partial for s5 only.
      {
        id: 'draft-fri-s5',
        updatedAt: new Date().toISOString(),
        draft: {
          date: fri,
          startMinute: 9 * 60,
          setting: 'Group',
          minutes: 45,
          groupNotes: '',
          originalIds: [],
          plannedOccurrence: { planId: 'p-partial', date: fri, start: 9 * 60 },
          entries: [
            {
              studentId: 's5',
              attendance: 'Present',
              goals: [],
              notes: 'In progress',
              billed: false,
            },
          ],
        },
      },
    ];

    return { data, meta: { monday, tue, wed, thu, fri, nextMon } };
  } finally {
    await loader.close();
  }
}

test(
  'Sessions Week live moves: student and whole-session drag, shading, Undo, keyboard moves, and Availability parity',
  { skip: needsDisplay && 'no display server', timeout: 120_000 },
  async (t) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-week-moves-'));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

    const { data, meta } = await fixture();
    await writeFile(path.join(dir, 'data.json'), JSON.stringify(data));
    await writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta));

    await build({
      root,
      configFile: false,
      base: './',
      plugins: [react()],
      logLevel: 'error',
      build: { outDir: path.join(dir, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 2000, reportCompressedSize: false },
    });

    const electron = createRequire(import.meta.url)('electron');
    const env = { ...process.env, SLP_WEEK_MOVES_DIR: dir };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(electron, [path.join(root, 'tests', 'sessionWeekMoves.electron.cjs')], { env });
    t.signal.addEventListener('abort', () => child.kill(), { once: true });
    let out = '';
    child.stdout.on('data', (b) => (out += b));
    child.stderr.on('data', (b) => (out += b));
    const code = await new Promise((resolve, reject) => child.on('error', reject).on('close', resolve));
    assert.equal(code, 0, `Electron live move test failed:\n${out}`);
    assert.match(out, /all live Sessions Week move Electron checks passed/, out);
  },
);
