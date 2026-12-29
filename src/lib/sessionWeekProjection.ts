// Pure weekly timeline projection for Sessions.
// Projects eligible planned occurrences, saved logs (timed and untimed), and live drafts/edit drafts
// onto Monday–Friday while keeping weekend and undated records discoverable with real labels.

import { matchesPersonFilter } from './billing';
import { schoolClosureReason } from './calendarEvents';
import { addDaysISO, fmtDowMD, validISO } from './dates';
import { normalizePlannedOccurrence, normalizeStartMinute } from './defaults';
import { findPerson, listName, listShortName } from './people';
import { fmtClock, fmtRange, plansOn } from './schedule';
import { liveDrafts, plannedOccurrenceKey, samePlannedOccurrence } from './sessionDraft';
import { effectivePlanSetting } from './sessionSetting';
import type {
  SessionWeekDay,
  SessionWeekDayClosure,
  SessionWeekEvent,
  SessionWeekEventAction,
  SessionWeekEventKind,
  SessionWeekParticipant,
  SessionWeekParticipantStatus,
  SessionWeekStatusTone,
} from './sessionWeekGridGeometry';
import type { AppData, PlannedOccurrenceRef, PlannedSession, SessionDraft, SessionLog } from './types';

export type ProjectedEventActionTarget =
  | { kind: 'log-plan'; plan: PlannedSession; date: string; studentIds: string[] }
  | { kind: 'resume-draft'; draftId: string }
  | { kind: 'edit-log'; logId: string }
  | { kind: 'edit-plan'; planId: string };

export interface ProjectedWeekEvent extends SessionWeekEvent {
  /** Action payloads keyed by SessionWeekEventAction.id for invoking existing logger/plan helpers. */
  actionTargets: Record<string, ProjectedEventActionTarget>;
  planId?: string;
  planDate?: string;
  draftId?: string;
  logIds: string[];
  /** True when placed in the Mon–Fri grid; false for weekend or undated discoverability strips. */
  inWeekdayGrid: boolean;
  /** Real date or undated label for items outside Mon–Fri (e.g. 'Sat 12/12', 'No date'). */
  extraDateLabel?: string;
}

export interface SessionWeekProjection {
  monday: string;
  weekDays: string[];
  days: SessionWeekDay[];
  events: ProjectedWeekEvent[];
  weekendEvents: ProjectedWeekEvent[];
  undatedEvents: ProjectedWeekEvent[];
}

export interface ProjectSessionWeekOptions {
  data: AppData;
  /** Local ISO date of Monday for the displayed week ('YYYY-MM-DD'). */
  monday: string;
  /** Local ISO date of today ('YYYY-MM-DD'). */
  todayIso: string;
  /** Selected weekday ISO for header state. */
  selectedDay?: string;
  /** Optional person filter id (student or initial eval id; matches promoted evals). */
  who?: string;
}

type AttendanceCategory = 'seen' | 'makeup' | 'slp_miss' | 'excused' | 'incomplete';

interface ClassifiedAttendance {
  label: string;
  tone: SessionWeekStatusTone;
  detail?: string;
  category: AttendanceCategory;
}

interface ResolvedPerson {
  id: string;
  name: string;
  shortName: string;
}

interface SavedSessionGroup {
  key: string;
  logs: SessionLog[];
  date: string;
  startMinute: number | null;
  minutes: number | null;
  setting: string;
  plannedOccurrence: PlannedOccurrenceRef | null;
}

interface DraftSession {
  draft: SessionDraft;
  isEdit: boolean;
  date: string;
  startMinute: number | null;
  minutes: number | null;
  setting: string;
  plannedOccurrence: PlannedOccurrenceRef | null;
}

/**
 * Classify a saved log's attendance using Tracker + Billing semantics.
 * Never flags clinical skips (e.g., blank goal scores) as incomplete.
 */
function classifyAttendance(attendance: string, setting: string): ClassifiedAttendance {
  const trimmed = attendance.trim();
  if (trimmed === 'Present') {
    return { label: 'Present', tone: 'done', category: 'seen' };
  }
  if (trimmed === 'Makeup') {
    return { label: 'Makeup', tone: 'done', category: 'makeup' };
  }
  if (trimmed === 'SLP Absent' || trimmed === 'SLP Unavailable') {
    return { label: trimmed, tone: 'owed', detail: 'Makeup owed', category: 'slp_miss' };
  }
  if (trimmed) {
    return { label: trimmed, tone: 'neutral', detail: 'Excused', category: 'excused' };
  }
  if (setting === 'Evaluation') {
    return { label: 'Evaluation', tone: 'done', category: 'seen' };
  }
  return { label: 'No attendance', tone: 'owed', detail: 'Incomplete', category: 'incomplete' };
}

