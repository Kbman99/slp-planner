// Regression and parity tests for src/components/LogSession.tsx derivations and rendering.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';
import { buildTestData } from '../scripts/testData.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, defaults, dates, schoolDays, schedule, tracker, sessionNext, sessionDraft, navMod, dialogMod, logMod;

before(async () => {
  globalThis.__TEST_LOG_SESSION_STORE__ = {
    data: null,
    setData: () => {},
    add: () => {},
    patch: () => {},
  };
  loader = await createTestLoader({
    react: true,
    plugins: [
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
  });
  [defaults, dates, schoolDays, schedule, tracker, sessionNext, sessionDraft, navMod, dialogMod, logMod] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('dates'),
    loader.loadLib('schoolDays'),
    loader.loadLib('schedule'),
    loader.loadLib('tracker'),
    loader.loadLib('sessionNext'),
    loader.loadLib('sessionDraft'),
    loader.load('/src/lib/nav.tsx'),
    loader.load('/src/components/Dialog.tsx'),
    loader.load('/src/components/LogSession.tsx'),
  ]);
});

after(async () => {
  delete globalThis.__TEST_LOG_SESSION_STORE__;
  await loader.close();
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

test('LogSessionEditor shows planned defaults in editable controls', () => {
  const data = defaults.emptyData();
  data.students = [{ ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', grade: '3rd', dateAdded: '2026-08-17', serviceMinutes: 30 }];
  data.plannedSessions = [
    { id: 'plan-1', studentIds: ['s1'], start: 9 * 60, minutes: 20, date: '2026-12-10', everyWeeks: 0, weekdays: [], until: '', setting: 'Push-In', notes: 'Bring board game and visual schedule' },
  ];
  const req = sessionDraft.plannedOpenRequest(data.plannedSessions[0], '2026-12-10');
  globalThis.__TEST_LOG_SESSION_STORE__.data = data;
  const html = renderToStaticMarkup(
    React.createElement(
      dialogMod.DialogProvider,
      null,
      React.createElement(
        navMod.NavCtx.Provider,
        { value: { page: 'logSession', params: {}, go: () => {} } },
        React.createElement(logMod.LogSessionEditor, {
          req,
          onClose: () => {},
          onOpen: () => {},
        }),
      ),
    ),
  );
  assert.match(html, /value="2026-12-10"/);
  assert.match(html, /type="time"[^>]*value="09:00"/);
  assert.match(html, /From the 9:00 AM plan/);
  assert.match(html, /<option value="Push-In" selected=""/);
  assert.match(html, /value="20"/);
  assert.doesNotMatch(html, /Bring board game and visual schedule/);
});

test('the logger keeps the page it was first opened from', () => {
  const fallback = { page: 'sessionLogs', params: {} };
  const entry = logMod.loggerEntry({ page: 'caseload', params: { studentId: 's1' }, go: () => {} }, fallback);
  assert.deepEqual(entry, { page: 'caseload', params: { studentId: 's1' } });
  // Save & next or resuming a draft from inside the logger is still the same visit.
  assert.equal(logMod.loggerEntry({ page: 'logSession', params: {} }, entry), entry);
  // Opening it again from somewhere else is a new one.
  assert.equal(logMod.loggerEntry({ page: 'billing', params: {} }, entry).page, 'billing');
});

test('editing an initial evaluation session shows the referral name in the logger', () => {
  const data = defaults.emptyData();
  data.initialEvals = [{ ...defaults.newInitialEval(), id: 'eval-1', firstName: 'Zora', lastName: 'Quill' }];
  data.sessionLogs = [{
    ...defaults.newSessionLog(),
    id: 'eval-log',
    studentId: 'eval-1',
    date: '2026-12-10',
    setting: 'Evaluation',
  }];
  globalThis.__TEST_LOG_SESSION_STORE__.data = data;
  const html = renderToStaticMarkup(
    React.createElement(
      dialogMod.DialogProvider,
      null,
      React.createElement(
        navMod.NavCtx.Provider,
        { value: { page: 'logSession', params: {}, go: () => {} } },
        React.createElement(logMod.LogSessionEditor, { req: { logId: 'eval-log' }, onClose: () => {}, onOpen: () => {} }),
      ),
    ),
  );
  assert.match(html, /Zora Quill/);
  assert.doesNotMatch(html, /\(unknown student\)/);
});

test('only a new session is filled in from its plan; a saved or resumed one keeps a blank setting', () => {
  const data = defaults.emptyData();
  data.students = [{ ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', dateAdded: '2026-08-17', serviceMinutes: 30 }];
  data.plannedSessions = [{ ...defaults.newPlannedSession(), id: 'p', studentIds: ['s1'], start: 9 * 60, minutes: 20, date: '2026-12-10', everyWeeks: 0, setting: 'Push-In' }];
  const entry = { logId: null, billed: false, studentId: 's1', attendance: 'Present', goals: [], notes: 'Synthetic' };
  data.sessionDrafts = [{ id: 'draft', activeIdx: 0, skippedGoals: [], skippedObjectives: [], removed: [], draft: { groupId: '', date: '2026-12-10', setting: '', minutes: 30, groupNotes: '', originalIds: [], entries: [entry] } }];
  const html = (req) => {
    globalThis.__TEST_LOG_SESSION_STORE__.data = data;
    return renderToStaticMarkup(
      React.createElement(dialogMod.DialogProvider, null,
        React.createElement(navMod.NavCtx.Provider, { value: { page: 'logSession', params: {}, go: () => {} } },
          React.createElement(logMod.LogSessionEditor, { req, onClose: () => {}, onOpen: () => {} }))),
    );
  };
  assert.match(html({ studentIds: ['s1'], date: '2026-12-10' }), /Setting and minutes from the 9:00 AM plan/);
  const untouched = (page) => {
    assert.doesNotMatch(page, /from the 9:00 AM plan/);
    assert.doesNotMatch(page, /value="Push-In" selected/);
    assert.match(page, /value="30"/);
  };
  untouched(html({ draftId: 'draft' }));
  data.sessionLogs = [{ ...defaults.newSessionLog(), id: 'log', studentId: 's1', date: '2026-12-10', attendance: 'Present', setting: '', minutes: 30 }];
  untouched(html({ logId: 'log' }));
  // Ad-hoc and legacy/imported logs never invent a Start time
  assert.match(html({ studentIds: ['s1'], date: '2026-12-10' }), /type="time"[^>]*value=""/);
  assert.match(html({ logId: 'log' }), /type="time"[^>]*value=""/);
});

test('LogSessionEditor distinguishes explicit plannedOccurrence date from edited service date and persists logs cleanly', () => {
  const data = defaults.emptyData();
  data.students = [
    { ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', dateAdded: '2026-08-17', serviceMinutes: 30 },
    { ...defaults.newStudent(), id: 's2', firstName: 'Theo', lastName: 'Nguyen', dateAdded: '2026-08-17', serviceMinutes: 30 },
  ];
  data.sessionLogs = [
    { ...defaults.newSessionLog(), id: 'log-1', studentId: 's1', date: '2026-12-10', billed: true, groupId: 'grp-1' },
    { ...defaults.newSessionLog(), id: 'log-2', studentId: 's2', date: '2026-12-10', billed: false, groupId: 'grp-1' },
  ];
  const movedDraft = {
    id: 'draft-moved',
    activeIdx: 0,
    skippedGoals: [],
    skippedObjectives: [],
    removed: [],
    draft: {
      groupId: 'grp-1',
      date: '2026-12-11',
      startMinute: 570,
      setting: 'Group',
      minutes: 25,
      groupNotes: 'Shared activity',
      originalIds: ['log-1', 'log-2'],
      plannedOccurrence: { planId: 'plan-1', date: '2026-12-10', start: 540 },
      entries: [
        { logId: 'log-1', billed: false, studentId: 's1', attendance: 'Present', goals: [], notes: 'Maya note' },
        { logId: 'log-2', billed: false, studentId: 's2', attendance: 'Present', goals: [], notes: 'Theo note' },
      ],
    },
  };
  data.sessionDrafts = [movedDraft];
  globalThis.__TEST_LOG_SESSION_STORE__.data = data;

  const html = renderToStaticMarkup(
    React.createElement(
      dialogMod.DialogProvider,
      null,
      React.createElement(
        navMod.NavCtx.Provider,
        { value: { page: 'logSession', params: {}, go: () => {} } },
        React.createElement(logMod.LogSessionEditor, { req: { draftId: 'draft-moved' }, onClose: () => {}, onOpen: () => {} }),
      ),
    ),
  );
  assert.match(html, /value="2026-12-11"/);
  assert.match(html, /type="time"[^>]*value="09:30"/);
  assert.match(html, /Planned for 12\/10 · 9:00 AM/);

  // Finalize preserves edited startMinute, original plannedOccurrence, groupId, groupNotes, and live billed flag
  const savedLogs = logMod.buildSessionLogsFromDraft(data, movedDraft.draft, new Set(), new Set());
  assert.equal(savedLogs.length, 2);
  assert.equal(savedLogs[0].billed, true);
  assert.equal(savedLogs[1].billed, false);
  assert.equal(savedLogs[0].date, '2026-12-11');
  assert.equal(savedLogs[0].startMinute, 570);
  assert.deepEqual(savedLogs[0].plannedOccurrence, { planId: 'plan-1', date: '2026-12-10', start: 540 });
  assert.equal(savedLogs[1].startMinute, 570);
  assert.deepEqual(savedLogs[1].plannedOccurrence, { planId: 'plan-1', date: '2026-12-10', start: 540 });

  // Clearing startMinute and omitting plannedOccurrence produces clean timeless logs
  const timelessLogs = logMod.buildSessionLogsFromDraft(
    data,
    { ...movedDraft.draft, startMinute: null, plannedOccurrence: null },
    new Set(),
    new Set(),
  );
  assert.equal('startMinute' in timelessLogs[0], false);
  assert.equal('plannedOccurrence' in timelessLogs[0], false);
});
