import { fmtDate, todayISO } from './dates';
import { reevalLockDate, triennialFromLock } from './evals';
import { personName } from './people';
import type { Store } from './store';
import type { AppData, CaseloadEval, ISODate, Student } from './types';

/** In-memory snapshot of a triennial auto-update, keyed by the immutable CaseloadEval object that applied it. */
export interface TriennialRollback {
  studentId: string;
  appliedLock: ISODate;
  appliedDue: ISODate;
  appliedStatutoryDue?: ISODate;
  prevDue: ISODate;
  prevStatutoryDue?: ISODate;
}

export type TriennialRollbackStore = WeakMap<CaseloadEval, TriennialRollback>;

export type TriennialEffect =
  | { kind: 'none' }
  | { kind: 'updated'; studentId: string; due: ISODate; statutoryDue: ISODate }
  | { kind: 'restored'; studentId: string; due: ISODate; statutoryDue?: ISODate };

export interface CaseloadEvalMutationResult {
  next: AppData;
  changed: boolean;
  triennial: TriennialEffect;
  undoLabel?: string;
  rollback?: { eval: CaseloadEval; entry: TriennialRollback };
}

export interface CaseloadEvalTriennialOptions {
  today?: ISODate;
  rollbacks?: TriennialRollbackStore;
}

/**
 * Keyed by CaseloadEval object identity so planner replacements, reloads with identical IDs/dates,
 * and Undo (which restores prior immutable record references) can never inherit stale rollback state.
 */
const sessionRollbacks: TriennialRollbackStore = new WeakMap();

function matchesApplied(student: Student, rb: TriennialRollback): boolean {
  return (
    student.triennialDue === rb.appliedDue &&
    (student.triennialStatutoryDue ?? '') === (rb.appliedStatutoryDue ?? '')
  );
}

function restoreTriennial(student: Student, prevDue: ISODate, prevStatutoryDue: ISODate | undefined): Student {
  const next: Student = { ...student, triennialDue: prevDue };
  if (prevStatutoryDue === undefined) delete next.triennialStatutoryDue;
  else next.triennialStatutoryDue = prevStatutoryDue;
  return next;
}

function triennialUndoLabel(data: AppData, effect: TriennialEffect): string | undefined {
  if (effect.kind === 'none') return undefined;
  const student = data.students.find((s) => s.id === effect.studentId);
  const who = student?.firstName || personName(data, effect.studentId);
  const possessive = who ? `${who}’s` : 'student’s';
  if (effect.kind === 'updated') return `Updated ${possessive} triennial to ${fmtDate(effect.due)}`;
  return effect.due ? `Restored ${possessive} triennial to ${fmtDate(effect.due)}` : `Restored ${possessive} triennial`;
}

