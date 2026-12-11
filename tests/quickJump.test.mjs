// Quick jump (Ctrl/Cmd+K), with invented students: what it lists, its markup, then real keys in an invisible Electron window.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
const mounted = (await readFile(path.join(root, 'src', 'App.tsx'), 'utf8')).includes('<QuickJumpProvider>');

let loader, defaults, dates, jump, nav, logSession;
before(async () => {
  loader = await createTestLoader({
    react: true,
    plugins: [{
      name: 'quick-jump-store',
      enforce: 'pre',
      resolveId: (source) => (/\/lib\/store$/.test(source) ? '\0quick-jump-store' : null),
      load: (id) => (id === '\0quick-jump-store' ? 'export const useStore = () => globalThis.__TEST_QUICK_JUMP_STORE__;' : null),
    }],
  });
  [defaults, dates, nav, logSession, jump] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('dates'),
    loader.load('/src/lib/nav.tsx'),
    loader.load('/src/components/LogSession.tsx'),
    loader.load('/src/components/QuickJump.tsx'),
  ]);
});
after(() => loader?.close());

function fixture() {
  const data = defaults.emptyData();
  data.settings.tutorialSeen = true;
  data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
  const student = (id, firstName, lastName, more) => data.students.push({ ...defaults.newStudent(), id, firstName, lastName, grade: '2nd', speechOnly: true, ...more });
  student('emma-a', 'Emma', 'Garcia', { dob: '2018-03-04' });
  student('emma-b', 'Emma', 'Garcia', { dob: '2018-09-21' });
  student('leo', 'Leo', 'Park', { teacher: 'Ms. Reed' });
  student('logan', 'Logan', 'Tate');
  student('pending', 'Nadia', 'Quill', { enrolled: false });
  student('gone', 'Nadia', 'Stone', { dismissed: true });
  data.initialEvals.push(
    { ...defaults.newInitialEval(), id: 'eval', firstName: 'Nadia', lastName: 'Vance', grade: 'K' },
    { ...defaults.newInitialEval(), id: 'eval-added', firstName: 'Leo', lastName: 'Park', addedStudentId: 'leo' },
  );
  return data;
}
const HOME = { page: 'dashboard', params: {} };
const list = (data, query, at = HOME) => jump.jumpSections(data, jump.jumpPeople(data, dates.todayISO()), at, query);
const labels = (sections) => Object.fromEntries(sections.map((s) => [s.id, s.items.map((i) => i.label)]));

test('an empty search lists every page once and no student', () => {
  const sections = list(fixture(), '  ');
  assert.deepEqual(sections.map((s) => s.id), ['pages']);
  const pages = sections[0].items.map((i) => i.key);
  assert.equal(new Set(pages).size, 20);
  assert.equal(pages.length, 20);
  assert.equal(sections[0].items.find((i) => i.key === 'page-dashboard').to, null, 'the page already open only closes the dialog');
  assert.ok(list(fixture(), '', { page: 'caseload', params: { studentId: 'leo' } })[0].items.find((i) => i.key === 'page-caseload').to, 'a student page is not the Caseload');
  assert.ok(!list(fixture(), '', { page: 'logSession', params: {} })[0].items.some((i) => i.key === 'page-logSession'));
});

test('a name offers the student, then their session', () => {
  const sections = list(fixture(), 'leo');
  assert.deepEqual(labels(sections), { students: ['Leo Park'], log: ['Log session for Leo Park'] });
  assert.equal(sections[0].items[0].note, '2nd · Ms. Reed');
  assert.deepEqual(sections.map((s) => s.items[0].to), [{ page: 'caseload', params: { studentId: 'leo' } }, { log: { studentIds: ['leo'] } }]);
});

test('"log leo" puts the session first', () => {
  for (const q of ['log leo', 'Log session for leo', 'log session leo p']) {
    assert.deepEqual(list(fixture(), q).map((s) => [s.id, s.items[0].label]), [['log', 'Log session for Leo Park'], ['students', 'Leo Park']], q);
  }
  assert.deepEqual(list(fixture(), 'log')[0].items[0].label, 'Log Session', 'a whole word beats the start of Logan');
});

