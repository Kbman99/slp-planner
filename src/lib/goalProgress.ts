import { addDaysISO } from './dates';
import { parseScore } from './people';
import { GOAL_NUMBERS, levelText, type AppData, type Goal, type SessionLog } from './types';

const ALL_PCT_RE = /(\d+)\s*%/g;
const TO_PCT_RE = /\bto\s+(?:at\s+least\s+|no\s+more\s+than\s+|a\s+minimum\s+of\s+)?(\d+)\s*%/i;
const CUE_PCT_RE = /\b(?:with|at\s+least)\s+(?:at\s+least\s+|no\s+more\s+than\s+|a\s+minimum\s+of\s+)?(\d+)\s*%/i;

/** The goal's target accuracy, read from its text ("… with 80% accuracy"); null when it names none. */
export function goalCriterion(fullGoal: string): number | null {
  const matches = [...fullGoal.matchAll(ALL_PCT_RE)];
  if (!matches.length) return null;
  if (matches.length === 1) return Number(matches[0][1]);
  const cue = TO_PCT_RE.exec(fullGoal) ?? CUE_PCT_RE.exec(fullGoal);
  return cue ? Number(cue[1]) : Number(matches[matches.length - 1][1]);
}

export const isClosedGoal = (g: { status: Goal['status'] }) => g.status === 'Mastered' || g.status === 'Discontinued';

/** First unused Goal 1..10 slot among a student's active goals. */
export function nextGoalNumber(data: AppData, studentId: string): string {
  const used = new Set(data.goals.filter((g) => g.studentId === studentId && !isClosedGoal(g)).map((g) => g.goal));
  return GOAL_NUMBERS.find((n) => !used.has(n)) ?? '';
}

/** Confirmation dialog options for deleting a goal, noting any logged sessions that reference it. */
export function deleteGoalConfirm(data: AppData, g: Goal) {
  const used = data.sessionLogs.filter((l) => l.goals.some((x) => x.goalId === g.id)).length;
  return {
    title: `Delete "${g.nickname || g.goal || 'this goal'}"?`,
    message: used
      ? `Scores in ${used} logged ${used === 1 ? 'session' : 'sessions'} will stay. Their notes will show “IEP goal targets” in place of the goal name.`
      : undefined,
    confirmLabel: 'Delete goal',
    danger: true,
  };
}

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
