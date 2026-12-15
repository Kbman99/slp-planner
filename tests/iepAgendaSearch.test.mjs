// IEP agenda search and the meeting form's links, with invented students: first as rendered markup, then with real keys
// in an invisible Electron window.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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

let loader, defaults, dates, page, form, storage;
before(async () => {
  loader = await createTestLoader({ react: true });
  [defaults, dates, page, form, storage] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('dates'),
    loader.load('/src/pages/IepMeetings.tsx'),
    loader.load('/src/components/IepMeetingForm.tsx'),
    loader.loadLib('availabilityStorage'),
  ]);
});
after(() => loader?.close());

/** Two Emma Garcias in one grade, an Emma Garcia only being evaluated, Leo with a re-eval, and Nadia with nothing on. */
function fixture(today) {
  const data = defaults.emptyData();
  data.settings.tutorialSeen = true;
  data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
  const student = (id, firstName, lastName, more) => data.students.push({ ...defaults.newStudent(), id, firstName, lastName, grade: '2nd', speechOnly: true, ...more });
  student('emma-a', 'Emma', 'Garcia', { dob: '2018-03-04' });
  data.settings.userName = 'Taylor Lee';
  data.staff.push({ id: 'west', name: 'Jordan West', position: 'Case manager', room: '', ext: '', email: '' });
  student('emma-b', 'Emma', 'Garcia', { dob: '2018-09-21', speechOnly: false,
    caseManager: 'Jordan West', caseManagerStaffId: 'west', serviceMinutes: 30, sessionsPerPeriod: 2,
    perPeriod: 'Weekly', primaryEligibility: 'SI', annualDue: '2027-05-01' });
  student('leo', 'Leo', 'Park', {
    serviceMinutes: 30, sessionsPerPeriod: 2, perPeriod: 'Weekly', iepSetting: 'Group',
    primaryEligibility: 'Speech Impairment', goalAreas: ['Language'],
  });
  data.goals.push({ ...defaults.newGoal(), studentId: 'leo', goal: 'Goal 1', nickname: 'Story retell',
    fullGoal: 'Retell a story in sequence.', start: dates.addDaysISO(today, -300) });
  const leo = data.students.find(s => s.id === 'leo');
  leo.ieps = [{ start: dates.addDaysISO(today, -350), end: dates.addDaysISO(today, 14),
    serviceMinutes: 20, sessionsPerPeriod: 2, perPeriod: 'Weekly', iepSetting: 'Group',
    primaryEligibility: 'Speech Impairment', secondaryEligibility: '', speechOnly: true,
    goalAreas: ['Language'], goals: [{ id: 'old', goal: 'Goal 1', nickname: 'Sequencing',
      fullGoal: 'Order three events.', targets: ['Use first and last.'] }] }];
  student('nadia', 'Nadia', 'Quill');
  data.initialEvals.push({ ...defaults.newInitialEval(), id: 'emma-eval', firstName: 'Emma', lastName: 'Garcia', grade: '2nd' });
  data.caseloadEvals.push({ ...defaults.newCaseloadEval(), id: 'leo-reeval', studentId: 'leo' });
  const meeting = (id, person, inDays, more) =>
    data.iepMeetings.push({ ...defaults.newIepMeeting(), id, person, meetingType: 'Annual', status: 'Scheduled', date: dates.addDaysISO(today, inDays), ...more });
  meeting('m-a', 'emma-a', 10);
  meeting('m-b', 'emma-b', 11);
  meeting('m-eval', 'emma-eval', 12, { meetingType: 'Initial' });
  meeting('m-leo', 'leo', 13);
  meeting('m-leo-done', 'leo', -30, { done: true });
  return data;
}

const render = (data, query) =>
  renderToStaticMarkup(React.createElement(page.IepAgenda, {
    data, query, now: new Date(2026, 9, 5), nameOf: page.agendaNames(data), onClear() {}, onEdit() {}, onSchedule() {},
  }));
const rows = (html) => [...html.matchAll(/<strong>(.*?)<\/strong>/g)].map((m) => m[1]);