export function canonicalPersonId(data: Pick<AppData, 'students' | 'initialEvals'>, rawId: string): string {
  if (!rawId) return '';
  return findPerson(data as AppData, rawId)?.rec.id ?? rawId;
}

function resolvePerson(data: AppData, rawId: string): ResolvedPerson {
  if (!rawId) {
    return { id: '', name: '(no student)', shortName: '(no student)' };
  }
  const found = findPerson(data, rawId);
  if (!found) {
    return { id: rawId, name: 'Unknown student', shortName: 'Unknown' };
  }
  return {
    id: found.rec.id,
    name: listName(data, found.rec),
    shortName: listShortName(data, found.rec),
  };
}

function formatPlannedRefLabel(
  data: AppData,
  ref: PlannedOccurrenceRef,
  actualDate: string,
  actualStart: number | null,
  planHint?: PlannedSession,
): string | undefined {
  const plan = planHint ?? data.plannedSessions.find((p) => p.id === ref.planId);
  const plannedStart = normalizeStartMinute(ref.start ?? plan?.start);
  const plannedMinutes = plan && plan.minutes > 0 ? plan.minutes : null;
  const sameDate = actualDate === ref.date;
  const sameStart = plannedStart !== null && actualStart !== null && actualStart === plannedStart;
  if (sameDate && sameStart) return undefined;

  const timePart =
    plannedStart !== null
      ? plannedMinutes !== null
        ? fmtRange(plannedStart, plannedMinutes)
        : fmtClock(plannedStart)
      : '';
  if (!sameDate) {
    return `Planned ${[fmtDowMD(ref.date), timePart].filter(Boolean).join(' · ')}`;
  }
  if (timePart) {
    return `Planned ${timePart}`;
  }
  return undefined;
}

function deriveGroupTitle(participants: readonly SessionWeekParticipant[]): string {
  if (participants.length === 0) return 'Session';
  if (participants.length === 1) return participants[0].name;
  if (participants.length === 2) {
    return `${participants[0].shortName || participants[0].name} & ${participants[1].shortName || participants[1].name}`;
  }
  return `${participants[0].shortName || participants[0].name}, ${participants[1].shortName || participants[1].name} +${participants.length - 2}`;
}

function summarizeSavedGroup(logs: readonly SessionLog[]): {
  statusLabel: string;
  statusTone: SessionWeekStatusTone;
  kind: SessionWeekEventKind;
} {
  const classes = logs.map((l) => classifyAttendance(l.attendance, l.setting));
  if (classes.length === 1 && classes[0].label === 'Evaluation') {
    return { statusLabel: 'Evaluation', statusTone: 'done', kind: 'logged' };
  }

  let seen = 0;
  let makeup = 0;
  let slpMiss = 0;
  let excused = 0;
  let incomplete = 0;
  for (const c of classes) {
    if (c.category === 'seen') seen++;
    else if (c.category === 'makeup') makeup++;
    else if (c.category === 'slp_miss') slpMiss++;
    else if (c.category === 'excused') excused++;
    else incomplete++;
  }

  const totalSeen = seen + makeup;
  if (totalSeen === classes.length) {
    if (makeup === classes.length) return { statusLabel: 'Makeup', statusTone: 'done', kind: 'logged' };
    if (makeup > 0) return { statusLabel: 'Logged · Makeup', statusTone: 'done', kind: 'logged' };
    return { statusLabel: 'Logged', statusTone: 'done', kind: 'logged' };
  }
  if (slpMiss === classes.length) {
    const firstLabel = classes[0].label;
    const allSame = classes.every((c) => c.label === firstLabel);
    return { statusLabel: allSame ? firstLabel : 'Makeup owed', statusTone: 'owed', kind: 'missed' };
  }
  if (excused === classes.length) {
    const firstLabel = classes[0].label;
    const allSame = classes.every((c) => c.label === firstLabel);
    return { statusLabel: allSame ? firstLabel : 'Excused', statusTone: 'neutral', kind: 'missed' };
  }
  if (incomplete === classes.length) {
    return { statusLabel: 'No attendance', statusTone: 'owed', kind: 'missed' };
  }

  const parts: string[] = [];
  if (totalSeen > 0) parts.push(`${totalSeen} seen`);
  if (slpMiss > 0) parts.push(`${slpMiss} makeup owed`);
  if (excused > 0) parts.push(`${excused} excused`);
  if (incomplete > 0) parts.push(`${incomplete} incomplete`);
  const tone: SessionWeekStatusTone = slpMiss > 0 || incomplete > 0 ? 'owed' : totalSeen > 0 ? 'done' : 'neutral';
  return { statusLabel: parts.join(' · '), statusTone: tone, kind: 'mixed' };
}

