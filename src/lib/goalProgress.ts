import { addDaysISO } from './dates';
import { parseScore } from './people';
import { levelText, type Goal, type SessionLog } from './types';

/** The goal's target accuracy, read from its text ("… with 80% accuracy"); null when it names none. */
export function goalCriterion(fullGoal: string): number | null {
  const m = /(\d+)\s*%/.exec(fullGoal);
  return m ? Number(m[1]) : null;
}

export const isClosedGoal = (g: Goal) => g.status === 'Mastered' || g.status === 'Discontinued';

/** Adds masteredOn to a goal change: today when the status becomes Mastered, cleared when it moves off Mastered. */
export function stampMastered(prev: Goal | undefined, p: Partial<Goal>, todayISO: string): Partial<Goal> {
  if (p.status === undefined) return p;
  if (p.status === 'Mastered') return prev?.status === 'Mastered' ? p : { ...p, masteredOn: todayISO };
  return { ...p, masteredOn: '' };
}

/** "Goal 2 · /k/ initial words", falling back to the goal's opening words. */
export function goalTitle(g: Goal): string {
  const words = g.fullGoal.trim().split(/\s+/);
  const name = g.nickname.trim() || (words[0] ? words.slice(0, 8).join(' ') + (words.length > 8 ? '…' : '') : '');
  return [g.goal, name].filter(Boolean).join(' · ') || 'Untitled goal';
}

/** How an active goal is going, from its scored sessions. */
export type GoalTrend = 'atTarget' | 'climbing' | 'steady' | 'dipping' | 'early' | 'stale' | 'unscored';

/** Not worked on for this many days (and not at target) reads as needing a look. */
export const STALE_DAYS = 21;
/** A half-to-half change smaller than this many points reads as steady. */
const TREND_POINTS = 5;

export interface GoalProgress {
  goal: Goal;
  /** Scored sessions in date order, from the goal's start on. */
  points: { date: string; value: number; level: string; support: string; score: string }[];
  target: number | null;
  /** Rounded average of the last 3 scores; null with no scores. */
  recent: number | null;
  /** Latest session that targeted the goal, scored or not; '' when never. */
  lastWorked: string;
  trend: GoalTrend;
}

const avg = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length;

export function goalProgress(goal: Goal, logs: SessionLog[], todayISO: string): GoalProgress {
  const points: GoalProgress['points'] = [];
  let lastWorked = '';
  for (const l of logs) {
    if (!l.date || (goal.start && l.date < goal.start) || l.date > todayISO) continue;
    for (const s of l.goals) {
      if (s.goalId !== goal.id) continue;
      if (l.date > lastWorked) lastWorked = l.date;
      const value = parseScore(s.score);
      if (value !== null) points.push({ date: l.date, value, level: levelText(s), support: s.support, score: s.score });
    }
  }
  points.sort((a, b) => a.date.localeCompare(b.date));

  const values = points.map((p) => p.value);
  const target = goalCriterion(goal.fullGoal);
  const recent = values.length ? Math.round(avg(values.slice(-3))) : null;
  const half = Math.floor(values.length / 2);
  const change = half ? avg(values.slice(values.length - half)) - avg(values.slice(0, half)) : 0;

  const trend: GoalTrend =
    !lastWorked
      ? 'unscored'
      : target !== null && values.length >= 3 && recent! >= target
        ? 'atTarget'
        : lastWorked < addDaysISO(todayISO, -STALE_DAYS)
          ? 'stale'
          : values.length < 3
            ? 'early'
            : change >= TREND_POINTS
              ? 'climbing'
              : change <= -TREND_POINTS
                ? 'dipping'
                : 'steady';

  return { goal, points, target, recent, lastWorked, trend };
}
