import type { Goal, SessionDraftBody } from './types';

/** What is still blank in a session being logged, in the order it appears on the page. Nothing here is required to save. */
export type GapField = 'setting' | 'minutes' | 'score' | 'objective' | 'level' | 'support' | 'rating' | 'notes';
export interface SessionGap {
  /** Matches the `data-gap` of the field that fills it. */
  id: string;
  field: GapField;
  /** Index of the student in the session; -1 for the session itself. */
  entry: number;
  /** `${studentId}-${goalId}`, the key the logger uses for a goal; '' when not about a goal. */
  goalKey: string;
  goalId: string;
  /** The objective's number within its goal, from 1. */
  objective?: number;
}

/** Fields the Finalize step fills in place; the rest send you back to the session. */
export const inFinalize = (g: SessionGap) => g.field === 'level' || g.field === 'support' || g.field === 'rating';

export function sessionGaps(
  d: SessionDraftBody,
  goals: Map<string, Goal>,
  opts: { seen: (attendance: string) => boolean; skippedGoals: Set<string>; skippedObjectives: Set<string> },
): SessionGap[] {
  const out: SessionGap[] = [];
  const anySeen = d.entries.some((e) => opts.seen(e.attendance));
  const session = (field: GapField) => out.push({ id: field, field, entry: -1, goalKey: '', goalId: '' });
  if (anySeen && !d.setting) session('setting');
  if (anySeen && d.minutes === null) session('minutes');

  d.entries.forEach((e, entry) => {
    if (!opts.seen(e.attendance)) return;
    const asked = e.goals.filter((g, gi) => !opts.skippedGoals.has(`${e.studentId}-${g.goalId || gi}`));
    // With no goals to score, the notes are the only record of what happened.
    if (!asked.length && !e.notes.trim()) {
      out.push({ id: `${e.studentId}:notes`, field: 'notes', entry, goalKey: '', goalId: '' });
      return;
    }
    e.goals.forEach((g, gi) => {
      const goalKey = `${e.studentId}-${g.goalId || gi}`;
      if (opts.skippedGoals.has(goalKey)) return;
      const add = (field: GapField) => out.push({ id: `${goalKey}:${field}`, field, entry, goalKey, goalId: g.goalId });
      const scored = new Set((g.objectives ?? []).filter((o) => o.score.trim() || o.notes.trim()).map((o) => o.objectiveId));
      const worked = Boolean(g.score.trim() || g.notes?.trim() || g.level || g.support || g.rating || scored.size);
      // Objective scores can stand in for the goal's own.
      if (!g.score.trim() && !scored.size) add('score');
      if (!worked) return;
      (goals.get(g.goalId)?.objectives ?? [])
        .filter((o) => o.status !== 'Mastered' && o.status !== 'Discontinued')
        .forEach((o, i) => {
          if (scored.has(o.id) || opts.skippedObjectives.has(`${goalKey}-${o.id}`)) return;
          out.push({ id: `${goalKey}:${o.id}`, field: 'objective', entry, goalKey, goalId: g.goalId, objective: i + 1 });
        });
      if (!g.level) add('level');
      if (!g.support) add('support');
      if (!g.rating) add('rating');
    });
  });
  return out;
}

/** "score", "objectives 1 and 3": the blanks of one goal in words. */
export function gapWords(gaps: SessionGap[]): string {
  const objectives = gaps.filter((g) => g.field === 'objective').map((g) => g.objective);
  const words: string[] = gaps.filter((g) => g.field !== 'objective').map((g) => g.field);
  if (objectives.length) {
    const list = objectives.length > 1 ? `${objectives.slice(0, -1).join(', ')} and ${objectives[objectives.length - 1]}` : objectives[0];
    words.splice(words[0] === 'score' ? 1 : 0, 0, `${objectives.length > 1 ? 'objectives' : 'objective'} ${list}`);
  }
  return words.join(', ');
}
