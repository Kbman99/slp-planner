// Regression and parity tests for src/components/LogSession.tsx derivations and rendering.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';
import reactPlugin from '@vitejs/plugin-react';
import { buildTestData } from '../scripts/testData.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let server, defaults, dates, schoolDays, schedule, tracker, sessionNext, navMod, dialogMod, logMod;

before(async () => {
  globalThis.__TEST_LOG_SESSION_STORE__ = {
    data: null,
    setData: () => {},
    add: () => {},
    patch: () => {},
  };
  server = await createServer({
    configFile: false,
    plugins: [
      reactPlugin(),
      {
        name: 'test-mock-log-session-store',
        enforce: 'pre',
        resolveId(source, importer) {
          if (source === '../lib/store' && importer?.includes('LogSession')) return '\0test-log-session-store';
          return null;
        },
        load(id) {
          if (id === '\0test-log-session-store') {
            return `export function useStore() { return globalThis.__TEST_LOG_SESSION_STORE__; }\n`;
          }
          return null;
        },
      },
    ],
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
  });
  [defaults, dates, schoolDays, schedule, tracker, sessionNext, navMod, dialogMod, logMod] = await Promise.all([
    server.ssrLoadModule('/src/lib/defaults.ts'),
    server.ssrLoadModule('/src/lib/dates.ts'),
    server.ssrLoadModule('/src/lib/schoolDays.ts'),
    server.ssrLoadModule('/src/lib/schedule.ts'),
    server.ssrLoadModule('/src/lib/tracker.ts'),
    server.ssrLoadModule('/src/lib/sessionNext.ts'),
    server.ssrLoadModule('/src/lib/nav.tsx'),
    server.ssrLoadModule('/src/components/Dialog.tsx'),
    server.ssrLoadModule('/src/components/LogSession.tsx'),
  ]);
});

after(async () => {
  delete globalThis.__TEST_LOG_SESSION_STORE__;
  await server.close();
});