function dayClosure(data: AppData, iso: string): SessionWeekDayClosure | null {
  const reason = schoolClosureReason(data.settings.tracker, iso);
  if (!reason || reason === 'weekend') return null;
  return reason === 'summer' ? { label: 'No school', note: 'Summer break' } : { label: 'No school' };
}

function matchesFilter(data: AppData, personIds: readonly string[], who: string): boolean {
  if (!who) return true;
  return personIds.some((id) => matchesPersonFilter(data, id, who));
}

function buildSavedGroupEvent(
  data: AppData,
  group: SavedSessionGroup,
  options: {
    idOverride?: string;
    planHint?: PlannedSession;
    inWeekdayGrid: boolean;
    extraDateLabel?: string;
  },
): ProjectedWeekEvent {
  const participants: SessionWeekParticipant[] = group.logs.map((l, idx) => {
    const person = resolvePerson(data, l.studentId);
    const classified = classifyAttendance(l.attendance, l.setting);
    return {
      id: person.id || `anon-${l.id}-${idx}`,
      name: person.name,
      shortName: person.shortName,
      status: {
        label: classified.label,
        tone: classified.tone,
        ...(classified.detail ? { detail: classified.detail } : {}),
      },
    };
  });

  const summary = summarizeSavedGroup(group.logs);
  const note = group.plannedOccurrence
    ? formatPlannedRefLabel(data, group.plannedOccurrence, group.date, group.startMinute, options.planHint)
    : undefined;

  const actions: SessionWeekEventAction[] = [{ id: 'edit', label: 'Edit session', primary: true }];
  const actionTargets: Record<string, ProjectedEventActionTarget> = {
    edit: { kind: 'edit-log', logId: group.logs[0].id },
  };
  const linkedPlan =
    group.plannedOccurrence &&
    (options.planHint ?? data.plannedSessions.find((p) => p.id === group.plannedOccurrence!.planId));
  if (linkedPlan) {
    actions.push({ id: 'edit-plan', label: 'Edit plan' });
    actionTargets['edit-plan'] = { kind: 'edit-plan', planId: linkedPlan.id };
  }

  return {
    id: options.idOverride ?? group.key,
    date: group.date,
    startMin: group.startMinute,
    durationMin: group.minutes,
    title: deriveGroupTitle(participants),
    kind: summary.kind,
    statusLabel: summary.statusLabel,
    statusTone: summary.statusTone,
    settingLabel: group.setting || undefined,
    note,
    participants,
    actions,
    actionTargets,
    planId: group.plannedOccurrence?.planId,
    planDate: group.plannedOccurrence?.date,
    logIds: group.logs.map((l) => l.id),
    inWeekdayGrid: options.inWeekdayGrid,
    extraDateLabel: options.extraDateLabel,
  };
}

function buildDraftEvent(
  data: AppData,
  draftSession: DraftSession,
  options: {
    idOverride?: string;
    planHint?: PlannedSession;
    inWeekdayGrid: boolean;
    extraDateLabel?: string;
  },
): ProjectedWeekEvent {
  const { draft, isEdit } = draftSession;
  const knownEntries = draft.draft.entries.filter((e) => Boolean(findPerson(data, e.studentId)));
  const entries = knownEntries.length > 0 ? knownEntries : draft.draft.entries;
  const participants: SessionWeekParticipant[] = entries.map((e, idx) => {
    const person = resolvePerson(data, e.studentId);
    const detailParts: string[] = [];
    if (e.attendance && e.attendance !== 'Present') detailParts.push(e.attendance);
    return {
      id: person.id || `draft-anon-${draft.id}-${idx}`,
      name: person.name,
      shortName: person.shortName,
      status: {
        label: isEdit ? 'Edit draft' : 'Draft',
        tone: 'accent',
        ...(detailParts.length ? { detail: detailParts.join(' · ') } : {}),
      },
    };
  });

  const plannedNote = draftSession.plannedOccurrence
    ? formatPlannedRefLabel(data, draftSession.plannedOccurrence, draftSession.date, draftSession.startMinute, options.planHint)
    : undefined;
  const note = [isEdit ? 'Editing saved session' : '', plannedNote ?? ''].filter(Boolean).join(' · ') || undefined;

  const actions: SessionWeekEventAction[] = [{ id: 'resume', label: 'Resume draft', primary: true }];
  const actionTargets: Record<string, ProjectedEventActionTarget> = {
    resume: { kind: 'resume-draft', draftId: draft.id },
  };
  const linkedPlan =
    draftSession.plannedOccurrence &&
    (options.planHint ?? data.plannedSessions.find((p) => p.id === draftSession.plannedOccurrence!.planId));
  if (linkedPlan) {
    actions.push({ id: 'edit-plan', label: 'Edit plan' });
    actionTargets['edit-plan'] = { kind: 'edit-plan', planId: linkedPlan.id };
  }

  return {
    id: options.idOverride ?? `draft:${draft.id}`,
    date: draftSession.date,
    startMin: draftSession.startMinute,
    durationMin: draftSession.minutes,
    title: deriveGroupTitle(participants),
    kind: 'draft',
    statusLabel: isEdit ? 'Edit draft' : 'Draft',
    statusTone: 'accent',
    settingLabel: draftSession.setting || undefined,
    note,
    isDraft: true,
    participants,
    actions,
    actionTargets,
    planId: draftSession.plannedOccurrence?.planId,
    planDate: draftSession.plannedOccurrence?.date,
    draftId: draft.id,
    logIds: [...draft.draft.originalIds],
    inWeekdayGrid: options.inWeekdayGrid,
    extraDateLabel: options.extraDateLabel,
  };
}

