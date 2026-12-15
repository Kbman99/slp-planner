// Availability saved by this version must still open correctly in older releases (15-minute grid, version 1),
// and rows an older release saved or edited must come back correctly here (5-minute grid).
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const localBackups = require('../electron/localBackups.cjs');

let loader, storage, schedule, defaults, backupFile;
before(async () => {
  loader = await createTestLoader();
  ({ availabilityStorage: storage, schedule, defaults, backupFile } = await loader.loadLibs([
    'availabilityStorage',
    'schedule',
    'defaults',
    'backupFile',
  ]));
});
after(() => loader.close());

// ----- What the released (15-minute) app does, copied from main -----

const OLD_SLOTS = 36;
const oldBlank = () => Array(OLD_SLOTS).fill('');
/** Old app: the 15-minute slot holding minute `min` (7:00 grid). */
const oldSlotOf = (min) => Math.floor((min - 7 * 60) / 15);
/** Old app: a row's own value at `min` on `day`, as main's schedule.ts reads it. */
const oldValueAt = (row, min, day = 'all') => {
  const i = oldSlotOf(min);
  const d = day === 'all' ? undefined : row.days[day]?.[i];
  return d || row.slots[i] || '';
};
/** Old app: main's applyPaint on an existing row (spreads the row, so unknown fields like `fine` survive). */
function oldPaint(row, from, to, value, day = 'all') {
  const layer = (day === 'all' ? row.slots : row.days[day]) ?? oldBlank();
  const next = oldBlank().map((_, i) => layer[i] ?? '');
  for (let i = from; i <= to; i++) next[i] = value;
  if (day === 'all') return { ...row, slots: next };
  const days = { ...row.days };
  if (next.some(Boolean)) days[day] = next;
  else delete days[day];
  return { ...row, days };
}
/** Old app's backup check (main:src/lib/backupFile.ts): only version 1 or none is accepted. */
const oldAcceptsVersion = (raw) => !(typeof raw.version === 'number' && raw.version > 1) && (raw.version === undefined || raw.version === 1);

// ----- Helpers on the 5-minute grid -----

const fine = (min) => schedule.slotOf(min);
/** A 5-minute layer with [start, end) minutes set to value. */
function paint(layer, start, end, value) {
  const out = [...layer];
  for (let m = start; m < end; m += 5) out[fine(m)] = value;
  return out;
}
const gradeRow = (overrides = {}) => ({ id: 'g1', kind: 'grade', grade: '3', studentId: '', slots: schedule.blankSlots(), days: {}, ...overrides });
const studentRow = (overrides = {}) => ({ id: 's1row', kind: 'student', grade: '', studentId: 's1', slots: schedule.blankSlots(), days: {}, ...overrides });

const H = (h, m = 0) => h * 60 + m;

test('15-minute value from three 5-minute ones leans busy', () => {
  const blank = schedule.blankSlots();
  const layer = [...blank];
  layer.splice(0, 3, 'lunch', '', '');
  layer.splice(3, 3, '', 'free', '');
  layer.splice(6, 3, 'free', 'free', 'free');
  layer.splice(9, 3, 'a', 'b', 'b');
  layer.splice(12, 3, 'a', 'b', 'free');
  const coarse = storage.coarseLayer(layer);
  assert.equal(coarse.length, 36);
  assert.deepEqual(coarse.slice(0, 6), ['lunch', '', 'free', 'b', 'a', '']);
});

test('new app writes: an old-format reader sees correct 15-minute times', () => {
  let slots = paint(schedule.blankSlots(), H(10), H(10, 30), 'lunch'); // whole blocks
  slots = paint(slots, H(13, 5), H(13, 25), 'pe'); // partial blocks at both ends
  const days = { wed: paint(schedule.blankSlots(), H(9), H(9, 45), 'music') };
  const stored = storage.toStoredRow(gradeRow({ slots, days }));

  assert.equal(stored.slots.length, 36);
  assert.equal(stored.days.wed.length, 36);
  assert.equal(stored.fine.slots.length, 108);
  assert.equal(oldValueAt(stored, H(9, 45)), '');
  assert.equal(oldValueAt(stored, H(10)), 'lunch');
  assert.equal(oldValueAt(stored, H(10, 15)), 'lunch');
  assert.equal(oldValueAt(stored, H(10, 30)), '');
  // 13:05–13:25 is partly busy in both 15-minute blocks it touches: the old app must not offer either as free.
  assert.equal(oldValueAt(stored, H(13)), 'pe');
  assert.equal(oldValueAt(stored, H(13, 15)), 'pe');
  assert.equal(oldValueAt(stored, H(13, 30)), '');
  assert.equal(oldValueAt(stored, H(9, 30), 'wed'), 'music');
  assert.equal(oldValueAt(stored, H(9, 45), 'wed'), '');
  // Fields the old app checks in a backup keep their kinds.
  for (const k of ['id', 'kind', 'grade', 'studentId']) assert.equal(typeof stored[k], 'string');
});

