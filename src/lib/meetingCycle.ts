// Explicit post-meeting IEP cycle update logic. Pure functions of AppData + meeting + user selection + today.
// Anchors to the recorded held annual review date (never click date), requires affirmative triennial
// evaluation anchor confirmation (never auto-picks latest eval or falls back to meeting date),
// distinguishes planner targets (+364 days / 3 years - 1 day) from statutory limits (+365 days / 3 years),
// and validates inside atomic setData updates so stale UI state or newer cycles cannot be overwritten.
import { fmtDate, todayISO, validISO } from './dates';
import { annualStatutoryLimit, isTransfer, reportFinished, triennialStatutoryLimit } from './evals';
import { findPerson } from './people';
import { annualPlanningTarget, nextAnnualDue, threeYearsAfter, triennialPlanningTarget } from './texasRules';
import type { AppData, CaseloadEval, IepMeeting, ISODate, Student } from './types';

export type TriennialAnchorKind = 'report' | 'reed';

export interface TriennialAnchorCandidate {
  /** Stable selection key (`eval:<id>:report`, `eval:<id>:reed`, `initial:<id>:report`). */
  id: string;
  evalId: string;
  source: 'caseloadEval' | 'initialEval';
  kind: TriennialAnchorKind;
  date: ISODate;
  label: string;
  /** True for REED dates where no additional assessment was started; still requires explicit TEA attestation. */
  requiresReedAttestation: boolean;
}

export interface IncompleteReevalNotice {
  evalId: string;
  reedDate: ISODate;
  reason: string;
}

export interface PostMeetingSelection {
  /** Annual/Initial default to true; Triennial/combined require explicit opt-in (false by default). */
  includeAnnual: boolean;
  /** Triennial update is always affirmative opt-in (false by default). */
  includeTriennial: boolean;
  /** Explicitly chosen anchor kind: completed written report/summary or qualifying REED-only reevaluation. */
  triennialAnchorKind?: TriennialAnchorKind;
  /** Explicitly chosen/confirmed evaluation anchor date (YYYY-MM-DD). Never inferred from meeting date. */
  triennialAnchorDate?: ISODate;
  /** Optional CaseloadEval/InitialEval id when selected from recorded evaluations. */
  triennialEvalId?: string;
  /** Required for REED-only anchors: no additional data needed and no assessment requested after parent notice. */
  reedOnlyConfirmed?: boolean;
  /** Separate opt-in for open transfer students to stop the 20-school-day transfer clock. */
  includeTransferDone?: boolean;
}

export interface MeetingTypeQualification {
  annualAllowed: boolean;
  /** True when the meeting type can include an annual review (e.g. Triennial) but requires explicit confirmation. */
  annualRequiresConfirm: boolean;
  triennialAllowed: boolean;
  reason: string;
}

export type AnnualPlanStatus = 'not_applicable' | 'unselected' | 'blocked_newer' | 'already_current' | 'ready';

export interface AnnualCyclePlan {
  allowed: boolean;
  requiresExplicitConfirm: boolean;
  currentTarget: ISODate;
  currentStatutory: ISODate;
  proposedTarget: ISODate;
  proposedStatutory: ISODate;
  status: AnnualPlanStatus;
  note: string;
}

export type TriennialPlanStatus =
  | 'not_applicable'
  | 'unselected'
  | 'needs_anchor'
  | 'invalid_anchor'
  | 'needs_reed_confirm'
  | 'blocked_newer'
  | 'already_current'
  | 'ready';

export interface TriennialCyclePlan {
  allowed: boolean;
  candidates: TriennialAnchorCandidate[];
  incompleteReevals: IncompleteReevalNotice[];
  anchorKind?: TriennialAnchorKind;
  anchorDate: ISODate;
  currentTarget: ISODate;
  currentStatutory: ISODate;
  proposedTarget: ISODate;
  proposedStatutory: ISODate;
  status: TriennialPlanStatus;
  note: string;
}

export interface TransferCyclePlan {
  allowed: boolean;
  proposedDoneDate: ISODate;
  status: 'not_applicable' | 'unselected' | 'ready';
  note: string;
}

export interface PostMeetingPlan {
  student: Student | null;
  qualification: MeetingTypeQualification;
  blockers: string[];
  annual: AnnualCyclePlan;
  triennial: TriennialCyclePlan;
  transfer: TransferCyclePlan;
  patch: Partial<Student>;
  canApply: boolean;
}

