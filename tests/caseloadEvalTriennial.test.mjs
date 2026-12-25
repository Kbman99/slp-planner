import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, defaults, evals, triennialMod, checklistMod, undoMod, caseloadEvalsMod;

before(async () => {
  loader = await createTestLoader({ react: true });
  [defaults, evals, triennialMod, checklistMod, undoMod, caseloadEvalsMod] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('evals'),
    loader.loadLib('caseloadEvalTriennial'),
    loader.load('/src/components/evalChecklistDates.ts'),
    loader.loadLib('undo'),
    loader.load('/src/pages/CaseloadEvals.tsx'),
  ]);
});

after(() => loader?.close());

const TODAY = '2026-12-24';
const COLLECTIONS = ['students', 'caseloadEvals'];

function makeFixture(studentOver = {}, evalOver = {}) {
  const data = defaults.emptyData();
  const student = {
    ...defaults.newStudent(),
    id: 'stu-1',
    firstName: 'Maya',
    lastName: 'Lopez',
    triennialDue: '2027-01-10',
    triennialStatutoryDue: '2027-01-11',
    ...studentOver,
  };
  const ev = {
    ...defaults.newCaseloadEval(),
    id: 'ce-1',
    studentId: student.id,
    ...evalOver,
  };
  ev.checklist = { ...ev.checklist, ...(evalOver.checklist ?? {}) };
  data.students = [student];
  data.caseloadEvals = [ev];
  return data;
}

function makeFakeStore(initialData) {
  let current = initialData;
  let lastUndo = null;
  let setDataCalls = 0;

  return {
    get data() {
      return current;
    },
    get undo() {
      return lastUndo;
    },
    get setDataCalls() {
      return setDataCalls;
    },
    setData(fn, undoLabel) {
      setDataCalls++;
      const prev = current;
      const next = fn(prev);
      if (next === prev) return false;
      current = next;
      if (undoLabel) lastUndo = { label: undoLabel, before: prev, after: next };
      return true;
    },
    replaceAll(nextData) {
      current = nextData;
      lastUndo = null;
    },
    runUndo() {
      if (!lastUndo) return;
      const { before, after } = lastUndo;
      lastUndo = null;
      current = undoMod.applyUndo(current, before, after, COLLECTIONS);
    },
  };
}

test('R05-01: ticking Write report updates eval + triennial atomically with undo, and Undo restores both', () => {
  const store = makeFakeStore(makeFixture({ triennialStatutoryDue: undefined }));
  const columns = caseloadEvalsMod.buildCaseloadEvalColumns({ data: store.data, iso: TODAY, onEdit: () => {} });
  const reportCol = columns.find((c) => c.key === 'cl_report');
  assert.ok(reportCol);

  const patch = reportCol.set(true, store.data.caseloadEvals[0]);
  const res = triennialMod.commitCaseloadEvalPatch(store, 'ce-1', patch, { today: TODAY });

  assert.equal(store.setDataCalls, 1, 'eval and student update happen in one atomic setData call');
  assert.equal(res.triennial.kind, 'updated');
  assert.equal(store.data.caseloadEvals[0].checklist.report, true);
  assert.equal(store.data.caseloadEvals[0].reportDate, TODAY);
  assert.equal(store.data.students[0].triennialDue, '2029-12-23');
  assert.equal(store.data.students[0].triennialStatutoryDue, '2029-12-24');
  assert.ok(store.undo?.label.includes('Maya'), 'undo toast names the student');
  assert.ok(store.undo?.label.includes('12/23/2029'), 'undo toast names the new triennial date');

  // Undo restores BOTH the eval and the student's prior triennial (including omitted triennialStatutoryDue).
  store.runUndo();
  assert.equal(store.data.caseloadEvals[0].checklist.report, false);
  assert.equal(store.data.caseloadEvals[0].reportDate, undefined);
  assert.equal(store.data.students[0].triennialDue, '2027-01-10');
  assert.equal('triennialStatutoryDue' in store.data.students[0], true);
  assert.equal(store.data.students[0].triennialStatutoryDue, undefined);
});

