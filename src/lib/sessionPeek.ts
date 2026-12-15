import { canonicalPersonId, type ProjectedWeekEvent } from './sessionWeekProjection';
import type { AppData, SessionDraftEntry } from './types';

export function opensPlan(event: ProjectedWeekEvent, today: string) {
  return event.date > today && event.kind === 'planned' && event.actionTargets.log?.kind === 'log-plan';
}

// Resolve sensitive details only for the open peek. Keep them off cards and hover bubbles.
export function sessionDetails(data: AppData, event: ProjectedWeekEvent) {
  const entries = new Map<string, Pick<SessionDraftEntry, 'attendance' | 'goals' | 'notes'>>();
  const notes = new Set<string>();
  if (!event.isDraft && event.logIds.length) {
    const ids = new Set(event.logIds);
    for (const log of data.sessionLogs) {
      if (!ids.has(log.id)) continue;
      entries.set(canonicalPersonId(data, log.studentId) || `anon-${log.id}-${entries.size}`, log);
      if (log.groupNotes) notes.add(log.groupNotes);
    }
  }
  for (const target of Object.values(event.actionTargets)) {
    if (target.kind !== 'resume-draft') continue;
    const draft = data.sessionDrafts.find(d => d.id === target.draftId)?.draft;
    if (!draft) continue;
    draft.entries.forEach((entry, i) => {
      entries.set(canonicalPersonId(data, entry.studentId) || `draft-anon-${target.draftId}-${i}`, entry);
    });
    if (draft.groupNotes) notes.add(draft.groupNotes);
  }
  const planNotes = event.planId && data.plannedSessions.find(p => p.id === event.planId)?.notes;
  return { entries, groupNotes: [...notes], planNotes };
}