function referenceLastSession(sessionLogs, studentId, excludeLogId, date) {
  if (studentId == null) return null;
  const prior = sessionLogs
    .filter(
      (l) =>
        l.studentId === studentId &&
        l.id !== excludeLogId &&
        (!date || !l.date || l.date <= date),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  return prior[0] ?? null;
}

test('findLastSession preserves same-day id order, date cutoffs, undated fallback, and edited log exclusion', () => {
  const mk = (id, studentId, date, notes = '') => ({
    ...defaults.newSessionLog(),
    id,
    studentId,
    date,
    notes,
  });

  const logs = [
    mk('log-a', 's1', '2026-12-10', 'first same-day'),
    mk('log-c', 's1', '2026-12-10', 'highest id same-day'),
    mk('log-b', 's1', '2026-12-10', 'middle same-day'),
    mk('log-prev', 's1', '2026-12-08', 'prior day'),
    mk('log-future', 's1', '2026-12-15', 'future day'),
    mk('log-undated', 's1', '', 'legacy undated'),
    mk('log-other', 's2', '2026-12-10', 'other student'),
    mk('log-only-undated', 's3', '', 'only undated'),
    mk('log-s3-future', 's3', '2026-12-20', 's3 future'),
  ];

  const index = logMod.createSessionLogIndex(logs);

  // Same-day tie-breaker chooses highest localeCompare id
  assert.equal(logMod.findLastSession(index, 's1', null, '2026-12-10')?.id, 'log-c');
  // Editing the highest same-day id falls back to the next same-day id
  assert.equal(logMod.findLastSession(index, 's1', 'log-c', '2026-12-10')?.id, 'log-b');
  // Editing a lower same-day id still shows the highest same-day id
  assert.equal(logMod.findLastSession(index, 's1', 'log-a', '2026-12-10')?.id, 'log-c');
  // Earlier date ignores later logs
  assert.equal(logMod.findLastSession(index, 's1', null, '2026-12-09')?.id, 'log-prev');
  // Date before all dated logs falls back to undated log
  assert.equal(logMod.findLastSession(index, 's1', null, '2026-12-01')?.id, 'log-undated');
  // Empty draft date includes future logs (newest overall)
  assert.equal(logMod.findLastSession(index, 's1', null, '')?.id, 'log-future');
  // Student with only a future dated log and an undated log falls back to undated for earlier date
  assert.equal(logMod.findLastSession(index, 's3', null, '2026-12-10')?.id, 'log-only-undated');
  // Editing the only log for a student returns null
  assert.equal(logMod.findLastSession(index, 's2', 'log-other', '2026-12-10'), null);
  // Missing / null studentId returns null
  assert.equal(logMod.findLastSession(index, null, null, '2026-12-10'), null);
  assert.equal(logMod.findLastSession(index, 'unknown', null, '2026-12-10'), null);

  // Exhaustive parity check against reference implementation
  for (const sid of ['s1', 's2', 's3', 'unknown', null]) {
    for (const ex of [null, 'log-a', 'log-b', 'log-c', 'log-prev', 'log-other']) {
      for (const dt of ['', '2026-12-01', '2026-12-08', '2026-12-10', '2026-12-15', '2026-12-25']) {
        assert.strictEqual(
          logMod.findLastSession(index, sid, ex, dt),
          referenceLastSession(logs, sid, ex, dt),
          `mismatch for sid=${sid} ex=${ex} dt=${dt}`,
        );
      }
    }
  }
});

test('findLastSession matches reference across synthetic longer history', () => {
  const data = buildTestData({ defaults, dates, schoolDays, schedule, tracker });
  // Add extra synthetic history including same-day entries
  const active = data.students.filter((s) => !s.dismissed);
  let seq = 0;
  for (const s of active) {
    for (let k = 0; k < 40; k++) {
      const d = dates.toISO(dates.addDays(new Date(2026, 0, 5), Math.floor(k * 3)));
      data.sessionLogs.push({
        ...defaults.newSessionLog(),
        id: `syn-parity-${String(seq++).padStart(5, '0')}`,
        studentId: s.id,
        date: d,
        attendance: 'Present',
        notes: `Synthetic note ${k}`,
      });
    }
  }

  const index = logMod.createSessionLogIndex(data.sessionLogs);
  const checkDates = ['', '2026-02-01', '2026-04-15', '2026-12-10'];
  for (const s of active.slice(0, 12)) {
    const sampleLog = data.sessionLogs.find((l) => l.studentId === s.id);
    for (const dt of checkDates) {
      assert.strictEqual(
        logMod.findLastSession(index, s.id, null, dt),
        referenceLastSession(data.sessionLogs, s.id, null, dt),
      );
      if (sampleLog) {
        assert.strictEqual(
          logMod.findLastSession(index, s.id, sampleLog.id, dt),
          referenceLastSession(data.sessionLogs, s.id, sampleLog.id, dt),
        );
      }
    }
  }
});

test('LogSessionPage renders active learner Last time strip, draft undo state, and note preview', () => {
  const data = defaults.emptyData();
  const s1 = { ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', grade: '3rd', dateAdded: '2026-08-17', sessionsPerPeriod: 2, perPeriod: 'Weekly', serviceMinutes: 30 };
  const s2 = { ...defaults.newStudent(), id: 's2', firstName: 'Theo', lastName: 'Nguyen', grade: '3rd', dateAdded: '2026-08-17', sessionsPerPeriod: 2, perPeriod: 'Weekly', serviceMinutes: 30 };
  const s3 = { ...defaults.newStudent(), id: 's3', firstName: 'Zoe', lastName: 'Patel', grade: '3rd', dateAdded: '2026-08-17', sessionsPerPeriod: 2, perPeriod: 'Weekly', serviceMinutes: 30 };
  data.students = [s1, s2, s3];

  const g1 = { ...defaults.newGoal(), id: 'g1', studentId: 's1', goal: 'Goal 1', nickname: '/r/ words', start: '2026-08-17', status: 'Active' };
  const g2 = { ...defaults.newGoal(), id: 'g2', studentId: 's2', goal: 'Goal 1', nickname: 'WH-questions', start: '2026-08-17', status: 'Active' };
  data.goals = [g1, g2];

  data.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'log-s1-old',
      studentId: 's1',
      date: '2026-12-03',
      attendance: 'Present',
      goals: [{ goalId: 'g1', score: '7/10', level: '', rating: '', support: '' }],
      notes: 'Maya older note',
    },
    {
      ...defaults.newSessionLog(),
      id: 'log-s2-a',
      studentId: 's2',
      date: '2026-12-08',
      attendance: 'Present',
      goals: [{ goalId: 'g2', score: '6/10', level: '', rating: '', support: '' }],
      notes: 'Theo earlier same-day',
    },
    {
      ...defaults.newSessionLog(),
      id: 'log-s2-b',
      studentId: 's2',
      date: '2026-12-08',
      attendance: 'Present',
      goals: [{ goalId: 'g2', score: '9/10', level: '', rating: '', support: '' }],
      notes: 'Theo latest same-day',
    },
  ];

  // Saved draft with activeIdx pointing at Theo (index 1) and Zoe in the undo removal stack
  data.sessionDrafts = [
    {
      id: 'draft-1',
      activeIdx: 1,
      draft: {
        groupId: '',
        date: '2026-12-10',
        setting: 'Group',
        minutes: 30,
        groupNotes: 'Board game articulation',
        originalIds: [],
        entries: [
          { logId: null, billed: false, studentId: 's1', attendance: 'Present', goals: [{ goalId: 'g1', score: '8/10', level: '', rating: '', support: '' }], notes: '' },
          { logId: null, billed: false, studentId: 's2', attendance: 'Present', goals: [{ goalId: 'g2', score: '8/10', level: '', rating: '', support: '' }], notes: 'Great focus' },
        ],
      },
      skippedGoals: [],
      skippedObjectives: [],
      removed: [
        {
          entry: { logId: null, billed: false, studentId: 's3', attendance: 'Present', goals: [], notes: '' },
          index: 2,
          name: 'Zoe Patel',
        },
      ],
    },
  ];

  globalThis.__TEST_LOG_SESSION_STORE__.data = data;

  const wrap = (child) =>
    React.createElement(
      dialogMod.DialogProvider,
      null,
      React.createElement(
        navMod.NavCtx.Provider,
        { value: { page: 'logSession', params: {}, go: () => {} } },
        child,
      ),
    );

  // Render empty-start LogSessionPage (shows resume chip for draft-1)
  const emptyHtml = renderToStaticMarkup(
    wrap(
      React.createElement(
        logMod.LogSessionProvider,
        null,
        React.createElement(logMod.LogSessionPage, null),
      ),
    ),
  );
  assert.match(emptyHtml, /Who did you see\?/);
  assert.match(emptyHtml, /Maya L\., Theo N\. · 12\/10/);

  // Render resumed draft (activeIdx=1 -> Theo Nguyen) and verify Last time strip, same-day winner, undo banner, and note preview
  const draftHtml = renderToStaticMarkup(
    wrap(
      React.createElement(logMod.LogSessionEditor, {
        req: { draftId: 'draft-1' },
        onClose: () => {},
        onOpen: () => {},
      }),
    ),
  );
  assert.match(draftHtml, /Group of 2/);
  assert.match(draftHtml, /<h2>Theo Nguyen<\/h2>/);
  assert.match(draftHtml, /Last time \(12\/8\)/);
  assert.match(draftHtml, /Theo latest same-day/);
  assert.doesNotMatch(draftHtml, /Theo earlier same-day/);
  assert.match(draftHtml, /Removed <strong>Zoe Patel<\/strong> from this session\./);
  assert.match(draftHtml, /Great focus/);
  assert.match(draftHtml, /Board game articulation/);
  assert.match(draftHtml, /Generated note preview/);

  // The percent and Undo hold their space before anything is scored; otherwise + and - move out from under rapid taps.
  const count = (cls) => draftHtml.split(`class="${cls}"`).length - 1;
  assert.ok(count('ls-tally') > 0);
  assert.equal(count('ls-tally-result'), count('ls-tally'));
  assert.equal(count('ls-tally-undo-slot'), count('ls-tally'));

  // Verify Save & next keeps the session date
  const toSee = sessionNext.stillToSee(data, '2026-12-10');
  const nxt = sessionNext.nextSession(toSee, data.sessionDrafts[0].draft);
  assert.deepEqual(nxt, { studentId: 's3', date: '2026-12-10' });
});