test('R05-01: ticking Write report then unticking restores previous triennial dates, even after unrelated edits', () => {
  const store = makeFakeStore(makeFixture());

  // Tick Write report (same patch used by Paperwork card and CaseloadEvals table).
  const onPatch = checklistMod.tickPatch(store.data.caseloadEvals[0], 'report', true, TODAY);
  triennialMod.commitCaseloadEvalPatch(store, 'ce-1', onPatch, { today: TODAY });
  assert.equal(store.data.students[0].triennialDue, '2029-12-23');
  assert.equal(store.data.students[0].triennialStatutoryDue, '2029-12-24');

  // Unrelated edit creates a new eval object; rollback metadata propagates with it.
  const noteRes = triennialMod.commitCaseloadEvalPatch(store, 'ce-1', { notes: 'Drafted' }, { today: TODAY });
  assert.equal(noteRes.triennial.kind, 'none');

  // Unticking Write report without clicking Undo restores the prior triennial dates.
  const offPatch = checklistMod.tickPatch(store.data.caseloadEvals[0], 'report', false, TODAY);
  const res = triennialMod.commitCaseloadEvalPatch(store, 'ce-1', offPatch, { today: TODAY });

  assert.equal(res.triennial.kind, 'restored');
  assert.equal(store.data.caseloadEvals[0].checklist.report, false);
  assert.equal(store.data.caseloadEvals[0].reportDate, '');
  assert.equal(store.data.students[0].triennialDue, '2027-01-10');
  assert.equal(store.data.students[0].triennialStatutoryDue, '2027-01-11');
  assert.ok(store.undo?.label.includes('Restored'), 'undo toast confirms triennial restoration');
});

test('R05-01: later edits to an already-locked re-eval never overwrite a manual earlier triennial date', () => {
  // Existing done re-eval from earlier, where the SLP later typed an earlier manual triennial on Caseload.
  const initial = makeFixture(
    { triennialDue: '2028-06-01', triennialStatutoryDue: undefined },
    { reportDate: '2026-12-01', checklist: { report: true } },
  );
  const store = makeFakeStore(initial);

  // Table / Paperwork patch: edit Notes on the done re-eval.
  const patchRes = triennialMod.commitCaseloadEvalPatch(store, 'ce-1', { notes: 'Sent copy home' }, { today: TODAY });
  assert.equal(patchRes.triennial.kind, 'none');
  assert.equal(store.undo, null);
  assert.equal(store.data.students[0].triennialDue, '2028-06-01');
  assert.equal(store.data.students[0].triennialStatutoryDue, undefined);

  // Form save: edit Ready for the ARD on the same done re-eval without changing reportDate.
  const edited = { ...store.data.caseloadEvals[0], ready: true };
  const saveRes = triennialMod.commitCaseloadEvalSave(store, edited, true, { today: TODAY });
  assert.equal(saveRes.triennial.kind, 'none');
  assert.equal(store.undo, null);
  assert.equal(store.data.students[0].triennialDue, '2028-06-01');
  assert.equal(store.data.students[0].triennialStatutoryDue, undefined);
});

test('R05-01: manual triennial edit after locking is respected even if the re-eval is later unticked', () => {
  const store = makeFakeStore(makeFixture());

  const onPatch = checklistMod.tickPatch(store.data.caseloadEvals[0], 'report', true, TODAY);
  triennialMod.commitCaseloadEvalPatch(store, 'ce-1', onPatch, { today: TODAY });
  assert.equal(store.data.students[0].triennialDue, '2029-12-23');

  // User manually edits student's triennial on Caseload.
  store.setData((d) => ({
    ...d,
    students: d.students.map((s) => (s.id === 'stu-1' ? { ...s, triennialDue: '2028-09-15' } : s)),
  }));

  // Now unticking Write report must NOT overwrite the manual date.
  const offPatch = checklistMod.tickPatch(store.data.caseloadEvals[0], 'report', false, TODAY);
  const res = triennialMod.commitCaseloadEvalPatch(store, 'ce-1', offPatch, { today: TODAY });
  assert.equal(res.triennial.kind, 'none');
  assert.equal(store.data.students[0].triennialDue, '2028-09-15');
});

test('R05-01: correcting reportDate to an earlier date recomputes from baseline, and Undo keeps prior rollback intact', () => {
  const store = makeFakeStore(makeFixture());

  // Tick Write report -> stamps TODAY (2026-12-24), moving triennial to 2029-12-23.
  const onPatch = checklistMod.tickPatch(store.data.caseloadEvals[0], 'report', true, TODAY);
  triennialMod.commitCaseloadEvalPatch(store, 'ce-1', onPatch, { today: TODAY });
  assert.equal(store.data.students[0].triennialDue, '2029-12-23');

  // Open form and correct reportDate to 2026-12-01.
  const corrected = { ...store.data.caseloadEvals[0], reportDate: '2026-12-01' };
  const res = triennialMod.commitCaseloadEvalSave(store, corrected, true, { today: TODAY });
  assert.equal(res.triennial.kind, 'updated');
  assert.equal(store.data.students[0].triennialDue, '2029-11-30');
  assert.equal(store.data.students[0].triennialStatutoryDue, '2029-12-01');

  // Undo the correction -> back to TODAY lock + 2029-12-23; unticking that still restores 2027-01-10.
  store.runUndo();
  assert.equal(store.data.caseloadEvals[0].reportDate, TODAY);
  assert.equal(store.data.students[0].triennialDue, '2029-12-23');

  const offPatch = checklistMod.tickPatch(store.data.caseloadEvals[0], 'report', false, TODAY);
  const unticked = triennialMod.commitCaseloadEvalPatch(store, 'ce-1', offPatch, { today: TODAY });
  assert.equal(unticked.triennial.kind, 'restored');
  assert.equal(store.data.students[0].triennialDue, '2027-01-10');
  assert.equal(store.data.students[0].triennialStatutoryDue, '2027-01-11');
});

