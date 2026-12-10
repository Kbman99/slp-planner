// What the session logger points out as still blank, and what it leaves alone.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server, lib;
before(async () => {
  server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  lib = await server.ssrLoadModule('/src/lib/sessionGaps.ts');
});
after(() => server.close());

const obj = (id, status = 'Active') => ({ id, text: id, notes: '', status });
const goals = new Map([
  ['g1', { id: 'g1', objectives: [obj('o1'), obj('o2'), obj('o3', 'Mastered')] }],
  ['g2', { id: 'g2', objectives: [obj('o4')] }],
]);
const score = (goalId, x = {}) => ({ goalId, score: '', level: '', rating: '', support: '', ...x });
const entry = (studentId, g, x = {}) => ({ studentId, attendance: 'Present', notes: '', billed: false, goals: g, ...x });
const draft = (entries, x = {}) => ({ groupId: '', date: '2026-12-10', setting: 'Group', minutes: 30, groupNotes: '', originalIds: [], entries, ...x });
const ids = (d, x = {}) =>
  lib
    .sessionGaps(d, goals, { seen: (a) => a === 'Present', skippedGoals: new Set(), skippedObjectives: new Set(), ...x })
    .map((g) => g.id);

test('an untouched goal only asks for its score; a worked one asks for the rest', () => {
  assert.deepEqual(ids(draft([entry('s1', [score('g1'), score('g2')])])), ['s1-g1:score', 's1-g2:score']);
  assert.deepEqual(ids(draft([entry('s1', [score('g1', { score: '80%', level: 'Word' })])])), ['s1-g1:o1', 's1-g1:o2', 's1-g1:support', 's1-g1:rating']);
});

test('objective scores stand in for the goal score', () => {
  const g = score('g1', { level: 'a', support: 'b', rating: 'c', objectives: [{ objectiveId: 'o1', score: '3/5', notes: '' }] });
  assert.deepEqual(ids(draft([entry('s1', [g])])), ['s1-g1:o2']);
});

test('goals and objectives turned off for today are not asked for', () => {
  const d = draft([entry('s1', [score('g1', { score: '1', level: 'a', support: 'b', rating: 'c' }), score('g2')])]);
  assert.deepEqual(ids(d, { skippedGoals: new Set(['s1-g2']), skippedObjectives: new Set(['s1-g1-o1', 's1-g1-o2']) }), []);
});

test('session details are asked for once, and nothing is asked for an absent student', () => {
  const blank = { setting: '', minutes: null };
  const away = entry('s2', [score('g2')], { attendance: 'Student Absent' });
  assert.deepEqual(ids(draft([entry('s1', [], { notes: 'Played a game' }), away], blank)), ['setting', 'minutes']);
  assert.deepEqual(ids(draft([away], blank)), []);
});

test('with no goals to score, notes are the thing to fill in', () => {
  assert.deepEqual(ids(draft([entry('s1', [])])), ['s1:notes']);
});

test('blanks read as words', () => {
  const g = (field, objective) => ({ field, objective });
  assert.equal(lib.gapWords([g('score')]), 'score');
  assert.equal(lib.gapWords([g('objective', 1), g('objective', 3)]), 'objectives 1 and 3');
});