function applyCaseloadEvalTransition(
  data: AppData,
  prevEv: CaseloadEval | undefined,
  nextEv: CaseloadEval,
  nextEvals: CaseloadEval[],
  options: CaseloadEvalTriennialOptions = {},
): CaseloadEvalMutationResult {
  const today = options.today ?? todayISO();
  const rollbacks = options.rollbacks ?? sessionRollbacks;
  const prevLock = prevEv ? reevalLockDate(prevEv, today) : '';
  const nextLock = reevalLockDate(nextEv, today);
  const studentChanged = Boolean(prevEv && prevEv.studentId !== nextEv.studentId);
  const lockChanged = nextLock !== prevLock || studentChanged;
  const existingRb = prevEv ? rollbacks.get(prevEv) : undefined;

  // Never re-apply triennial dates when the lock date and student did not change; respects manual Caseload edits.
  // Propagate any existing rollback snapshot to the new eval object so unrelated edits don't lose untick recovery.
  if (!lockChanged) {
    return {
      next: { ...data, caseloadEvals: nextEvals },
      changed: true,
      triennial: { kind: 'none' },
      rollback: existingRb ? { eval: nextEv, entry: existingRb } : undefined,
    };
  }

  let students = data.students;
  let triennial: TriennialEffect = { kind: 'none' };
  let rollback: { eval: CaseloadEval; entry: TriennialRollback } | undefined;

  const replaceStudent = (studentId: string, updated: Student) => {
    students = students.map((s) => (s.id === studentId ? updated : s));
  };

  if (studentChanged && prevEv) {
    if (existingRb && existingRb.studentId === prevEv.studentId && prevLock === existingRb.appliedLock) {
      const oldStudent = students.find((s) => s.id === prevEv.studentId);
      if (oldStudent && matchesApplied(oldStudent, existingRb)) {
        replaceStudent(oldStudent.id, restoreTriennial(oldStudent, existingRb.prevDue, existingRb.prevStatutoryDue));
        triennial = {
          kind: 'restored',
          studentId: oldStudent.id,
          due: existingRb.prevDue,
          statutoryDue: existingRb.prevStatutoryDue,
        };
      }
    }

    if (nextLock) {
      const newStudent = students.find((s) => s.id === nextEv.studentId);
      const tri = newStudent ? triennialFromLock(newStudent, nextLock) : null;
      if (newStudent && tri && tri.triennialStatutoryDue) {
        replaceStudent(newStudent.id, { ...newStudent, ...tri });
        triennial = {
          kind: 'updated',
          studentId: newStudent.id,
          due: tri.triennialDue,
          statutoryDue: tri.triennialStatutoryDue,
        };
        rollback = {
          eval: nextEv,
          entry: {
            studentId: newStudent.id,
            appliedLock: nextLock,
            appliedDue: tri.triennialDue,
            appliedStatutoryDue: tri.triennialStatutoryDue,
            prevDue: newStudent.triennialDue,
            prevStatutoryDue: newStudent.triennialStatutoryDue,
          },
        };
      }
    }
  } else {
    const student = students.find((s) => s.id === nextEv.studentId);
    const canRollback = Boolean(
      student &&
        existingRb &&
        existingRb.studentId === student.id &&
        prevLock === existingRb.appliedLock &&
        matchesApplied(student, existingRb),
    );

    if (!student) {
      // No student to update or restore.
    } else if (!nextLock) {
      if (canRollback && existingRb) {
        replaceStudent(student.id, restoreTriennial(student, existingRb.prevDue, existingRb.prevStatutoryDue));
        triennial = {
          kind: 'restored',
          studentId: student.id,
          due: existingRb.prevDue,
          statutoryDue: existingRb.prevStatutoryDue,
        };
      }
    } else if (canRollback && existingRb) {
      const tri = triennialFromLock(
        { triennialDue: existingRb.prevDue, triennialStatutoryDue: existingRb.prevStatutoryDue },
        nextLock,
      );
      if (tri && tri.triennialStatutoryDue) {
        replaceStudent(student.id, { ...student, ...tri });
        triennial = {
          kind: 'updated',
          studentId: student.id,
          due: tri.triennialDue,
          statutoryDue: tri.triennialStatutoryDue,
        };
        rollback = {
          eval: nextEv,
          entry: {
            ...existingRb,
            appliedLock: nextLock,
            appliedDue: tri.triennialDue,
            appliedStatutoryDue: tri.triennialStatutoryDue,
          },
        };
      } else {
        replaceStudent(student.id, restoreTriennial(student, existingRb.prevDue, existingRb.prevStatutoryDue));
        triennial = {
          kind: 'restored',
          studentId: student.id,
          due: existingRb.prevDue,
          statutoryDue: existingRb.prevStatutoryDue,
        };
      }
    } else {
      const tri = triennialFromLock(student, nextLock);
      if (tri && tri.triennialStatutoryDue) {
        replaceStudent(student.id, { ...student, ...tri });
        triennial = {
          kind: 'updated',
          studentId: student.id,
          due: tri.triennialDue,
          statutoryDue: tri.triennialStatutoryDue,
        };
        rollback = {
          eval: nextEv,
          entry: {
            studentId: student.id,
            appliedLock: nextLock,
            appliedDue: tri.triennialDue,
            appliedStatutoryDue: tri.triennialStatutoryDue,
            prevDue: student.triennialDue,
            prevStatutoryDue: student.triennialStatutoryDue,
          },
        };
      }
    }
  }

  const next: AppData =
    students === data.students
      ? { ...data, caseloadEvals: nextEvals }
      : { ...data, caseloadEvals: nextEvals, students };

  return {
    next,
    changed: true,
    triennial,
    undoLabel: triennialUndoLabel(data, triennial),
    rollback,
  };
}

