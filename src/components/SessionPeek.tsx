import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { fmtDowMD, mondayOf, parseISO, today, todayISO, toISO } from '../lib/dates';
import { scoreLabel } from '../lib/people';
import { fmtClock, fmtRange } from '../lib/schedule';
import { liveDrafts, plannedOpenRequest } from '../lib/sessionDraft';
import { opensPlan, sessionDetails } from '../lib/sessionPeek';
import { projectSessionWeek, type ProjectedWeekEvent } from '../lib/sessionWeekProjection';
import { useStore } from '../lib/store';
import { track } from '../lib/telemetry';
import { levelText, type AppData, type SessionLog } from '../lib/types';
import { useLogSession } from './LogSession';
import { PlanSessionDrawer } from './PlanSessionDrawer';
import './SessionPeek.css';

export function peekContent(data: AppData, events: ProjectedWeekEvent[], event: ProjectedWeekEvent,
  select: (event: ProjectedWeekEvent) => void) {
  const index = events.indexOf(event);
  const { entries, groupNotes, planNotes } = sessionDetails(data, event);
  const move = (delta: number) => {
    const next = events[index + delta];
    if (!next) return;
    track('feature', 'session_peek', delta > 0 ? 'next' : 'prev');
    select(next);
  };
  return {
    onKeyDown(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      move(e.key === 'ArrowLeft' ? -1 : 1);
    },
    navigation: events.length > 1 && (
      <div className="peek-nav">
        <button className="icon-btn" type="button" aria-label="Previous session" aria-keyshortcuts="ArrowLeft"
          aria-disabled={index === 0} onClick={() => move(-1)}><ChevronLeft size={17} /></button>
        <span aria-live="polite">Session {index + 1} of {events.length}</span>
        <button className="icon-btn" type="button" aria-label="Next session" aria-keyshortcuts="ArrowRight"
          aria-disabled={index === events.length - 1} onClick={() => move(1)}><ChevronRight size={17} /></button>
      </div>
    ),
    notes: <>
      {planNotes && <div className="peek-line"><strong>Plan</strong> {planNotes}</div>}
      {groupNotes.map(note => <div className="peek-line" key={note}><strong>Group notes</strong> {note}</div>)}
    </>,
    student(id: string) {
      const entry = entries.get(id);
      if (!entry) return null;
      const status = event.participants.find(p => p.id === id)?.status;
      return <>
        {entry.attendance !== status?.label && entry.attendance !== status?.detail &&
          <div className="peek-line">{entry.attendance || 'Attendance not recorded'}</div>}
        {entry.goals.map((g, i) => {
          const objectives = g.objectives?.filter(o => o.score || o.notes);
          const meta = [levelText(g), g.rating, g.support].filter(Boolean).join(' · ');
          if (!g.score && !meta && !g.notes && !objectives?.length) return null;
          const goal = data.goals.find(x => x.id === g.goalId);
          return <div key={i} className="peek-line">
            <div className="peek-goal"><strong>{goal?.nickname || goal?.goal || 'Goal'}</strong>
              {g.score && <b>{scoreLabel(g.score)}</b>}</div>
            {meta && <div className="peek-meta">{meta}</div>}
            {g.notes}
            {objectives?.map(o => <div key={o.objectiveId}>
              {goal?.objectives?.find(x => x.id === o.objectiveId)?.text || 'Objective'} {scoreLabel(o.score)} {o.notes}
            </div>)}
          </div>;
        })}
        {entry.notes && <div className="peek-line">{entry.notes}</div>}
      </>;
    },
  };
}

type Selection = { events: ProjectedWeekEvent[]; event: ProjectedWeekEvent; editPlan: boolean };