/**
 * Project one Monday–Friday week of planned occurrences, saved logs, and live drafts.
 * Pure function: does not mutate `data` and never infers plan fulfillment from date alone.
 */
export function projectSessionWeek(options: ProjectSessionWeekOptions): SessionWeekProjection {
  const { data, monday, todayIso, selectedDay = '', who = '' } = options;
  const weekDays = Array.from({ length: 5 }, (_, i) => addDaysISO(monday, i));
  const friday = weekDays[4];
  const saturday = addDaysISO(monday, 5);
  const sunday = addDaysISO(monday, 6);

  // 1. Live drafts & edit-draft suppression of saved logs so there is never a duplicate.
  const allLiveDrafts = liveDrafts(data);
  const supersededLogIds = new Set<string>();
  const draftSessions: DraftSession[] = allLiveDrafts.map((draft) => {
    for (const origId of draft.draft.originalIds) supersededLogIds.add(origId);
    const mins =
      typeof draft.draft.minutes === 'number' && Number.isFinite(draft.draft.minutes) && draft.draft.minutes > 0
        ? draft.draft.minutes
        : null;
    return {
      draft,
      isEdit: draft.draft.originalIds.length > 0,
      date: validISO(draft.draft.date),
      startMinute: normalizeStartMinute(draft.draft.startMinute),
      minutes: mins,
      setting: draft.draft.setting,
      plannedOccurrence: normalizePlannedOccurrence(draft.draft.plannedOccurrence),
    };
  });

  // 2. Group non-superseded saved logs into session groups.
  const groupMap = new Map<string, SessionLog[]>();
  for (const log of data.sessionLogs) {
    if (supersededLogIds.has(log.id)) continue;
    const key = log.groupId ? `group:${log.groupId}` : `log:${log.id}`;
    const list = groupMap.get(key);
    if (list) list.push(log);
    else groupMap.set(key, [log]);
  }

  const savedGroups: SavedSessionGroup[] = [];
  for (const [key, logs] of groupMap.entries()) {
    const date = validISO(logs.find((l) => validISO(l.date))?.date ?? '');
    const startMinute =
      logs.map((l) => normalizeStartMinute(l.startMinute)).find((m): m is number => m !== null) ?? null;
    const minutes =
      logs.map((l) => (typeof l.minutes === 'number' && Number.isFinite(l.minutes) && l.minutes > 0 ? l.minutes : null))
        .find((m): m is number => m !== null) ?? null;
    const setting = logs.find((l) => l.setting)?.setting ?? '';
    const plannedOccurrence =
      logs.map((l) => normalizePlannedOccurrence(l.plannedOccurrence)).find((r): r is PlannedOccurrenceRef => r !== null) ??
      null;
    savedGroups.push({ key, logs, date, startMinute, minutes, setting, plannedOccurrence });
  }

  // 3. Index explicitly linked saved groups and drafts by exact (planId, original occurrence date).
  const savedByOccKey = new Map<string, SavedSessionGroup[]>();
  for (const g of savedGroups) {
    if (!g.plannedOccurrence) continue;
    const k = plannedOccurrenceKey(g.plannedOccurrence);
    const arr = savedByOccKey.get(k);
    if (arr) arr.push(g);
    else savedByOccKey.set(k, [g]);
  }

  const draftsByOccKey = new Map<string, DraftSession[]>();
  for (const d of draftSessions) {
    if (!d.plannedOccurrence) continue;
    const k = plannedOccurrenceKey(d.plannedOccurrence);
    const arr = draftsByOccKey.get(k);
    if (arr) arr.push(d);
    else draftsByOccKey.set(k, [d]);
  }

  const consumedSavedKeys = new Set<string>();
  const consumedDraftIds = new Set<string>();
  const weekdayEvents: ProjectedWeekEvent[] = [];

  // 4. Project eligible current plans for Mon–Fri (and excused misses on single no-school days, not full break weeks).
  const tracker = data.settings.tracker;
  const isBreakWeek = tracker.noSchoolWeeks.includes(monday);
  const loggedOnDate = new Set<string>();
  for (const g of savedGroups) {
    if (!g.date) continue;
    for (const l of g.logs) {
      const cid = canonicalPersonId(data, l.studentId);
      if (cid) loggedOnDate.add(`${cid}|${g.date}`);
    }
  }
  for (const iso of weekDays) {
    const plans = plansOn(data, iso, todayIso);
    if (!isBreakWeek && tracker.noSchoolDays.includes(iso)) {
      const openData: AppData = {
        ...data,
        settings: {
          ...data.settings,
          tracker: { ...tracker, noSchoolDays: tracker.noSchoolDays.filter((d) => d !== iso) },
        },
      };
      const heldIds = new Set(plans.map((p) => p.id));
      for (const plan of plansOn(openData, iso, todayIso)) {
        if (heldIds.has(plan.id) || plan.everyWeeks === 0) continue;
        const missedIds = plan.studentIds.filter((id) => !loggedOnDate.has(`${id}|${iso}`));
        if (!missedIds.length || !matchesFilter(data, missedIds, who)) continue;
        const participants: SessionWeekParticipant[] = missedIds.map((id) => {
          const person = resolvePerson(data, id);
          return {
            id: person.id,
            name: person.name,
            shortName: person.shortName,
            status: { label: 'No school · Excused', tone: 'neutral' },
          };
        });
        weekdayEvents.push({
          id: `dayoff:${plan.id}:${iso}`,
          date: iso,
          startMin: plan.start,
          durationMin: plan.minutes,
          title: deriveGroupTitle(participants),
          kind: 'missed',
          statusLabel: 'No school · Excused',
          statusTone: 'neutral',
          settingLabel: effectivePlanSetting(plan) || undefined,
          participants,
          actions: [{ id: 'edit-plan', label: 'Edit plan' }],
          actionTargets: { 'edit-plan': { kind: 'edit-plan', planId: plan.id } },
          planId: plan.id,
          planDate: iso,
          logIds: [],
          inWeekdayGrid: true,
        });
      }
    }
    for (const plan of plans) {
      const occKey = plannedOccurrenceKey({ planId: plan.id, date: iso });
      const linkedSaved = savedByOccKey.get(occKey) ?? [];
      const linkedDrafts = draftsByOccKey.get(occKey) ?? [];

      const savedByStudent = new Map<string, { group: SavedSessionGroup; log: SessionLog }>();
      for (const g of linkedSaved) {
        for (const l of g.logs) {
          const cid = canonicalPersonId(data, l.studentId);
          if (cid && !savedByStudent.has(cid)) savedByStudent.set(cid, { group: g, log: l });
        }
      }

      const draftByStudent = new Map<string, { session: DraftSession; attendance: string }>();
      for (const d of linkedDrafts) {
        for (const e of d.draft.draft.entries) {
          const cid = canonicalPersonId(data, e.studentId);
          if (cid && !draftByStudent.has(cid)) draftByStudent.set(cid, { session: d, attendance: e.attendance });
        }
      }

      const remainingIds = plan.studentIds.filter((id) => !savedByStudent.has(id) && !draftByStudent.has(id));
      const allCovered = remainingIds.length === 0;
      const isPast = iso < todayIso;

      // Case A: Unlinked plan occurrence (no linked saved logs, no linked drafts).
      if (linkedSaved.length === 0 && linkedDrafts.length === 0) {
        if (!matchesFilter(data, plan.studentIds, who)) continue;
        const participants: SessionWeekParticipant[] = plan.studentIds.map((id) => {
          const person = resolvePerson(data, id);
          return {
            id: person.id,
            name: person.name,
            shortName: person.shortName,
            status: {
              label: isPast ? 'Not logged' : 'Planned',
              tone: isPast ? 'owed' : 'neutral',
            },
          };
        });
        weekdayEvents.push({
          id: `plan:${plan.id}:${iso}`,
          date: iso,
          startMin: plan.start,
          durationMin: plan.minutes,
          title: deriveGroupTitle(participants),
          kind: isPast ? 'missed' : 'planned',
          statusLabel: isPast ? 'Not logged' : 'Planned',
          statusTone: isPast ? 'owed' : 'neutral',
          settingLabel: effectivePlanSetting(plan) || undefined,
          participants,
          actions: [
            { id: 'log', label: 'Log session', primary: true },
            { id: 'edit-plan', label: 'Edit plan' },
          ],
          actionTargets: {
            log: { kind: 'log-plan', plan, date: iso, studentIds: [...plan.studentIds] },
            'edit-plan': { kind: 'edit-plan', planId: plan.id },
          },
          planId: plan.id,
          planDate: iso,
          logIds: [],
          inWeekdayGrid: true,
        });
        continue;
      }

      // Case B: All eligible students are covered by linked logs and/or linked drafts.
      // Emit each linked session/draft at its actual date & startMinute (preserving planned time label if different).
      if (allCovered) {
        if (linkedSaved.length === 1 && linkedDrafts.length === 0) {
          const g = linkedSaved[0];
          if (g.date === iso && g.startMinute === plan.start) {
            consumedSavedKeys.add(g.key);
            if (matchesFilter(data, g.logs.map((l) => l.studentId), who)) {
              weekdayEvents.push(
                buildSavedGroupEvent(data, g, {
                  idOverride: `plan:${plan.id}:${iso}`,
                  planHint: plan,
                  inWeekdayGrid: true,
                }),
              );
            }
          }
        } else if (linkedDrafts.length === 1 && linkedSaved.length === 0) {
          const d = linkedDrafts[0];
          if (d.date === iso && d.startMinute === plan.start) {
            consumedDraftIds.add(d.draft.id);
            if (matchesFilter(data, d.draft.draft.entries.map((e) => e.studentId), who)) {
              weekdayEvents.push(
                buildDraftEvent(data, d, {
                  idOverride: `plan:${plan.id}:${iso}`,
                  planHint: plan,
                  inWeekdayGrid: true,
                }),
              );
            }
          }
        }
        // Otherwise, step 5 emits each linked saved group and draft at its own actual date/startMinute.
        continue;
      }

      // Case C: Partial plan occurrence — some eligible students logged/in-draft, others still remaining.
      // Merge any same-slot (same date + same start) linked logs/drafts into this event so there is no overlap clone.
      const mergedSaved: SavedSessionGroup[] = [];
      for (const g of linkedSaved) {
        if (g.date === iso && g.startMinute === plan.start) {
          consumedSavedKeys.add(g.key);
          mergedSaved.push(g);
        }
      }
      const mergedDrafts: DraftSession[] = [];
      for (const d of linkedDrafts) {
        if (d.date === iso && d.startMinute === plan.start) {
          consumedDraftIds.add(d.draft.id);
          mergedDrafts.push(d);
        }
      }

      const plannedIdSet = new Set<string>(plan.studentIds);
      const allParticipantIds = new Set<string>(plan.studentIds);
      for (const g of mergedSaved) {
        for (const l of g.logs) {
          const cid = canonicalPersonId(data, l.studentId);
          if (cid) allParticipantIds.add(cid);
        }
      }
      for (const d of mergedDrafts) {
        for (const e of d.draft.draft.entries) {
          const cid = canonicalPersonId(data, e.studentId);
          if (cid) allParticipantIds.add(cid);
        }
      }

      if (!matchesFilter(data, [...allParticipantIds], who)) continue;

      let loggedCount = 0;
      let draftCount = 0;
      let hasOwed = false;

      const participants: SessionWeekParticipant[] = [...allParticipantIds].map((id) => {
        const person = resolvePerson(data, id);
        const draftHit = draftByStudent.get(id);
        const savedHit = savedByStudent.get(id);
        let status: SessionWeekParticipantStatus;

        if (draftHit) {
          draftCount++;
          const d = draftHit.session;
          const timeInfo =
            d.date !== iso
              ? `${fmtDowMD(d.date)}${d.startMinute !== null ? ` · ${fmtClock(d.startMinute)}` : ''}`
              : d.startMinute === null
                ? 'No time recorded'
                : d.startMinute !== plan.start
                  ? fmtClock(d.startMinute)
                  : '';
          const detail = [draftHit.attendance !== 'Present' ? draftHit.attendance : '', timeInfo]
            .filter(Boolean)
            .join(' · ');
          status = {
            label: d.isEdit ? 'Edit draft' : 'Draft',
            tone: 'accent',
            ...(detail ? { detail } : {}),
          };
        } else if (savedHit) {
          if (plannedIdSet.has(id)) loggedCount++;
          const classified = classifyAttendance(savedHit.log.attendance, savedHit.log.setting);
          if (classified.tone === 'owed') hasOwed = true;
          const g = savedHit.group;
          const timeInfo =
            g.date && g.date !== iso
              ? `Logged ${fmtDowMD(g.date)}${g.startMinute !== null ? ` · ${fmtClock(g.startMinute)}` : ''}`
              : g.startMinute === null
                ? 'No time recorded'
                : g.startMinute !== plan.start
                  ? `Logged ${fmtClock(g.startMinute)}`
                  : '';
          const detail = [classified.detail ?? '', timeInfo].filter(Boolean).join(' · ');
          status = {
            label: classified.label,
            tone: classified.tone,
            ...(detail ? { detail } : {}),
          };
        } else {
          if (isPast) hasOwed = true;
          status = {
            label: isPast ? 'Not logged' : 'Planned',
            tone: isPast ? 'owed' : 'neutral',
          };
        }

        return {
          id: person.id,
          name: person.name,
          shortName: person.shortName,
          status,
        };
      });

      const statusParts: string[] = [];
      if (loggedCount > 0) statusParts.push(`${loggedCount}/${plan.studentIds.length} logged`);
      if (draftCount > 0) statusParts.push(`${draftCount} draft`);
      if (loggedCount === 0 && draftCount > 0) statusParts.push(`${remainingIds.length} left`);
      const statusLabel = statusParts.join(' · ') || (isPast ? 'Not logged' : 'Planned');
      const statusTone: SessionWeekStatusTone = isPast || hasOwed ? 'owed' : 'accent';

      const remainingLabel =
        remainingIds.length === 1
          ? `Log ${resolvePerson(data, remainingIds[0]).shortName}`
          : `Log remaining (${remainingIds.length})`;

      const actions: SessionWeekEventAction[] = [{ id: 'log-remaining', label: remainingLabel, primary: true }];
      const actionTargets: Record<string, ProjectedEventActionTarget> = {
        'log-remaining': { kind: 'log-plan', plan, date: iso, studentIds: remainingIds },
      };

      for (const d of linkedDrafts) {
        const aid = `resume:${d.draft.id}`;
        actions.push({ id: aid, label: 'Resume draft' });
        actionTargets[aid] = { kind: 'resume-draft', draftId: d.draft.id };
      }
      for (const g of linkedSaved) {
        const aid = `edit:${g.logs[0].id}`;
        const label =
          linkedSaved.length === 1
            ? 'Edit logged'
            : `Edit ${resolvePerson(data, g.logs[0].studentId).shortName}`;
        actions.push({ id: aid, label });
        actionTargets[aid] = { kind: 'edit-log', logId: g.logs[0].id };
      }
      actions.push({ id: 'edit-plan', label: 'Edit plan' });
      actionTargets['edit-plan'] = { kind: 'edit-plan', planId: plan.id };

      weekdayEvents.push({
        id: `plan:${plan.id}:${iso}`,
        date: iso,
        startMin: plan.start,
        durationMin: plan.minutes,
        title: deriveGroupTitle(participants),
        kind: 'mixed',
        statusLabel,
        statusTone,
        settingLabel: effectivePlanSetting(plan) || undefined,
        participants,
        actions,
        actionTargets,
        planId: plan.id,
        planDate: iso,
        draftId: linkedDrafts[0]?.draft.id,
        logIds: linkedSaved.flatMap((g) => g.logs.map((l) => l.id)),
        inWeekdayGrid: true,
      });
    }
  }

  // 5. Project all remaining unconsumed saved groups and drafts into weekday grid, weekend strip, or undated strip.
  const weekendEvents: ProjectedWeekEvent[] = [];
  const undatedEvents: ProjectedWeekEvent[] = [];

  for (const g of savedGroups) {
    if (consumedSavedKeys.has(g.key)) continue;
    if (!matchesFilter(data, g.logs.map((l) => l.studentId), who)) continue;

    if (!g.date) {
      undatedEvents.push(buildSavedGroupEvent(data, g, { inWeekdayGrid: false, extraDateLabel: 'No date' }));
    } else if (g.date >= monday && g.date <= friday) {
      weekdayEvents.push(buildSavedGroupEvent(data, g, { inWeekdayGrid: true }));
    } else if (g.date === saturday || g.date === sunday) {
      weekendEvents.push(buildSavedGroupEvent(data, g, { inWeekdayGrid: false, extraDateLabel: fmtDowMD(g.date) }));
    }
  }

  for (const d of draftSessions) {
    if (consumedDraftIds.has(d.draft.id)) continue;
    if (!matchesFilter(data, d.draft.draft.entries.map((e) => e.studentId), who)) continue;

    if (!d.date) {
      undatedEvents.push(buildDraftEvent(data, d, { inWeekdayGrid: false, extraDateLabel: 'No date' }));
    } else if (d.date >= monday && d.date <= friday) {
      weekdayEvents.push(buildDraftEvent(data, d, { inWeekdayGrid: true }));
    } else if (d.date === saturday || d.date === sunday) {
      weekendEvents.push(buildDraftEvent(data, d, { inWeekdayGrid: false, extraDateLabel: fmtDowMD(d.date) }));
    }
  }

  // Sort each review sequence deterministically (by date, then startMin with untimed last).
  const byTime = (a: ProjectedWeekEvent, b: ProjectedWeekEvent) =>
    a.date.localeCompare(b.date) ||
    (a.startMin ?? 9999) - (b.startMin ?? 9999) ||
    a.id.localeCompare(b.id);
  weekdayEvents.sort(byTime);
  weekendEvents.sort(byTime);
  undatedEvents.sort(byTime);

  // 6. Build five Monday–Friday day headers with closure and concise daily summary.
  const days: SessionWeekDay[] = weekDays.map((iso) => {
    const dayEvs = weekdayEvents.filter((e) => e.date === iso);
    let logged = 0;
    let planned = 0;
    let drafts = 0;
    let notLogged = 0;
    for (const ev of dayEvs) {
      if (ev.isDraft || ev.kind === 'draft' || (ev.kind === 'mixed' && ev.logIds.length === 0)) drafts++;
      else if (ev.kind === 'planned') planned++;
      else if (ev.kind === 'missed' && ev.statusLabel === 'Not logged') notLogged++;
      else logged++;
    }
    const parts: string[] = [];
    if (logged > 0) parts.push(`${logged} logged`);
    if (drafts > 0) parts.push(`${drafts} draft`);
    if (planned > 0) parts.push(`${planned} planned`);
    if (notLogged > 0) parts.push(`${notLogged} not logged`);

    return {
      iso,
      isToday: iso === todayIso,
      isSelected: iso === selectedDay,
      closure: dayClosure(data, iso),
      summaryLabel: parts.join(' · ') || undefined,
    };
  });

  return {
    monday,
    weekDays,
    days,
    events: weekdayEvents,
    weekendEvents,
    undatedEvents,
  };
}

