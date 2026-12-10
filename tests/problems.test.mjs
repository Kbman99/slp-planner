// Error text kept for bug reports: personal details must not survive, the useful part must.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

const { scrub } = createRequire(import.meta.url)('../electron/scrub.cjs');
let server, problems, blur, defaults;
before(async () => {
  server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  problems = await server.ssrLoadModule('/src/lib/problems.ts');
  blur = await server.ssrLoadModule('/src/lib/piiBlur.ts');
  defaults = await server.ssrLoadModule('/src/lib/defaults.ts');
});
after(() => server.close());

test('a JSON error loses the piece of the record it quotes', () => {
  for (const text of ['{"firstName":"Ana","notes":"cried today"x}', 'Ana cried', '{"a":1} Ana\nReyes']) {
    let message = '';
    try {
      JSON.parse(text);
    } catch (e) {
      message = scrub(e.stack);
    }
    assert.match(message, /SyntaxError/);
    assert.doesNotMatch(message, /Ana|Reyes|cried|firstName/);
  }
});

test('folders, links, contacts, dates and quoted text are removed', () => {
  const out = scrub(
    [
      "ENOENT: no such file or directory, open 'C:\\Users\\Dana Fox\\Google Drive\\Cedar Elementary\\b.json'",
      'Backup folder not found: /Users/danafox/Library/Cedar Elementary',
      'Fetch failed https://docs.google.com/spreadsheets/d/abc123/edit',
      'Mail rosa@example.com or 512-555-0142, born 2018-04-09 or 4/9/2018',
      'No student named "Ana Reyes" or \'O\'Brien\'',
    ].join('\n'),
  );
  assert.doesNotMatch(out, /Dana|danafox|Cedar|abc123|rosa|0142|2018|Ana|Brien/);
  assert.match(out, /ENOENT: no such file or directory/);
  assert.match(out, /docs\.google\.com/);
});

test('what helps find the bug is kept', () => {
  const stack = "TypeError: Cannot read properties of undefined (reading 'score')\n    at GoalRow (file:///C:/Users/Dana Fox/AppData/app.asar/dist/assets/index-ab12.js:10:2051)\n    at open (/Applications/SLP Planner.app/Contents/electron/db.cjs:65:40)";
  assert.equal(scrub(stack), "TypeError: Cannot read properties of undefined (reading 'score')\n    at GoalRow (index-ab12.js:10:2051)\n    at open (db.cjs:65:40)");
  assert.equal(scrub("Failed to execute 'removeChild' on 'Node'"), "Failed to execute 'removeChild' on 'Node'");
  assert.equal(scrub('Unknown collection sessionDrafts'), 'Unknown collection sessionDrafts');
});

test('names the planner knows are removed as whole words, however deep', () => {
  const d = defaults.emptyData();
  d.students = [{ ...defaults.newStudent(), id: 's1', firstName: 'Ana', lastName: 'Li', idNumber: '55512', teacher: 'Ms. Alder' }];
  const out = problems.removeKnownNames({ logs: [{ message: 'Bad row for Ana Li (55512), ms. alder' }], n: 3 }, d);
  assert.deepEqual(out, { logs: [{ message: 'Bad row for [private] ([private]), [private]' }], n: 3 });
  const names = blur.piiPattern(blur.collectPiiTerms(d));
  assert.equal(blur.containsPii("What Li's goal is", names), true);
  assert.equal(blur.containsPii('Caseload Management', names), false);
});

test('layout notices and calls made while locked are not problems', () => {
  assert.equal(problems.worthReporting(new Error('ResizeObserver loop completed with undelivered notifications.')), false);
  assert.equal(problems.worthReporting(new Error("Error invoking remote method 'data:apply': Error: LOCKED")), false);
  assert.equal(problems.worthReporting(new Error('boom')), true);
});