test('new app reads back exactly what it wrote, and has nothing to rewrite', () => {
  const row = studentRow({
    slots: paint(paint(schedule.blankSlots(), H(11, 5), H(11, 20), 'free'), H(12, 10), H(12, 15), 'speech'),
    days: { mon: paint(schedule.blankSlots(), H(8, 55), H(9, 5), 'lunch') },
  });
  const stored = storage.toStoredRow(row);
  assert.deepEqual(storage.fromStoredRow(stored), row);
  assert.equal(storage.storedRowNeedsRewrite(stored), false);
  assert.equal(storage.storedRowNeedsRewrite(JSON.parse(JSON.stringify(stored))), false);
});

test('old-app-shaped rows (15-minute, no fine grid) read correctly', () => {
  const old = { id: 'g1', kind: 'grade', grade: '3', studentId: '', slots: oldBlank(), days: { fri: oldBlank() } };
  old.slots[oldSlotOf(H(10))] = 'lunch';
  old.days.fri[oldSlotOf(H(14, 15))] = 'pe';
  const raw = { ...defaults.emptyData(), availability: [old] };
  assert.equal(defaults.needsMigration(raw), false, 'released files need no rewrite to stay readable');
  const [row] = defaults.normalizeData(raw).availability;
  assert.equal(row.slots.length, 108);
  assert.equal('fine' in row, false);
  for (const m of [H(10), H(10, 5), H(10, 10)]) assert.equal(row.slots[fine(m)], 'lunch');
  assert.equal(row.slots[fine(H(10, 15))], '');
  assert.equal(row.slots[fine(H(9, 55))], '');
  for (const m of [H(14, 15), H(14, 20), H(14, 25)]) assert.equal(row.days.fri[fine(m)], 'pe');
});

test('round trip after an old-app edit: edited blocks win, untouched blocks keep 5-minute detail', () => {
  const row = gradeRow({
    slots: paint(paint(schedule.blankSlots(), H(10, 5), H(10, 25), 'lunch'), H(13, 10), H(13, 20), 'pe'),
    days: { tue: paint(schedule.blankSlots(), H(9, 5), H(9, 10), 'music'), thu: paint(schedule.blankSlots(), H(8), H(8, 5), 'music') },
  });
  let saved = JSON.parse(JSON.stringify(storage.toStoredRow(row)));

  // In the old app: paint 10:15 recess (block that held 5-minute lunch detail), clear 13:00–13:30, clear Thursday.
  saved = oldPaint(saved, oldSlotOf(H(10, 15)), oldSlotOf(H(10, 15)), 'recess');
  saved = oldPaint(saved, oldSlotOf(H(13)), oldSlotOf(H(13, 15)), '');
  saved = oldPaint(saved, 0, OLD_SLOTS - 1, '', 'thu');
  assert.ok(saved.fine, 'the old app keeps the unknown field when it edits a row');
  assert.equal(storage.storedRowNeedsRewrite(saved), true);

  const [back] = defaults.normalizeData({ ...defaults.emptyData(), availability: [saved] }).availability;
  // Untouched block 10:00–10:15 keeps its 5-minute detail (10:00 free, 10:05/10:10 lunch).
  assert.deepEqual([H(10), H(10, 5), H(10, 10)].map((m) => back.slots[fine(m)]), ['', 'lunch', 'lunch']);
  // The block the old app repainted is what it painted, all of it.
  assert.deepEqual([H(10, 15), H(10, 20), H(10, 25)].map((m) => back.slots[fine(m)]), ['recess', 'recess', 'recess']);
  // Cleared in the old app: no stale 5-minute PE.
  assert.ok([H(13), H(13, 5), H(13, 10), H(13, 15), H(13, 20), H(13, 25)].every((m) => back.slots[fine(m)] === ''));
  // A weekday layer the old app removed stays removed; the untouched one keeps its 5-minute detail.
  assert.equal(back.days.thu, undefined);
  assert.deepEqual(back.days.tue, row.days.tue);

  // Saving again from the new app makes the file consistent for both versions.
  const again = storage.toStoredRow(back);
  assert.equal(storage.storedRowNeedsRewrite(again), false);
  assert.equal(oldValueAt(again, H(10, 15)), 'recess');
  assert.equal(oldValueAt(again, H(13)), '');
});

test('an old-app weekday layer the new app never saw is read from the 15-minute grid', () => {
  let saved = storage.toStoredRow(gradeRow({ slots: paint(schedule.blankSlots(), H(9, 5), H(9, 10), 'lunch') }));
  saved = oldPaint(saved, oldSlotOf(H(11)), oldSlotOf(H(11)), 'pe', 'mon');
  const back = storage.fromStoredRow(saved);
  assert.deepEqual([H(11), H(11, 5), H(11, 10), H(11, 15)].map((m) => back.days.mon[fine(m)]), ['pe', 'pe', 'pe', '']);
  assert.equal(back.slots[fine(H(9, 5))], 'lunch');
  assert.equal(back.slots[fine(H(9))], '');
});