test('students who share a name and grade are told apart on the agenda, and the search reads what is shown', () => {
  const data = fixture('2026-10-05');
  const names = page.agendaNames(data);
  assert.deepEqual(['emma-a', 'emma-b', 'emma-eval', 'leo', 'gone', ''].map(names), [
    'Emma Garcia (born 3/4/2018)', 'Emma Garcia (born 9/21/2018)', 'Emma Garcia (initial eval)', 'Leo Park', '', '',
  ]);
  assert.deepEqual(rows(render(data, 'garcia')), [names('emma-a'), names('emma-b'), names('emma-eval')]);
  assert.deepEqual(rows(render(data, 'emma eval')), [names('emma-eval')]);
  // Once on the caseload, the eval is that student again.
  data.initialEvals[0].addedStudentId = 'emma-a';
  assert.equal(page.agendaNames(data)('emma-eval'), 'Emma Garcia (born 3/4/2018)');
});

test('a search lists matches from every section, including completed ones, and drops the rest', () => {
  const data = fixture('2026-10-05');
  const all = render(data, '');
  assert.equal(rows(all).length, 5);
  assert.match(all, /<details class="iep-completed"/);
  const html = render(data, 'leo');
  assert.deepEqual(rows(html), ['Leo Park', 'Leo Park']);
  assert.match(html, /2 items on the agenda for “leo”/);
  assert.match(html, /<h2 id="iep-completed">Completed meetings/);
  assert.doesNotMatch(html, /<details/);
  assert.equal(rows(render(data, ' . ')).length, 5, 'punctuation alone is not a search');
});

test('an empty search says whether the student is unknown or just has nothing on', () => {
  const data = fixture('2026-10-05');
  assert.match(render(data, 'zzz'), /No students match “zzz”\./);
  assert.doesNotMatch(render(data, 'zzz'), /Add a meeting|No upcoming meetings/);
  assert.match(render(data, 'nadia'), /Nadia Quill has no meetings and nothing to schedule right now\.[\s\S]*Add a meeting/);
  data.students.find((s) => s.id === 'nadia').dismissed = true;
  assert.doesNotMatch(render(data, 'nadia'), /Add a meeting/);
  // A meeting with nobody picked is not a student called "No student picked".
  data.iepMeetings.push({ ...defaults.newIepMeeting(), id: 'm-blank', date: '2026-10-20' });
  assert.deepEqual(rows(render(data, 'no student')), []);
});

test('no agenda row holds another control, and none changes a checklist from the list', () => {
  const html = render(fixture('2026-10-05'), '');
  for (const [, inside] of html.matchAll(/<button type="button" class="iep-row">([\s\S]*?)<\/button>/g)) assert.doesNotMatch(inside, /<(button|a|input|select)\b/);
  assert.doesNotMatch(html, /type="checkbox"/);
});

test('the form links to the student, the initial eval or the open re-eval behind the meeting', () => {
  const data = fixture('2026-10-05');
  const links = (person, meetingType = 'Annual') => form.meetingLinks(data, { ...defaults.newIepMeeting(), person, meetingType }).map((l) => [l.page, l.params]);
  assert.deepEqual(links('emma-a'), [['caseload', { studentId: 'emma-a' }]]);
  assert.deepEqual(links('emma-eval', 'Initial'), [['initialEvals', { evalId: 'emma-eval' }]]);
  assert.deepEqual(links('leo'), [['caseload', { studentId: 'leo' }], ['caseloadEvals', { evalId: 'leo-reeval' }]]);
  assert.deepEqual(links(''), []);
  assert.deepEqual(links('gone'), []);
  data.initialEvals[0].addedStudentId = 'emma-a';
  const both = [['caseload', { studentId: 'emma-a' }], ['initialEvals', { evalId: 'emma-eval' }]];
  assert.deepEqual(links('emma-eval'), both);
  assert.deepEqual(links('emma-a', 'Initial'), both);
  assert.deepEqual(links('emma-a'), both.slice(0, 1));
});

test('IEP agenda search, date updates, Undo, and goal navigation work in the app', {
  timeout: 120_000,
  skip: needsDisplay ? 'Electron integration requires a graphical session' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-iep-search-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  await writeFile(path.join(dir, 'data.json'), JSON.stringify(storage.toStoredData(fixture(dates.todayISO()))));
  await build({
    root,
    configFile: false,
    plugins: [react()],
    base: './',
    logLevel: 'error',
    build: { outDir: path.join(dir, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 2000, reportCompressedSize: false },
  });
  const env = { ...process.env, SLP_IEP_TEST_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(require('electron'), [path.join(root, 'tests', 'iepAgendaSearch.electron.cjs')], { env });
  t.signal.addEventListener('abort', () => app.kill(), { once: true });
  let out = '';
  app.stdout.on('data', (d) => (out += d));
  app.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => app.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /all checks passed/, out);
});