/** Pure transition for patching an existing caseload re-evaluation and updating the student's triennial when appropriate. */
export function applyCaseloadEvalPatch(
  data: AppData,
  id: string,
  patch: Partial<CaseloadEval>,
  options: CaseloadEvalTriennialOptions = {},
): CaseloadEvalMutationResult {
  const prevEv = data.caseloadEvals.find((e) => e.id === id);
  if (!prevEv) return { next: data, changed: false, triennial: { kind: 'none' } };
  const nextEv: CaseloadEval = { ...prevEv, ...patch };
  const nextEvals = data.caseloadEvals.map((e) => (e.id === id ? nextEv : e));
  return applyCaseloadEvalTransition(data, prevEv, nextEv, nextEvals, options);
}

/** Pure transition for adding or saving a full caseload re-evaluation and updating the student's triennial when appropriate. */
export function applyCaseloadEvalSave(
  data: AppData,
  ev: CaseloadEval,
  editing: boolean,
  options: CaseloadEvalTriennialOptions = {},
): CaseloadEvalMutationResult {
  if (editing) {
    const prevEv = data.caseloadEvals.find((e) => e.id === ev.id);
    if (!prevEv) return { next: data, changed: false, triennial: { kind: 'none' } };
    const nextEvals = data.caseloadEvals.map((e) => (e.id === ev.id ? ev : e));
    return applyCaseloadEvalTransition(data, prevEv, ev, nextEvals, options);
  }
  const nextEvals = [...data.caseloadEvals, ev];
  return applyCaseloadEvalTransition(data, undefined, ev, nextEvals, options);
}

/** Commit an inline caseload re-eval patch and any triennial update in one atomic `setData` call with undo support. */
export function commitCaseloadEvalPatch(
  store: Pick<Store, 'data' | 'setData'>,
  id: string,
  patch: Partial<CaseloadEval>,
  options: CaseloadEvalTriennialOptions = {},
): CaseloadEvalMutationResult {
  const preview = applyCaseloadEvalPatch(store.data, id, patch, options);
  let committed = preview;
  const ok = store.setData((d) => {
    committed = applyCaseloadEvalPatch(d, id, patch, options);
    return committed.next;
  }, preview.undoLabel);
  if (ok && committed.rollback) (options.rollbacks ?? sessionRollbacks).set(committed.rollback.eval, committed.rollback.entry);
  return ok ? committed : { ...committed, changed: false };
}

/** Commit a caseload re-eval form save (add or edit) and any triennial update in one atomic `setData` call with undo support. */
export function commitCaseloadEvalSave(
  store: Pick<Store, 'data' | 'setData'>,
  ev: CaseloadEval,
  editing: boolean,
  options: CaseloadEvalTriennialOptions = {},
): CaseloadEvalMutationResult {
  const preview = applyCaseloadEvalSave(store.data, ev, editing, options);
  let committed = preview;
  const ok = store.setData((d) => {
    committed = applyCaseloadEvalSave(d, ev, editing, options);
    return committed.next;
  }, preview.undoLabel);
  if (ok && committed.rollback) (options.rollbacks ?? sessionRollbacks).set(committed.rollback.eval, committed.rollback.entry);
  return ok ? committed : { ...committed, changed: false };
}