// List rows share the grid's exact occurrence matching, including edits and partial groups.
export function useListPeek() {
  const { data } = useStore();
  const [selection, setSelection] = useState<Selection | null>(null);
  const show = useCallback((events: ProjectedWeekEvent[], event: ProjectedWeekEvent) => {
    const editPlan = opensPlan(event, todayISO());
    if (!editPlan) track('feature', 'session_peek', 'open');
    setSelection({ events, event, editPlan });
  }, []);
  const open = useCallback((date: string, matches: (e: ProjectedWeekEvent) => boolean) => {
    const week = projectSessionWeek({ data, monday: toISO(mondayOf(parseISO(date) ?? today())), todayIso: todayISO() });
    const events = !parseISO(date) ? week.undatedEvents : [...week.events, ...week.weekendEvents].filter(e => e.date === date);
    const event = events.find(matches);
    if (event) show(events, event);
  }, [data, show]);
  const openLog = useCallback((log: SessionLog) => {
    const draft = liveDrafts(data).find(d => d.draft.originalIds.includes(log.id));
    if (draft) open(draft.draft.date, e => Object.values(e.actionTargets).some(t => t.kind === 'resume-draft' && t.draftId === draft.id));
    else open(log.date, e => e.logIds.includes(log.id));
  }, [data, open]);
  return {
    open, show, openLog,
    panel: selection && <ListPeek selection={selection} setSelection={setSelection} />,
  };
}

function ListPeek({ selection, setSelection }: { selection: Selection; setSelection: (value: Selection | null) => void }) {
  const { data, patch } = useStore();
  const log = useLogSession();
  const dialog = useRef<HTMLDialogElement>(null);
  const { event, events, editPlan } = selection;
  const plan = data.plannedSessions.find(p => p.id === event.planId);
  const close = () => setSelection(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, [editPlan]);
  useLayoutEffect(() => { dialog.current?.scrollTo(0, 0); }, [event]);
  const act = (id: string) => {
    const target = event.actionTargets[id];
    if (target.kind === 'edit-plan') {
      dialog.current?.close();
      return setSelection({ ...selection, editPlan: true });
    }
    close();
    if (target.kind === 'log-plan') log(plannedOpenRequest(target.plan, target.date, { studentIds: target.studentIds }));
    else if (target.kind === 'resume-draft') log({ draftId: target.draftId });
    else log({ logId: target.logId });
  };
  const time = event.startMin == null ? 'No time recorded' : event.durationMin ? fmtRange(event.startMin, event.durationMin) : fmtClock(event.startMin);
  const when = [event.date ? fmtDowMD(event.date) : 'No date', time].join(' · ');
  if (editPlan && plan) return <PlanSessionDrawer data={data} initial={plan} isNew={false} onCancel={close}
    occurrence={event.actionTargets.log && { label: when, onLog: () => act('log') }}
    onSave={p => { patch('plannedSessions', p.id, p); track('feature', 'plan_session', 'edit'); close(); }} />;
  const peek = peekContent(data, events, event, next => setSelection({ ...selection, event: next }));
  return <dialog ref={dialog} className="swg-detail peek-dialog" aria-labelledby="peek-title" onCancel={close}
    onKeyDown={peek.onKeyDown} onClick={e => {
      if (e.target === e.currentTarget && !e.currentTarget.matches(':hover')) close();
    }}>
    {peek.navigation}
    <div className="swg-detail-head">
      <div className="swg-detail-titles" aria-live="polite">
        <h3 className="swg-detail-title" id="peek-title">{when}</h3>
        <div className="swg-detail-meta">{[event.statusLabel, event.settingLabel].filter(Boolean).join(' · ')}</div>
      </div>
      <button type="button" className="swg-detail-close" aria-label="Close session details" onClick={close}><X size={16} /></button>
    </div>
    {peek.notes}
    <ul className="swg-detail-roster">{event.participants.map(p => <li key={p.id} className="swg-detail-student">
      <div className="swg-detail-student-row"><strong>{p.name}</strong><span>{p.status.label}</span></div>
      {p.status.detail && <span className="peek-meta">{p.status.detail}</span>}
      {peek.student(p.id)}
    </li>)}</ul>
    <div className="swg-detail-actions">{event.actions?.map(a =>
      <button key={a.id} type="button" className={`swg-detail-btn${a.primary ? ' is-primary' : ''}`} onClick={() => act(a.id)}>{a.label}</button>)}</div>
  </dialog>;
}