test('replaced planner with identical IDs and dates does not inherit stale triennial rollback', () => {
  const store = makeFakeStore(makeFixture());

  // Dataset A: lock ce-1 on stu-1 (2027-01-10 -> 2029-12-23), storing rollback in the module WeakMap.
  const onPatch = checklistMod.tickPatch(store.data.caseloadEvals[0], 'report', true, TODAY);
  triennialMod.commitCaseloadEvalPatch(store, 'ce-1', onPatch, { today: TODAY });
  assert.equal(store.data.students[0].triennialDue, '2029-12-23');

  // Replace planner with dataset B: fresh objects with identical IDs (stu-1, ce-1) and identical locked dates.
  const replaced = makeFixture(
    { triennialDue: '2029-12-23', triennialStatutoryDue: '2029-12-24' },
    { reportDate: TODAY, checklist: { report: true } },
  );
  store.replaceAll(replaced);

  // Unticking ce-1 in dataset B must NOT roll back to dataset A's 2027-01-10.
  const offPatch = checklistMod.tickPatch(store.data.caseloadEvals[0], 'report', false, TODAY);
  const res = triennialMod.commitCaseloadEvalPatch(store, 'ce-1', offPatch, { today: TODAY });
  assert.equal(res.triennial.kind, 'none');
  assert.equal(store.data.students[0].triennialDue, '2029-12-23');
  assert.equal(store.data.students[0].triennialStatutoryDue, '2029-12-24');
});

test('adding a locked REED with no testing updates triennial atomically and never moves a newer triennial backwards', () => {
  const store = makeFakeStore(makeFixture());
  store.data.caseloadEvals = [];

  const noTesting = {
    ...defaults.newCaseloadEval(),
    id: 'ce-reed',
    studentId: 'stu-1',
    reedOutcome: 'noTesting',
    reedDate: '2026-12-05',
  };
  const added = triennialMod.commitCaseloadEvalSave(store, noTesting, false, { today: TODAY });
  assert.equal(added.triennial.kind, 'updated');
  assert.equal(store.data.students[0].triennialDue, '2029-12-04');
  assert.equal(store.data.students[0].triennialStatutoryDue, '2029-12-05');

  // If the student already has a newer triennial, locking an older re-eval does not touch the student.
  const storeNewer = makeFakeStore(makeFixture({ triennialDue: '2030-05-01', triennialStatutoryDue: '2030-05-02' }));
  const onPatch = checklistMod.tickPatch(storeNewer.data.caseloadEvals[0], 'report', true, TODAY);
  const res = triennialMod.commitCaseloadEvalPatch(storeNewer, 'ce-1', onPatch, { today: TODAY });
  assert.equal(res.triennial.kind, 'none');
  assert.equal(storeNewer.undo, null);
  assert.equal(storeNewer.data.students[0].triennialDue, '2030-05-01');
  assert.equal(evals.reevalLockDate(storeNewer.data.caseloadEvals[0], TODAY), TODAY);
});

test('changing studentId on a locked re-eval restores the old student (if auto-updated in session) and updates the new student', () => {
  const initial = makeFixture();
  const student2 = {
    ...defaults.newStudent(),
    id: 'stu-2',
    firstName: 'Liam',
    lastName: 'Chen',
    triennialDue: '2027-02-01',
    triennialStatutoryDue: '2027-02-02',
  };
  initial.students.push(student2);
  const store = makeFakeStore(initial);

  // Lock on stu-1
  const onPatch = checklistMod.tickPatch(store.data.caseloadEvals[0], 'report', true, TODAY);
  triennialMod.commitCaseloadEvalPatch(store, 'ce-1', onPatch, { today: TODAY });
  assert.equal(store.data.students[0].triennialDue, '2029-12-23');
  assert.equal(store.data.students[1].triennialDue, '2027-02-01');

  // Reassign locked re-eval to stu-2 via form save
  const reassigned = { ...store.data.caseloadEvals[0], studentId: 'stu-2' };
  const res = triennialMod.commitCaseloadEvalSave(store, reassigned, true, { today: TODAY });
  assert.equal(res.triennial.kind, 'updated');
  assert.equal(store.data.students[0].triennialDue, '2027-01-10', 'old student triennial restored');
  assert.equal(store.data.students[0].triennialStatutoryDue, '2027-01-11');
  assert.equal(store.data.students[1].triennialDue, '2029-12-23', 'new student triennial updated');
  assert.equal(store.data.students[1].triennialStatutoryDue, '2029-12-24');
});