/** Classify whether a meeting type can qualify for annual and/or triennial cycle updates. */
export function classifyMeetingType(meetingType: string): MeetingTypeQualification {
  const raw = (meetingType || '').trim();
  const t = raw.toLowerCase();
  if (!t) {
    return {
      annualAllowed: false,
      annualRequiresConfirm: false,
      triennialAllowed: false,
      reason: 'Choose a meeting type (Annual, Triennial, Initial, or REED) before updating cycle dates.',
    };
  }
  // Amendments, revisions, brief meetings, and transfer adoptions alone cannot reset annual or triennial cycles.
  if (
    t === 'revision' ||
    t.includes('amend') ||
    t.includes('revision') ||
    t.includes('transfer') ||
    t.includes('brief')
  ) {
    return {
      annualAllowed: false,
      annualRequiresConfirm: false,
      triennialAllowed: false,
      reason: `${raw} meetings do not reset annual or triennial IEP cycles on their own.`,
    };
  }
  if (t === 'annual') {
    return { annualAllowed: true, annualRequiresConfirm: false, triennialAllowed: false, reason: '' };
  }
  if (t === 'initial') {
    return { annualAllowed: true, annualRequiresConfirm: false, triennialAllowed: true, reason: '' };
  }
  if (t === 'triennial' || t.includes('triennial')) {
    return {
      annualAllowed: true,
      annualRequiresConfirm: true,
      triennialAllowed: true,
      reason: '',
    };
  }
  if (t === 'reed') {
    return {
      annualAllowed: false,
      annualRequiresConfirm: false,
      triennialAllowed: true,
      reason: 'REED meetings do not reset the annual IEP cycle.',
    };
  }
  return {
    annualAllowed: false,
    annualRequiresConfirm: false,
    triennialAllowed: false,
    reason: `${raw} meetings do not reset annual or triennial IEP cycles automatically.`,
  };
}

/** Default user selection for a meeting: never pre-selects triennial, never pre-selects annual on Triennial meetings. */
export function defaultPostMeetingSelection(meetingType: string): PostMeetingSelection {
  const q = classifyMeetingType(meetingType);
  return {
    includeAnnual: q.annualAllowed && !q.annualRequiresConfirm,
    includeTriennial: false,
    includeTransferDone: false,
  };
}

/** True when a caseload re-evaluation has consent, testing, or observation started (so a REED date alone is incomplete). */
export function hasAdditionalAssessmentStarted(ev: CaseloadEval): boolean {
  return Boolean(
    validISO(ev.consentDate) ||
      ev.checklist.consent ||
      validISO(ev.assessmentDate) ||
      ev.checklist.testing ||
      ev.checklist.observation,
  );
}

/**
 * Qualifying evaluation anchors for a student's triennial cycle update, plus notices for incomplete re-evaluations.
 * Never returns future dates or dates after the held meeting date; never falls back to the meeting date.
 */
export function getTriennialAnchorCandidates(
  data: AppData,
  studentId: string,
  meetingDate: string,
  today = todayISO(),
): { candidates: TriennialAnchorCandidate[]; incompleteReevals: IncompleteReevalNotice[] } {
  const candidates: TriennialAnchorCandidate[] = [];
  const incompleteReevals: IncompleteReevalNotice[] = [];
  const held = validISO(meetingDate);
  const now = validISO(today);
  const withinBounds = (d: string) => Boolean(d && (!now || d <= now) && (!held || d <= held));

  for (const ev of data.caseloadEvals) {
    if (ev.studentId !== studentId) continue;
    const report = reportFinished(ev);
    if (report) {
      if (withinBounds(report)) {
        candidates.push({
          id: `eval:${ev.id}:report`,
          evalId: ev.id,
          source: 'caseloadEval',
          kind: 'report',
          date: report,
          label: `Written report completed ${fmtDate(report)}`,
          requiresReedAttestation: false,
        });
      }
      continue;
    }
    const reed = validISO(ev.reedDate);
    if (!reed) continue;
    if (hasAdditionalAssessmentStarted(ev)) {
      incompleteReevals.push({
        evalId: ev.id,
        reedDate: reed,
        reason: `Re-evaluation from REED ${fmtDate(reed)} has assessment in progress — complete and date the written report before updating the triennial date.`,
      });
    } else if (withinBounds(reed)) {
      candidates.push({
        id: `eval:${ev.id}:reed`,
        evalId: ev.id,
        source: 'caseloadEval',
        kind: 'reed',
        date: reed,
        label: `REED completed ${fmtDate(reed)} (qualifying REED-only reevaluation)`,
        requiresReedAttestation: true,
      });
    }
  }

  for (const ev of data.initialEvals) {
    if (ev.addedStudentId !== studentId) continue;
    const report = reportFinished(ev);
    if (report && withinBounds(report)) {
      candidates.push({
        id: `initial:${ev.id}:report`,
        evalId: ev.id,
        source: 'initialEval',
        kind: 'report',
        date: report,
        label: `Initial eval report completed ${fmtDate(report)}`,
        requiresReedAttestation: false,
      });
    }
  }

  candidates.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  return { candidates, incompleteReevals };
}