test('planned-row defaults prefill setting and minutes, honor effective participants, and exclude plan notes', () => {
  const data = defaults.emptyData();
  const s1 = {
    ...defaults.newStudent(),
    id: 's1',
    firstName: 'Maya',
    lastName: 'Lopez',
    grade: '3rd',
    dateAdded: '2026-08-17',
    serviceMinutes: 30,
  };
  const s2 = {
    ...defaults.newStudent(),
    id: 's2',
    firstName: 'Theo',
    lastName: 'Nguyen',
    grade: '3rd',
    dateAdded: '2026-08-17',
    serviceMinutes: 30,
    dismissed: true,
  };
  const s3 = {
    ...defaults.newStudent(),
    id: 's3',
    firstName: 'Zoe',
    lastName: 'Patel',
    grade: '3rd',
    dateAdded: '2026-08-17',
    serviceMinutes: 30,
    enrolled: true,
    enrolledDate: '2026-12-14',
  };
  data.students = [s1, s2, s3];
  data.dismissals = [{ id: 'dis-1', studentId: 's2', date: '2026-12-10', reason: 'Dismissed from Speech', notes: '' }];

  const g1 = { ...defaults.newGoal(), id: 'g1', studentId: 's1', goal: 'Goal 1', nickname: '/r/ words', start: '2026-08-17', status: 'Active' };
  data.goals = [g1];

  const planWithExplicit = {
    id: 'plan-1',
    studentIds: ['s1', 's2', 's3'],
    start: 9 * 60,
    minutes: 20,
    date: '2026-12-03',
    everyWeeks: 1,
    weekdays: ['thu'],
    until: '',
    setting: 'Push-In',
    notes: 'Bring board game and visual schedule',
  };
  const planBlankSetting = {
    id: 'plan-2',
    studentIds: ['s1', 's2'],
    start: 10 * 60,
    minutes: 25,
    date: '2026-12-03',
    everyWeeks: 1,
    weekdays: ['thu'],
    until: '',
    setting: '',
    notes: 'Room 204 push-in note',
  };
  const planZeroMinutes = {
    id: 'plan-3',
    studentIds: ['s1'],
    start: 11 * 60,
    minutes: 0,
    date: '2026-12-10',
    everyWeeks: 0,
    weekdays: [],
    until: '',
    setting: '',
    notes: 'Zero minutes fallback note',
  };
  data.plannedSessions = [planWithExplicit, planBlankSetting, planZeroMinutes];

  // On 2026-12-10: s2 is dismissed on 2026-12-10 (excluded) and s3 enrolls 2026-12-14 (excluded) -> only s1 is effective
  const dec10Plans = schedule.plansOn(data, '2026-12-10', '2026-12-10');
  const eff1 = dec10Plans.find((p) => p.id === 'plan-1');
  const eff2 = dec10Plans.find((p) => p.id === 'plan-2');
  const eff3 = dec10Plans.find((p) => p.id === 'plan-3');
  assert.deepEqual(eff1?.studentIds, ['s1']);
  assert.deepEqual(eff2?.studentIds, ['s1']);
  assert.deepEqual(eff3?.studentIds, ['s1']);

  // Explicit setting & minutes override student's default 30m serviceMinutes, and plan notes never enter clinical notes
  const req1 = logMod.plannedOpenRequest(eff1, '2026-12-10');
  assert.deepEqual(req1, { studentIds: ['s1'], date: '2026-12-10', setting: 'Push-In', minutes: 20 });
  const d1 = logMod.draftFor(data, req1, undefined);
  assert.equal(d1.date, '2026-12-10');
  assert.equal(d1.setting, 'Push-In');
  assert.equal(d1.minutes, 20);
  assert.equal(d1.groupNotes, '');
  assert.deepEqual(d1.entries.map((e) => e.studentId), ['s1']);
  assert.equal(d1.entries[0].notes, '');

  // Blank plan setting falls back to 'Individual' for 1 effective student (same as Use plan)
  const req2 = logMod.plannedOpenRequest(eff2, '2026-12-10');
  assert.deepEqual(req2, { studentIds: ['s1'], date: '2026-12-10', setting: 'Individual', minutes: 25 });
  const d2 = logMod.draftFor(data, req2, undefined);
  assert.equal(d2.setting, 'Individual');
  assert.equal(d2.minutes, 25);
  assert.equal(d2.groupNotes, '');
  assert.equal(d2.entries[0].notes, '');

  // Zero/invalid planned minutes falls back to student's serviceMinutes
  const req3 = logMod.plannedOpenRequest(eff3, '2026-12-10');
  assert.equal(logMod.plannedOpenRequest({ ...eff3, setting: undefined }, '2026-12-10').setting, 'Individual');
  assert.deepEqual(req3, { studentIds: ['s1'], date: '2026-12-10', setting: 'Individual' });
  const d3 = logMod.draftFor(data, req3, undefined);
  assert.equal(d3.setting, 'Individual');
  assert.equal(d3.minutes, 30);

  // On 2026-12-03 (before s2's 2026-12-10 dismissal cutoff): both s1 and s2 are effective -> blank setting defaults to 'Group'
  const dec03Plans = schedule.plansOn(data, '2026-12-03', '2026-12-10');
  const eff2Hist = dec03Plans.find((p) => p.id === 'plan-2');
  assert.deepEqual(eff2Hist?.studentIds, ['s1', 's2']);
  const req2Hist = logMod.plannedOpenRequest(eff2Hist, '2026-12-03');
  assert.deepEqual(req2Hist, { studentIds: ['s1', 's2'], date: '2026-12-03', setting: 'Group', minutes: 25 });
  const d2Hist = logMod.draftFor(data, req2Hist, undefined);
  assert.equal(d2Hist.setting, 'Group');
  assert.equal(d2Hist.minutes, 25);
  assert.deepEqual(d2Hist.entries.map((e) => e.studentId), ['s1', 's2']);
  assert.equal(d2Hist.groupNotes, '');
  assert.ok(d2Hist.entries.every((e) => e.notes === ''));

  // Rendered LogSessionEditor shows the planned defaults in editable controls and excludes plan notes
  globalThis.__TEST_LOG_SESSION_STORE__.data = data;
  const html = renderToStaticMarkup(
    React.createElement(
      dialogMod.DialogProvider,
      null,
      React.createElement(
        navMod.NavCtx.Provider,
        { value: { page: 'logSession', params: {}, go: () => {} } },
        React.createElement(logMod.LogSessionEditor, {
          req: req1,
          onClose: () => {},
          onOpen: () => {},
        }),
      ),
    ),
  );
  assert.match(html, /value="2026-12-10"/);
  assert.match(html, /<option value="Push-In" selected=""/);
  assert.match(html, /value="20"/);
  assert.doesNotMatch(html, /Bring board game and visual schedule/);
});

