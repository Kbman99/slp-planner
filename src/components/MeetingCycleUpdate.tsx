import { DueDate } from './DueDate';
import { cycleMark, dueText } from '../lib/dueMarks';
import { useState } from 'react';
import { IepAction } from './IepHistory';
import { ArrowRight, Check } from 'lucide-react';
import { fmtDate, todayISO, validISO } from '../lib/dates';
import {
  REED_ONLY_CONDITIONS,
  defaultPostMeetingSelection,
  planPostMeetingUpdate,
  type PostMeetingPlan,
  type PostMeetingSelection,
  type TriennialAnchorKind,
} from '../lib/meetingCycle';
import type { AppData, IepMeeting } from '../lib/types';

export interface MeetingCycleUpdateProps {
  data: AppData;
  meeting: IepMeeting;
  /** Optional injected today ISO date for deterministic tests; defaults to todayISO(). */
  today?: string;
  /** Optional override for the explicit apply button label. */
  applyLabel?: string;
  /**
   * Executes the validated update atomically inside `setData` with Undo.
   * Returns true when the update applied.
   */
  onApply: (selection: PostMeetingSelection, plan: PostMeetingPlan) => boolean;
  /** Navigates directly to this student's Goals tab for team-approved goal review. */
  onReviewGoals?: (studentId: string) => void;
}

const MANUAL_REPORT = 'manual:report';
const MANUAL_REED = 'manual:reed';

/**
 * Explicit post-meeting IEP cycle update panel used in both IEP Meetings and Snapshot Paperwork.
 * Previews current -> proposed planner targets separately from statutory limits, requires affirmative
 * triennial evaluation anchor confirmation, never overwrites newer cycles, and offers a direct
 * Review goals path without inventing or retiring clinical goals.
 */
