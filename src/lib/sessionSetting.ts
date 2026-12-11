// Single source of truth for effective planned-session settings.
// Adapts Individual / Group / blank settings to the effective eligible participant count
// on an occurrence while preserving Push-In, Evaluation, custom settings, and 0-participant plans.
// Never apply this to saved SessionLogs or SessionDrafts (clinical history stays as recorded).

import type { PlannedSession } from './types';

/**
 * Compute the effective planned setting for an occurrence with `participantCount` eligible participants.
 *
 * Rules:
 * - `participantCount <= 0` (or non-finite): returns trimmed `setting` unchanged.
 * - `'Group'` with 1 participant -> `'Individual'`.
 * - `'Individual'` with 2+ participants -> `'Group'`.
 * - Blank (`''` / null / undefined) -> `'Individual'` for 1 participant, `'Group'` for 2+.
 * - `'Push-In'`, `'Evaluation'`, and any custom setting -> preserved verbatim (trimmed).
 */
export function effectivePlannedSetting(
  setting: string | null | undefined,
  participantCount: number,
): string {
  const raw = typeof setting === 'string' ? setting.trim() : '';
  if (!Number.isFinite(participantCount) || participantCount <= 0) return raw;
  if (raw === '' || raw === 'Individual' || raw === 'Group') {
    return participantCount > 1 ? 'Group' : 'Individual';
  }
  return raw;
}

/**
 * Convenience wrapper computing the effective planned setting for a `PlannedSession`
 * (or date-scoped occurrence plan from `plansOn`).
 * Defaults `participantCount` to `plan.studentIds.length`.
 */
export function effectivePlanSetting(
  plan: Pick<PlannedSession, 'setting' | 'studentIds'>,
  participantCount = plan.studentIds.length,
): string {
  return effectivePlannedSetting(plan.setting, participantCount);
}