test('planned-row launch preserves an existing matching draft and leaves unscheduled/edit flows unchanged', () => {
  const data = defaults.emptyData();
  const s1 = { ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', grade: '3rd', dateAdded: '2026-08-17', serviceMinutes: 30 };
  const s2 = { ...defaults.newStudent(), id: 's2', firstName: 'Theo', lastName: 'Nguyen', grade: '3rd', dateAdded: '2026-08-17', serviceMinutes: 25 };
  data.students = [s1, s2];

  const existingDraft = {
    id: 'draft-existing',
    activeIdx: 0,
    draft: {
      groupId: '',
      date: '2026-12-10',
      setting: 'Evaluation',
      minutes: 45,
      groupNotes: 'User group notes',
      originalIds: [],
      entries: [
        { logId: null, billed: false, studentId: 's1', attendance: 'Present', goals: [], notes: 'User clinical note' },
      ],
    },
    skippedGoals: ['s1-g1'],
    skippedObjectives: [],
    removed: [],
  };
  data.sessionDrafts = [existingDraft];

  const savedLog = {
    ...defaults.newSessionLog(),
    id: 'log-1',
    date: '2026-12-09',
    studentId: 's1',
    attendance: 'Present',
    setting: 'Individual',
    minutes: 15,
    notes: 'Existing saved note',
    groupNotes: '',
    groupId: '',
  };
  data.sessionLogs = [savedLog];

  // Planned row for same student + date matches existing draft and preserves its edited setting/minutes/notes exactly
  const plannedReq = logMod.plannedOpenRequest(
    { studentIds: ['s1'], setting: 'Push-In', minutes: 20 },
    '2026-12-10',
  );
  const matched = logMod.matchingDraft(data, plannedReq);
  assert.equal(matched?.id, 'draft-existing');
  const resumed = logMod.draftFor(data, { draftId: matched.id }, matched);
  assert.equal(resumed.setting, 'Evaluation');
  assert.equal(resumed.minutes, 45);
  assert.equal(resumed.groupNotes, 'User group notes');
  assert.equal(resumed.entries[0].notes, 'User clinical note');

  // Normal unscheduled solo keeps blank setting and student's serviceMinutes
  const unscheduledSolo = logMod.draftFor(data, { studentIds: ['s1'], date: '2026-12-11' }, undefined);
  assert.equal(unscheduledSolo.setting, '');
  assert.equal(unscheduledSolo.minutes, 30);

  // Normal unscheduled group keeps 'Group' setting and first student's serviceMinutes
  const unscheduledGroup = logMod.draftFor(data, { studentIds: ['s2', 's1'], date: '2026-12-11' }, undefined);
  assert.equal(unscheduledGroup.setting, 'Group');
  assert.equal(unscheduledGroup.minutes, 25);

  // Editing an existing saved log keeps its saved fields untouched
  const edited = logMod.draftFor(data, { logId: 'log-1' }, undefined);
  assert.equal(edited.date, '2026-12-09');
  assert.equal(edited.setting, 'Individual');
  assert.equal(edited.minutes, 15);
  assert.equal(edited.entries[0].notes, 'Existing saved note');
  assert.deepEqual(edited.originalIds, ['log-1']);
});
