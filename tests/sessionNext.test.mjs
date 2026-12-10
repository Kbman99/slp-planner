// Who "Save & next" opens, and on which day.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server, lib, defaults;
before(async () => {
  server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  lib = await server.ssrLoadModule('/src/lib/sessionNext.ts');
  defaults = await server.ssrLoadModule('/src/lib/defaults.ts');
});
after(() => server.close());

const see = (...ids) => ids.map((studentId) => ({ studentId, name: studentId, left: 1 }));
const draft = (...ids) => ({ date: '2026-12-07', entries: ids.map((studentId) => ({ studentId })) });

test('the next student keeps the session date, after the last of this group and wrapping round', () => {
  assert.deepEqual(lib.nextSession(see('a', 'b', 'c', 'd'), draft('a', 'c')), { studentId: 'd', date: '2026-12-07' });
  assert.deepEqual(lib.nextSession(see('a', 'b', 'c'), draft('c')), { studentId: 'a', date: '2026-12-07' });
  assert.equal(lib.nextSession(see('a'), draft('a')), null);
});

test("who is left to see goes by the session's week, not today's", () => {
  const data = defaults.emptyData();
  data.settings.tracker = { ...data.settings.tracker, firstMonday: '2026-08-17', lastDay: '2027-05-28', indirectWeeks: [], noSchoolWeeks: [] };
  const student = (id, x = {}) => ({ ...defaults.newStudent(), id, firstName: id, lastName: 'Sample', dateAdded: '2026-08-17', sessionsPerPeriod: 1, perPeriod: 'Weekly', ...x });
  data.students = [student('ana'), student('ben'), student('cy', { enrolledDate: '2026-12-07' })];
  data.sessionLogs = [{ ...defaults.newSessionLog(), id: 'l1', studentId: 'ana', date: '2026-12-01', attendance: 'Present' }];
  const ids = (date) => lib.stillToSee(data, date).map((t) => t.studentId);
  assert.deepEqual(ids('2026-12-02'), ['ben']);
  assert.deepEqual(ids('2026-12-09').sort(), ['ana', 'ben', 'cy']);
});