test('students who share a name and grade are told apart in both lists', () => {
  const { students, log } = labels(list(fixture(), 'garcia'));
  assert.deepEqual(students, ['Emma Garcia (born 3/4/2018)', 'Emma Garcia (born 9/21/2018)']);
  assert.deepEqual(log, students.map((name) => `Log session for ${name}`));
});

test('dismissed, not yet enrolled and evaluation-only students open but cannot be logged', () => {
  const data = fixture();
  const sections = list(data, 'log nadia');
  assert.deepEqual(sections.map((s) => s.id), ['students']);
  assert.deepEqual(sections[0].items.map((i) => [i.label, i.note]), [
    ['Nadia Quill', '2nd · Pending enrollment'],
    ['Nadia Vance', 'K · Initial eval'],
    ['Nadia Stone', '2nd · Dismissed'],
  ]);
  const evalAt = (params) => list(data, 'vance', { page: 'initialEvals', params })[0].items[0].to;
  assert.deepEqual(evalAt({}), { page: 'initialEvals', params: { evalId: 'eval' } });
  assert.notDeepEqual(evalAt({ evalId: 'eval' }).params, { evalId: 'eval' }, 'the eval opened before can be opened again');
  assert.deepEqual(evalAt({ evalId: 'eval', again: '1' }).params, { evalId: 'eval' });
});

test('pages match by name or section, and come first when they fit better', () => {
  const data = fixture();
  data.students.push({ ...defaults.newStudent(), id: 'moses', firstName: 'Moses', lastName: 'Hill' });
  assert.equal(list(data, 'ses')[0].id, 'pages');
  assert.deepEqual(labels(list(data, 'contacts')), { pages: ['Caregiver Contact Log', 'Staff Contact Log', 'Staff Contact Info'] });
  assert.deepEqual(list(data, 'zzz'), []);
  assert.deepEqual(list(data, '李'), [], 'letters the name search drops do not match everyone');
});

test('long lists are cut short and say so', () => {
  const data = defaults.emptyData();
  for (let i = 0; i < 30; i++) data.students.push({ ...defaults.newStudent(), id: `s${i}`, firstName: 'Ana', lastName: `Row${i}` });
  const sections = list(data, 'ana');
  assert.deepEqual(sections.map((s) => [s.id, s.items.length, s.more]), [['students', 6, 24], ['log', 4, 26]]);
});

test('the dialog is a labelled search field over a list, with the first row selected', () => {
  globalThis.__TEST_QUICK_JUMP_STORE__ = { data: fixture() };
  const html = renderToStaticMarkup(
    React.createElement(nav.NavCtx.Provider, { value: { ...HOME, go() {} } },
      React.createElement(logSession.LogSessionProvider, null, React.createElement(jump.QuickJumpDialog, { onClose() {} }))),
  );
  delete globalThis.__TEST_QUICK_JUMP_STORE__;
  const controls = /aria-controls="([^"]+)"/.exec(html)[1];
  const active = /aria-activedescendant="([^"]+)"/.exec(html)[1];
  assert.match(html, /<dialog[^>]*aria-label="Quick jump"/);
  assert.match(html, /role="combobox" aria-label="Find a student or page"/);
  assert.ok(html.includes(`id="${controls}" class="qj-list" role="listbox"`));
  assert.ok(html.includes(`id="${active}" role="option" aria-selected="true"`));
  assert.equal(html.match(/aria-selected="true"/g).length, 1);
  assert.doesNotMatch(html, /data-area/, 'adds no new usage-count area');
});

test('keys, focus, blocking dialogs and the way back work in the app', {
  timeout: 120_000,
  skip: !mounted ? 'QuickJumpProvider is not mounted in App.tsx yet' : needsDisplay ? 'Electron integration requires a graphical session' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-quick-jump-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  await writeFile(path.join(dir, 'data.json'), JSON.stringify(fixture()));
  await build({
    root,
    configFile: false,
    plugins: [react()],
    base: './',
    logLevel: 'error',
    build: { outDir: path.join(dir, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 2000, reportCompressedSize: false },
  });
  const env = { ...process.env, SLP_JUMP_TEST_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(require('electron'), [path.join(root, 'tests', 'quickJump.electron.cjs')], { env });
  t.signal.addEventListener('abort', () => app.kill(), { once: true });
  let out = '';
  app.stdout.on('data', (d) => (out += d));
  app.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => app.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /all checks passed/, out);
});
