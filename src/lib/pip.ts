import type { MascotPose } from '../components/Mascot';
import type { DashboardSummary } from './dashboard';
import { weekdayMon0 } from './dates';

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
/** "Three" for small counts, digits from 11 on; lower-case for mid-sentence use. */
export const countWord = (n: number, lower = false) => {
  const w = WORDS[n] ?? String(n);
  return lower ? w.toLowerCase() : w;
};

/** "3 weeks in a row with everyone seen" once the run is worth mentioning (2+ weeks). */
export const streakLine = (streak: number) => (streak >= 2 ? `${streak} weeks in a row with everyone seen.` : '');

/** Pip's birthday line for the Dashboard, from first names: one or two by name, three or more counted. */
export function birthdayLine(names: string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return `It's ${names[0]}'s birthday today.`;
  if (names.length === 2) return `${names[0]} and ${names[1]} have birthdays today.`;
  return `${countWord(names.length)} birthdays today.`;
}

/** The day Due soon last had an urgent item in it, so emptying it can be noticed later that same day. */
const ATTENTION_KEY = 'slp-attention-day';
export function noteAttention(day: string) {
  try {
    localStorage.setItem(ATTENTION_KEY, day);
  } catch {
    // Storage can be blocked; Pip just doesn't mention it.
  }
}
/** Pip's line for the rest of the day Due soon's urgent items were cleared; '' otherwise. */
export function clearedLine(d: DashboardSummary, day: string): string {
  if (d.attention.length > 0 || d.caseloadSize === 0) return '';
  try {
    return localStorage.getItem(ATTENTION_KEY) === day ? 'Everything urgent is cleared.' : '';
  } catch {
    return '';
  }
}

/**
 * Pip's pose and one line for the Dashboard greeting, from how the week is going.
 * Behind = fewer sessions logged than an even pace over the week's session days would have by now.
 */
export function pipGreeting(d: DashboardSummary, sessionDays: number, now: Date): { pose: MascotPose; line: string } {
  if (d.caseloadSize === 0) return { pose: 'calm', line: "Add your caseload and I'll keep track of who to see each week." };
  if (d.weekExpected === 0 && d.scheduledCount === 0) {
    return { pose: 'calm', line: "Set session frequencies on your caseload and I'll track who to see each week." };
  }
  if (d.weekType === 'No School') return { pose: 'sleep', line: 'No school this week. Enjoy the break.' };
  if (d.weekType === '') return { pose: 'calm', line: "Today is outside the school year, so there's nobody to see." };
  if (d.weekExpected === 0) return { pose: 'hello', line: 'No sessions expected this week. A good week to catch up on paperwork.' };
  const makeups = d.makeupsLeft ?? 0;
  // "Makeups" only while the Makeups owed list has someone on it. Otherwise these are sessions a student
  // needs by Friday to stay on pace (e.g. this week's log went to an earlier backlog), not makeups owed today.
  const owedNow = (d.behind ?? 0) > 0;
  const extra = (n: number, startsSentence = false) =>
    `${countWord(n, !startsSentence)} ${owedNow ? (n === 1 ? 'makeup' : 'makeups') : n === 1 ? 'catch-up session' : 'catch-up sessions'}`;
  const makeupNote = makeups > 0 ? `, including ${extra(makeups)}` : '';
  if (d.toSeeList.length === 0 && makeups > 0) {
    return { pose: 'hello', line: `Everyone's seen this week. ${extra(makeups, true)} still ${owedNow ? 'owed' : 'needed'}.` };
  }
  if (d.toSeeList.length === 0) {
    const streak = streakLine(d.streak);
    return { pose: 'celebrate', line: streak ? `Everyone's seen. That's ${streak}` : "Everyone's seen. Great week." };
  }

  const days = Math.max(1, sessionDays);
  const dow = weekdayMon0(now);
  const dueByNow = Math.floor((d.weekExpected * Math.min(dow, days)) / days);
  const left = d.toSeeList.length;
  if (d.weekLogged < dueByNow) {
    const total = d.toSee + makeups;
    const daysLeft = days - dow;
    return {
      pose: 'worried',
      line:
        daysLeft > 0
          ? `A little behind: ${countWord(total, true)} ${total === 1 ? 'session' : 'sessions'} left${makeupNote}, with ${countWord(daysLeft, true)} ${daysLeft === 1 ? 'day' : 'days'} to go. One at a time.`
          : `${countWord(total)} ${total === 1 ? 'session' : 'sessions'} still to log this week${makeupNote}. One at a time.`,
    };
  }
  const plus = makeups > 0 ? `, plus ${extra(makeups)}` : '';
  if (left === 1) return { pose: 'hello', line: `Just ${d.toSeeList[0].name} left to see this week${plus}.` };
  if (d.weekLogged === 0) return { pose: 'hello', line: `A fresh week. ${countWord(left)} students to see${plus}.` };
  return { pose: 'hello', line: `${countWord(left)} students left to see this week${plus}.` };
}