/** Build a validated preview and Student patch for an explicit post-meeting cycle update. */
export function planPostMeetingUpdate(
  data: AppData,
  meeting: IepMeeting,
  selection: PostMeetingSelection,
  today = todayISO(),
): PostMeetingPlan {
  const person = meeting.person ? findPerson(data, meeting.person) : null;
  const student = person?.kind === 'student' ? person.rec : null;
  const qualification = classifyMeetingType(meeting.meetingType);
  const held = validISO(meeting.date);
  const now = validISO(today);

  const blockers: string[] = [];
  if (!meeting.done) blockers.push('Mark the meeting complete before updating next cycle dates.');
  if (!student) blockers.push('Add this student to the caseload before updating IEP cycle dates.');
  if (!held) blockers.push('Enter a valid held meeting date before updating cycle dates.');
  else if (now && held > now) {
    blockers.push('Meeting date is in the future. Wait until the meeting is held before updating cycle dates.');
  }

  // --- Annual review plan ---
  const currentAnnualTarget = student ? validISO(student.annualDue) : '';
  const currentAnnualStatutory = student ? annualStatutoryLimit(student) : '';
  const proposedAnnualTarget = held ? annualPlanningTarget(held) : '';
  const proposedAnnualStatutory = held ? nextAnnualDue(held) : '';

  let annualStatus: AnnualPlanStatus = 'not_applicable';
  let annualNote = qualification.annualAllowed ? '' : qualification.reason;
  if (qualification.annualAllowed) {
    if (!selection.includeAnnual) {
      annualStatus = 'unselected';
      annualNote = qualification.annualRequiresConfirm
        ? 'Check above if this meeting also included the annual IEP review.'
        : 'Annual date will stay as is.';
    } else if (held && proposedAnnualTarget) {
      if (currentAnnualTarget && proposedAnnualTarget < currentAnnualTarget) {
        annualStatus = 'blocked_newer';
        annualNote = `Current annual target (${fmtDate(currentAnnualTarget)}) is already newer than ${fmtDate(proposedAnnualTarget)} — will not overwrite.`;
      } else if (currentAnnualTarget && proposedAnnualTarget === currentAnnualTarget) {
        annualStatus = 'already_current';
        annualNote = `Annual target is already ${fmtDate(currentAnnualTarget)}.`;
      } else {
        annualStatus = 'ready';
        annualNote = `Planner target (+364 days from held meeting ${fmtDate(held)}). Statutory limit: ${fmtDate(proposedAnnualStatutory)} (+365 days, 19 TAC §89.1055(b)).`;
      }
    }
  }

  const annual: AnnualCyclePlan = {
    allowed: qualification.annualAllowed,
    requiresExplicitConfirm: qualification.annualRequiresConfirm,
    currentTarget: currentAnnualTarget,
    currentStatutory: currentAnnualStatutory,
    proposedTarget: proposedAnnualTarget,
    proposedStatutory: proposedAnnualStatutory,
    status: annualStatus,
    note: annualNote,
  };

  // --- Triennial reevaluation plan ---
  const { candidates, incompleteReevals } = student
    ? getTriennialAnchorCandidates(data, student.id, held, now)
    : { candidates: [], incompleteReevals: [] };
  const currentTriTarget = student ? validISO(student.triennialDue) : '';
  const currentTriStatutory = student ? triennialStatutoryLimit(student) : '';
  const anchorKind = selection.triennialAnchorKind;
  const anchorDate = validISO(selection.triennialAnchorDate);
  let proposedTriTarget = '';
  let proposedTriStatutory = '';
  let triStatus: TriennialPlanStatus = 'not_applicable';
  let triNote = '';

  if (qualification.triennialAllowed) {
    if (!selection.includeTriennial) {
      triStatus = 'unselected';
      triNote = 'Triennial date will not change unless you confirm a completed evaluation anchor.';
    } else if (!anchorKind || !selection.triennialAnchorDate) {
      triStatus = 'needs_anchor';
      triNote = 'Choose a completed written report date or a qualifying REED-only date.';
    } else if (!anchorDate) {
      triStatus = 'invalid_anchor';
      triNote = 'Enter a valid calendar date for the evaluation anchor.';
    } else if (now && anchorDate > now) {
      triStatus = 'invalid_anchor';
      triNote = 'Evaluation anchor date cannot be in the future.';
    } else if (held && anchorDate > held) {
      triStatus = 'invalid_anchor';
      triNote = 'Evaluation anchor date cannot be after the held meeting date.';
    } else if (selection.triennialEvalId) {
      // Re-verify the chosen evaluation record is still valid and not an incomplete re-evaluation.
      const match = candidates.find(
        (c) => c.evalId === selection.triennialEvalId && c.kind === anchorKind && c.date === anchorDate,
      );
      if (!match) {
        triStatus = 'invalid_anchor';
        triNote = 'The selected evaluation is no longer a completed report or qualifying REED-only record.';
      }
    }

    if (triStatus === 'not_applicable') {
      if (anchorKind === 'reed' && !selection.reedOnlyConfirmed) {
        triStatus = 'needs_reed_confirm';
        triNote = 'Confirm that no additional data were needed and no assessment was requested after parent notice.';
      } else {
        proposedTriTarget = triennialPlanningTarget(anchorDate);
        proposedTriStatutory = threeYearsAfter(anchorDate);
        if (currentTriTarget && proposedTriTarget < currentTriTarget) {
          triStatus = 'blocked_newer';
          triNote = `Current triennial target (${fmtDate(currentTriTarget)}) is already newer than ${fmtDate(proposedTriTarget)} — will not overwrite.`;
        } else if (currentTriTarget && proposedTriTarget === currentTriTarget) {
          triStatus = 'already_current';
          triNote = `Triennial target is already ${fmtDate(currentTriTarget)}.`;
        } else {
          triStatus = 'ready';
          triNote = `Planner target (3 years minus 1 day from ${anchorKind === 'reed' ? 'qualifying REED' : 'completed report'} ${fmtDate(anchorDate)}). Statutory limit: ${fmtDate(proposedTriStatutory)} (34 CFR §300.303).`;
        }
      }
    }
  }

  const triennial: TriennialCyclePlan = {
    allowed: qualification.triennialAllowed,
    candidates,
    incompleteReevals,
    anchorKind,
    anchorDate,
    currentTarget: currentTriTarget,
    currentStatutory: currentTriStatutory,
    proposedTarget: proposedTriTarget,
    proposedStatutory: proposedTriStatutory,
    status: triStatus,
    note: triNote,
  };

  // --- Separate transfer IEP clock completion ---
  const verified = student ? validISO(student.transferVerified) : '';
  const transferAllowed = Boolean(
    student && isTransfer(student) && verified && !validISO(student.transferIepDone) && held && held >= verified,
  );
  const transfer: TransferCyclePlan = {
    allowed: transferAllowed,
    proposedDoneDate: transferAllowed ? held : '',
    status: !transferAllowed ? 'not_applicable' : selection.includeTransferDone ? 'ready' : 'unselected',
    note: transferAllowed
      ? `Stops the 20-school-day transfer IEP clock using ${fmtDate(held)} (does not reset annual or triennial dates).`
      : '',
  };

  // --- Assemble validated Student patch ---
  const patch: Partial<Student> = {};
  if (blockers.length === 0) {
    if (annual.status === 'ready') {
      patch.annualDue = annual.proposedTarget;
      patch.annualStatutoryDue = annual.proposedStatutory;
    }
    if (triennial.status === 'ready') {
      patch.triennialDue = triennial.proposedTarget;
      patch.triennialStatutoryDue = triennial.proposedStatutory;
    }
    if (transfer.status === 'ready') {
      patch.transferIepDone = transfer.proposedDoneDate;
    }
  }

  const triennialPendingInput =
    triennial.status === 'needs_anchor' ||
    triennial.status === 'invalid_anchor' ||
    triennial.status === 'needs_reed_confirm';

  const canApply = blockers.length === 0 && !triennialPendingInput && Object.keys(patch).length > 0;

  return {
    student,
    qualification,
    blockers,
    annual,
    triennial,
    transfer,
    patch,
    canApply,
  };
}