test('rows the old app rebuilt without the fine grid, and 5-minute rows saved before this fix', () => {
  // main's "link to student" builds a new row from scratch: no `fine`, 15-minute slots.
  const rebuilt = { id: 'r', kind: 'student', grade: '', studentId: 's1', slots: oldBlank(), days: {} };
  rebuilt.slots[oldSlotOf(H(8))] = 'free';
  assert.deepEqual([H(8), H(8, 5), H(8, 10), H(8, 15)].map((m) => storage.fromStoredRow(rebuilt).slots[fine(m)]), ['free', 'free', 'free', '']);

  // Earlier builds of this version saved 108 slots in `slots`: still read, and flagged so the load rewrites them.
  const early = gradeRow({ slots: paint(schedule.blankSlots(), H(9, 5), H(9, 10), 'lunch') });
  const raw = { ...defaults.emptyData(), availability: [JSON.parse(JSON.stringify(early))] };
  assert.equal(defaults.needsMigration(raw), true);
  assert.deepEqual(defaults.normalizeData(raw).availability[0], early);
  assert.equal(storage.toStoredData(defaults.normalizeData(raw)).availability[0].slots.length, 36);
});

test('a damaged fine grid falls back to the 15-minute grid', () => {
  const saved = storage.toStoredRow(gradeRow({ slots: paint(schedule.blankSlots(), H(10), H(10, 15), 'lunch') }));
  for (const bad of [null, 'x', { slots: ['a'] }, { slots: saved.fine.slots, days: { sat: [] } }]) {
    const back = storage.fromStoredRow({ ...saved, fine: bad });
    assert.equal(back.slots.length, 108);
    assert.equal(back.slots[fine(H(10, 5))], 'lunch');
  }
});

test('exported backups: version 1, 15-minute rows for the old app, full 5-minute rows back here', () => {
  const d = defaults.emptyData();
  d.availability = [gradeRow({ slots: paint(schedule.blankSlots(), H(10, 5), H(10, 25), 'lunch'), days: { wed: paint(schedule.blankSlots(), H(8), H(8, 5), 'pe') } })];
  const text = backupFile.backupText(d, 2);
  const raw = JSON.parse(text);
  assert.equal(raw.version, 1);
  assert.ok(oldAcceptsVersion(raw));
  assert.ok(raw.availability.every((r) => r.slots.length === 36 && Object.values(r.days).every((l) => l.length === 36)));
  assert.equal(oldValueAt(raw.availability[0], H(10)), 'lunch');
  assert.equal(oldValueAt(raw.availability[0], H(8), 'wed'), 'pe');
  assert.deepEqual(backupFile.readBackup(text).availability, d.availability);
});

test('local recovery copies hold what the database holds: the dual-grid rows', () => {
  const d = defaults.emptyData();
  d.availability = [gradeRow({ slots: paint(schedule.blankSlots(), H(12, 10), H(12, 20), 'lunch') })];
  const dir = mkdtempSync(path.join(tmpdir(), 'slp-avail-compat-'));
  try {
    // The database stores rows the way store.tsx writes them (toStoredRow); writeRecoveryPoint dumps db.load().
    const db = { load: () => JSON.parse(JSON.stringify(storage.toStoredData(d))) };
    const name = localBackups.writeRecoveryPoint(db, dir, 'restore', (t) => t);
    assert.ok(readdirSync(dir).includes(name));
    const text = readFileSync(path.join(dir, name), 'utf8');
    const raw = JSON.parse(text);
    assert.ok(oldAcceptsVersion(raw));
    assert.equal(raw.availability[0].slots.length, 36);
    assert.equal(oldValueAt(raw.availability[0], H(12)), 'lunch');
    assert.equal(oldValueAt(raw.availability[0], H(12, 15)), 'lunch');
    assert.deepEqual(backupFile.readBackup(text).availability, d.availability);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sheet import rows still land on the 5-minute grid and save as 15-minute rows', () => {
  const sheet = Array(schedule.SHEET_SLOT_COUNT).fill('');
  sheet[4] = 'lunch'; // 9:00 on the sheet (from 8:00)
  const [row] = schedule.migrateAvailability([{ id: 'g', kind: 'grade', grade: '2', slots: sheet }], []);
  assert.deepEqual([H(9), H(9, 5), H(9, 10), H(9, 15)].map((m) => row.slots[fine(m)]), ['lunch', 'lunch', 'lunch', '']);
  const stored = storage.toStoredRow(row);
  assert.equal(oldValueAt(stored, H(9)), 'lunch');
  assert.equal(oldValueAt(stored, H(9, 15)), '');
});