export function MeetingCycleUpdate({
  data,
  meeting,
  today,
  applyLabel,
  onApply,
  onReviewGoals,
}: MeetingCycleUpdateProps) {
  const now = today ?? todayISO();
  const scopeKey = `${meeting.id}:${meeting.person}:${meeting.meetingType}`;
  const [state, setState] = useState<{
    scopeKey: string;
    selection: PostMeetingSelection;
    anchorChoice: string;
    appliedSummary: string;
  }>(() => ({
    scopeKey,
    selection: defaultPostMeetingSelection(meeting.meetingType),
    anchorChoice: '',
    appliedSummary: '',
  }));

  // Reset user selections cleanly when switching to a different meeting, student, or meeting type.
  const current =
    state.scopeKey === scopeKey
      ? state
      : {
          scopeKey,
          selection: defaultPostMeetingSelection(meeting.meetingType),
          anchorChoice: '',
          appliedSummary: '',
        };

  const updateState = (
    updater: (prev: typeof current) => Partial<typeof current>,
  ) => {
    setState((prev) => {
      const base =
        prev.scopeKey === scopeKey
          ? prev
          : {
              scopeKey,
              selection: defaultPostMeetingSelection(meeting.meetingType),
              anchorChoice: '',
              appliedSummary: '',
            };
      return { ...base, ...updater(base) };
    });
  };

  const plan = planPostMeetingUpdate(data, meeting, current.selection, now);
  const firstName = plan.student?.firstName || 'the student';
  const maxAnchorDate = validISO(meeting.date) && meeting.date < now ? meeting.date : now;

  const setAnchorChoice = (value: string) => {
    if (!value) {
      updateState((prev) => ({
        anchorChoice: '',
        appliedSummary: '',
        selection: {
          ...prev.selection,
          triennialAnchorKind: undefined,
          triennialAnchorDate: '',
          triennialEvalId: undefined,
          reedOnlyConfirmed: false,
        },
      }));
      return;
    }
    if (value === MANUAL_REPORT || value === MANUAL_REED) {
      const kind: TriennialAnchorKind = value === MANUAL_REED ? 'reed' : 'report';
      updateState((prev) => ({
        anchorChoice: value,
        appliedSummary: '',
        selection: {
          ...prev.selection,
          triennialAnchorKind: kind,
          triennialAnchorDate: '',
          triennialEvalId: undefined,
          reedOnlyConfirmed: false,
        },
      }));
      return;
    }
    const candidate = plan.triennial.candidates.find((c) => c.id === value);
    if (!candidate) return;
    updateState((prev) => ({
      anchorChoice: value,
      appliedSummary: '',
      selection: {
        ...prev.selection,
        triennialAnchorKind: candidate.kind,
        triennialAnchorDate: candidate.date,
        triennialEvalId: candidate.evalId,
        reedOnlyConfirmed: false,
      },
    }));
  };

  const proposed = {
    annualDue: plan.annual.proposedTarget, annualStatutoryDue: plan.annual.proposedStatutory,
    triennialDue: plan.triennial.proposedTarget, triennialStatutoryDue: plan.triennial.proposedStatutory,
  };
  const handleApply = () => {
    if (!plan.canApply) return;
    const parts = [
      plan.patch.annualDue && `annual ${dueText(cycleMark(proposed, 'annual', now))}`,
      plan.patch.triennialDue && `triennial ${dueText(cycleMark(proposed, 'triennial', now))}`,
      plan.patch.transferIepDone && `transfer IEP done ${fmtDate(plan.patch.transferIepDone)}`,
    ].filter(Boolean);
    const ok = onApply(current.selection, plan);
    if (ok) {
      updateState(() => ({
        appliedSummary: parts.length ? `Updated ${firstName}’s ${parts.join(' and ')}.` : `Updated ${firstName}’s dates.`,
      }));
    }
  };

  const isManualAnchor = current.anchorChoice === MANUAL_REPORT || current.anchorChoice === MANUAL_REED;
  const showReedAttestation =
    current.selection.includeTriennial && current.selection.triennialAnchorKind === 'reed';

  return (
    <div className="iep-cycle" data-area="post-meeting-cycle">
      <div className="iep-cycle-head">
        <h4>Next IEP cycle</h4>
        {plan.student && meeting.done && validISO(meeting.date) && meeting.date <= now &&
          ['Annual', 'Revision'].includes(meeting.meetingType) && (
            <IepAction key={scopeKey} student={plan.student} meeting={meeting} onReviewGoals={onReviewGoals} />
          )}
        {plan.student && onReviewGoals ? (
          <button
            type="button"
            className="link-btn"
            onClick={() => onReviewGoals(plan.student!.id)}
          >
            Review goals <ArrowRight size={14} strokeWidth={2.4} aria-hidden />
          </button>
        ) : null}
      </div>

      {plan.blockers.length > 0 ? (
        <div className="iep-cycle-messages">
          {plan.blockers.map((msg) => (
            <p key={msg} className="field-hint tone-warning">
              {msg}
            </p>
          ))}
        </div>
      ) : !plan.annual.allowed && !plan.triennial.allowed && !plan.transfer.allowed ? (
        <p className="field-hint">{plan.qualification.reason}</p>
      ) : (
        <div className="iep-cycle-rows">
          {plan.annual.allowed ? (
            <div className="iep-cycle-row">
              <label className="iep-done">
                <input
                  type="checkbox"
                  checked={current.selection.includeAnnual}
                  onChange={(e) =>
                    updateState((prev) => ({
                      appliedSummary: '',
                      selection: { ...prev.selection, includeAnnual: e.target.checked },
                    }))
                  }
                />
                <span>
                  {plan.annual.requiresExplicitConfirm
                    ? 'We also reviewed the annual IEP'
                    : 'Update the annual IEP target'}
                </span>
              </label>
              <div className="iep-cycle-preview">
                <span className="iep-cycle-dates">
                  <span>Annual dates</span>{' '}
                  <strong>{plan.annual.currentTarget ? plan.student && <DueDate mark={cycleMark(plan.student, 'annual', now)} both closed /> : 'Not set'}</strong>
                  {' → '}
                  <strong>{plan.annual.proposedTarget ? <DueDate mark={cycleMark(proposed, 'annual', now)} both closed /> : '—'}</strong>
                </span>
                {plan.annual.proposedStatutory ? (
                  <span className="field-hint">
                    Legal deadline is 365 days after the annual review.
                  </span>
                ) : null}
                {plan.annual.status !== 'ready' && plan.annual.note ? (
                  <span
                    className={`field-hint${plan.annual.status === 'blocked_newer' ? ' tone-warning' : ''}`}
                  >
                    {plan.annual.note}
                  </span>
                ) : null}
              </div>
            </div>
          ) : plan.qualification.reason ? (
            <p className="field-hint">{plan.qualification.reason}</p>
          ) : null}

          {plan.triennial.allowed ? (
            <div className="iep-cycle-row">
              <label className="iep-done">
                <input
                  type="checkbox"
                  checked={current.selection.includeTriennial}
                  onChange={(e) =>
                    updateState((prev) => ({
                      appliedSummary: '',
                      anchorChoice: e.target.checked ? prev.anchorChoice : '',
                      selection: {
                        ...prev.selection,
                        includeTriennial: e.target.checked,
                        ...(e.target.checked
                          ? {}
                          : {
                              triennialAnchorKind: undefined,
                              triennialAnchorDate: '',
                              triennialEvalId: undefined,
                              reedOnlyConfirmed: false,
                            }),
                      },
                    }))
                  }
                />
                <span>Update the triennial target</span>
              </label>

              {plan.triennial.incompleteReevals.map((inc) => (
                <p key={inc.evalId} className="field-hint tone-warning">
                  {inc.reason}
                </p>
              ))}

              {current.selection.includeTriennial ? (
                <div className="iep-cycle-tri-controls">
                  <label className="field">
                    Evaluation used for the triennial
                    <select
                      aria-label="Evaluation used for the triennial"
                      value={current.anchorChoice}
                      onChange={(e) => setAnchorChoice(e.target.value)}
                    >
                      <option value="">Choose a report or qualifying REED…</option>
                      {plan.triennial.candidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                      <option value={MANUAL_REPORT}>Enter a report date…</option>
                      <option value={MANUAL_REED}>Enter a REED date…</option>
                    </select>
                  </label>

                  {isManualAnchor ? (
                    <label className="field">
                      {current.anchorChoice === MANUAL_REED
                        ? 'REED completed'
                        : 'Written report completed'}
                      <input
                        type="date"
                        max={maxAnchorDate || undefined}
                        value={current.selection.triennialAnchorDate ?? ''}
                        onChange={(e) =>
                          updateState((prev) => ({
                            appliedSummary: '',
                            selection: {
                              ...prev.selection,
                              triennialAnchorDate: e.target.value,
                            },
                          }))
                        }
                      />
                    </label>
                  ) : null}

                  {showReedAttestation ? (
                    <label className="iep-done iep-cycle-attest">
                      <input
                        type="checkbox"
                        checked={Boolean(current.selection.reedOnlyConfirmed)}
                        onChange={(e) =>
                          updateState((prev) => ({
                            appliedSummary: '',
                            selection: { ...prev.selection, reedOnlyConfirmed: e.target.checked },
                          }))
                        }
                      />
                      <span>{REED_ONLY_CONDITIONS}</span>
                    </label>
                  ) : null}

                  <div className="iep-cycle-preview">
                    {plan.triennial.proposedTarget ? (
                      <>
                        <span className="iep-cycle-dates">
                          <span>Triennial dates</span>{' '}
                          <strong>
                            {plan.triennial.currentTarget ? plan.student && <DueDate mark={cycleMark(plan.student, 'triennial', now)} both closed /> : 'Not set'}
                          </strong>
                          {' → '}
                          <strong><DueDate mark={cycleMark(proposed, 'triennial', now)} both closed /></strong>
                        </span>
                        <span className="field-hint">
                          Legal deadline is 3 years after the evaluation.
                        </span>
                      </>
                    ) : null}
                    {plan.triennial.status !== 'ready' && plan.triennial.note ? (
                      <span
                        className={`field-hint${
                          plan.triennial.status === 'invalid_anchor' || plan.triennial.status === 'blocked_newer'
                            ? ' tone-warning'
                            : ''
                        }`}
                      >
                        {plan.triennial.note}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {plan.transfer.allowed ? (
            <div className="iep-cycle-row">
              <label className="iep-done">
                <input
                  type="checkbox"
                  checked={Boolean(current.selection.includeTransferDone)}
                  onChange={(e) =>
                    updateState((prev) => ({
                      appliedSummary: '',
                      selection: { ...prev.selection, includeTransferDone: e.target.checked },
                    }))
                  }
                />
                <span>Mark transfer IEP complete ({fmtDate(plan.transfer.proposedDoneDate)})</span>
              </label>
              <span className="field-hint">{plan.transfer.note}</span>
            </div>
          ) : null}

          <div className="iep-cycle-actions">
            <button
              type="button"
              className="btn btn-small btn-primary"
              disabled={!plan.canApply}
              onClick={handleApply}
            >
              {applyLabel ?? `Update ${firstName}’s dates`}
            </button>
            <span className="field-hint">
              Only the selected dates change. You can undo this update. Goals stay the same.
            </span>
          </div>
        </div>
      )}

      {current.appliedSummary ? (
        <p className="iep-cycle-applied tone-success" role="status">
          <Check size={15} strokeWidth={2.6} aria-hidden />
          <span>
            {current.appliedSummary}
            {plan.student && onReviewGoals ? (
              <>
                {' '}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => onReviewGoals(plan.student!.id)}
                >
                  Review {firstName}’s goals
                </button>
              </>
            ) : null}
          </span>
        </p>
      ) : null}
    </div>
  );
}