/**
 * Validate and apply a post-meeting cycle update atomically inside `setData((d) => ...)`.
 * If validation fails against the live `AppData`, returns `data` unchanged (no-op).
 */
export function applyPostMeetingUpdate(
  data: AppData,
  meeting: IepMeeting,
  selection: PostMeetingSelection,
  options: { saveMeeting?: boolean; editing?: boolean; today?: string } = {},
): { next: AppData; applied: boolean; studentId: string; patch: Partial<Student>; plan: PostMeetingPlan } {
  const plan = planPostMeetingUpdate(data, meeting, selection, options.today ?? todayISO());
  if (!plan.canApply || !plan.student) {
    return { next: data, applied: false, studentId: '', patch: {}, plan };
  }
  const studentId = plan.student.id;
  const students = data.students.map((s) => (s.id === studentId ? { ...s, ...plan.patch } : s));
  let iepMeetings = data.iepMeetings;
  if (options.saveMeeting) {
    const exists = data.iepMeetings.some((m) => m.id === meeting.id);
    iepMeetings =
      options.editing && exists
        ? data.iepMeetings.map((m) => (m.id === meeting.id ? meeting : m))
        : [...data.iepMeetings, meeting];
  }
  return {
    next: { ...data, students, iepMeetings },
    applied: true,
    studentId,
    patch: plan.patch,
    plan,
  };
}