/**
 * Exact remaining eligible students for a planned occurrence on `iso`.
 * Uses exact `plannedOccurrence` references (never unsafe same-day suppression by date alone).
 */
export function remainingPlanStudents(
  data: Pick<AppData, 'sessionLogs' | 'students' | 'initialEvals'>,
  plan: Pick<PlannedSession, 'id' | 'studentIds'>,
  iso: string,
): string[] {
  const target = { planId: plan.id, date: iso };
  const loggedIds = new Set<string>();
  for (const l of data.sessionLogs) {
    if (samePlannedOccurrence(l.plannedOccurrence, target)) {
      const cid = canonicalPersonId(data, l.studentId);
      if (cid) loggedIds.add(cid);
    }
  }
  return plan.studentIds.filter((id) => !loggedIds.has(id));
}

const GROUP_SHARED_FIELDS = ['date', 'setting', 'minutes'] as const;

/**
 * Apply a Table-view edit to `sessionLogs`, keeping group-shared fields (`date`, `setting`,
 * `minutes`) consistent across every log in the same `groupId` while preserving each group's
 * exact `plannedOccurrence` and `startMinute` metadata.
 */
export function patchGroupSessionLogs(
  sessionLogs: SessionLog[],
  id: string,
  patch: Partial<SessionLog>,
): SessionLog[] {
  const row = sessionLogs.find((l) => l.id === id);
  if (!row) return sessionLogs;
  const shared = GROUP_SHARED_FIELDS.filter((k) => k in patch);
  if (!row.groupId || shared.length === 0) {
    return sessionLogs.map((l) => (l.id === id ? { ...l, ...patch } : l));
  }

  const siblings = sessionLogs.filter((l) => l.groupId === row.groupId);
  const canonicalStart =
    normalizeStartMinute(row.startMinute) ??
    siblings.map((l) => normalizeStartMinute(l.startMinute)).find((m): m is number => m !== null) ??
    null;
  const canonicalPlanRef =
    normalizePlannedOccurrence(row.plannedOccurrence) ??
    siblings.map((l) => normalizePlannedOccurrence(l.plannedOccurrence)).find((r): r is PlannedOccurrenceRef => r !== null) ??
    null;

  const groupPatch: Partial<SessionLog> = {};
  for (const k of shared) {
    Object.assign(groupPatch, { [k]: patch[k] });
  }

  return sessionLogs.map((l) => {
    if (l.id !== id && l.groupId !== row.groupId) return l;
    const next: SessionLog = l.id === id ? { ...l, ...patch } : { ...l, ...groupPatch };
    if (canonicalStart !== null) next.startMinute = canonicalStart;
    if (canonicalPlanRef) next.plannedOccurrence = canonicalPlanRef;
    return next;
  });
}
