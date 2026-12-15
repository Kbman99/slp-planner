import { DueDate } from '../components/DueDate';
import { reevalMark, cycleMark, peerMark } from '../lib/dueMarks';
import { Check, ChevronRight, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Page, Stat } from '../components/Page';
import { DataTable, type Column } from '../components/DataTable';
import { CaseloadEvalForm } from '../components/CaseloadEvalForm';
import { datedItemPatch, syncEvalChecklistColumns } from '../components/evalChecklistDates';
import { useDialogs } from '../components/Dialog';
import { EmptyState } from '../components/Mascot';
import { useStore } from '../lib/store';
import { useNav, useVisitState } from '../lib/nav';
import { track } from '../lib/telemetry';
import { deletedLabel } from '../lib/undo';
import { newCaseloadEval } from '../lib/defaults';
import { addDaysISO, fmtMD, toISO, today } from '../lib/dates';
import { listName, personName } from '../lib/people';
import {
  CASELOAD_EVAL_CHECKLIST_ITEMS,
  caseloadEvalIepDue,
  caseloadEvalStage,
  reevalLockDate,
  triennialFromLock,
  checklistCount,
  nextChecklistItem,
} from '../lib/evals';
import { checklistColumns } from '../lib/evalColumns';
import {
  RE_EVAL_LEAD_DAYS,
  RE_EVAL_SOON_DAYS,
  buildCaseloadEvalAgenda,
  dueWords,
  reEvalDraft,
  toneClass,
  type ReEvalAgenda,
  type ReEvalItem,
  type ReEvalSection,
} from '../lib/caseloadEvalAgenda';
import type { AppData, CaseloadEval, CaseloadEvalChecklist, Student } from '../lib/types';

type View = 'agenda' | 'table';

export default function CaseloadEvals() {
  const { data, add, patch, remove } = useStore();
  const { confirm } = useDialogs();
  const nav = useNav();
  const [view, setView] = useState<View>('agenda');
  // A Calendar link (Schedule, or a REED deadline) opens its new re-eval once per visit: coming back to it (from the
  // logger) must not open another, or saving it again would start a second re-eval.
  const createIntent = Boolean(nav.params.startReeval || nav.params.createOn);
  const [createUsed, setCreateUsed] = useVisitState('caseloadEvals.create', false);
  useEffect(() => { if (createIntent) setCreateUsed(true); }, [createIntent]);
  const [editor, setEditor] = useState<{ ev: CaseloadEval; editing: boolean; source: string } | null>(() => {
    if (createUsed) return null;
    if (nav.params.startReeval) {
      const student = data.students.find(s => s.id === nav.params.studentId);
      if (student) return { ev: reEvalDraft(student, data.settings), editing: false, source: 'needs' };
    }
    return nav.params.createOn
      ? { ev: { ...newCaseloadEval(), assessmentDate: nav.params.createOn }, editing: false, source: 'header' }
      : null;
  });
  const [fresh, setFresh] = useState<string | null>(null);
  const [doneOpen, setDoneOpen] = useState(false);
  const iso = toISO(today());
  const agenda = useMemo(() => buildCaseloadEvalAgenda(data, iso), [data, iso]);
  const name = (ev: CaseloadEval) => personName(data, ev.studentId);

  const edit = (ev: CaseloadEval, source: string = view) => setEditor({ ev, editing: true, source });
  const create = (student?: Student) => {
    setEditor({ ev: student ? reEvalDraft(student, data.settings) : newCaseloadEval(), editing: false, source: student ? 'needs' : 'header' });
    if (student) track('feature', 'caseload_eval', 'start_from_triennial');
  };

  // Deep link (e.g. from a Dashboard alert): open that re-eval's drawer.
  const linked = useRef('');
  useEffect(() => {
    const id = nav.params.calendarRecordId || nav.params.evalId;
    if (!id || linked.current === id) return;
    linked.current = id;
    const ev = data.caseloadEvals.find((e) => e.id === id);
    if (ev) edit(ev, 'link');
  }, [nav.params.calendarRecordId, nav.params.evalId, data.caseloadEvals]);

  // The just-finished row's check pops once, then settles.
  useEffect(() => {
    if (!fresh) return;
    const t = window.setTimeout(() => setFresh(null), 1600);
    return () => window.clearTimeout(t);
  }, [fresh]);

  const switchView = (v: View) => {
    setView(v);
    track('feature', 'view', 'caseloadEvals', v);
  };

  const jump = (section: ReEvalSection) => {
    track('feature', 'stat_jump', 'caseloadEvals', section);
    if (section === 'done') setDoneOpen(true);
    setView('agenda');
    // Wait for the agenda to render (it may be coming back from the table) before scrolling to the section.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = document.getElementById(`ce-${section}`);
      el?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      el?.focus({ preventScroll: true });
    }));
  };

  /** A locked re-eval (or a REED that needed no testing) resets the student's triennial: 3 years − 1 day from the lock. */
  const resetTriennial = (ev: CaseloadEval) => {
    const lock = reevalLockDate(ev);
    const student = data.students.find((s) => s.id === ev.studentId);
    const tri = student && lock ? triennialFromLock(student, lock) : null;
    if (student && tri) patch('students', student.id, tri);
  };

  const save = (ev: CaseloadEval) => {
    if (!editor) return;
    const wasDone = editor.editing && caseloadEvalStage(editor.ev) === 'done';
    if (editor.editing) patch('caseloadEvals', ev.id, ev);
    else add('caseloadEvals', ev);
    resetTriennial(ev);
    track('feature', 'caseload_eval', editor.editing ? 'edit' : 'add', editor.source);
    if (!wasDone && caseloadEvalStage(ev) === 'done') {
      track('feature', 'caseload_eval', 'done');
      setFresh(ev.id);
      setDoneOpen(true);
    }
    setEditor(null);
  };

  const deleteEval = async (ev: CaseloadEval) => {
    const who = name(ev);
    const ok = await confirm({
      title: who ? `Delete ${who}'s re-eval?` : 'Delete this re-eval?',
      message: 'You can undo this right after.',
      confirmLabel: 'Delete re-eval',
      danger: true,
    });
    if (!ok) return;
    remove('caseloadEvals', ev.id, deletedLabel('re-evaluation', who));
    track('feature', 'caseload_eval', 'delete');
    setEditor(null);
  };

  const overdue = agenda.overdue.length;
  const soon = agenda.soon.length;
  const waiting = agenda.consent.length;
  const done = agenda.done.length;

  return (
    <Page
      title="Caseload Evals"
      actions={
        <>
          <div className="seg" role="group" aria-label="Re-eval view">
            <button type="button" className={view === 'agenda' ? 'on' : ''} aria-pressed={view === 'agenda'} onClick={() => switchView('agenda')}>Agenda</button>
            <button type="button" className={view === 'table' ? 'on' : ''} aria-pressed={view === 'table'} onClick={() => switchView('table')}>Table</button>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => create()}>
            <Plus size={16} strokeWidth={2.2} aria-hidden /> Add re-eval
          </button>
        </>
      }
      stats={
        <>
          <Stat label="overdue" value={overdue} tone={overdue ? 'danger' : undefined} onClick={overdue ? () => jump('overdue') : undefined} />
          <Stat label={`due in ${RE_EVAL_SOON_DAYS} days`} value={soon} onClick={soon ? () => jump('soon') : undefined} />
          <Stat label="waiting on consent" value={waiting} onClick={waiting ? () => jump('consent') : undefined} />
          <Stat label="done" value={done} onClick={done ? () => jump('done') : undefined} />
        </>
      }
    >
      {view === 'agenda' ? (
        <ReEvalAgendaView data={data} agenda={agenda} iso={iso} fresh={fresh} doneOpen={doneOpen} onDoneToggle={setDoneOpen}
          onEdit={(ev) => edit(ev, 'agenda')} onStart={create} hasEvals={data.caseloadEvals.length > 0} />
      ) : (
        <ReEvalTable data={data} iso={iso} onEdit={(ev) => edit(ev, 'table')}
          onPatch={(id, p) => {
            patch('caseloadEvals', id, p);
            const ev = data.caseloadEvals.find((e) => e.id === id);
            if (ev) resetTriennial({ ...ev, ...p });
          }}
          onDelete={(r) => remove('caseloadEvals', r.id, deletedLabel('re-evaluation', name(r)))} />
      )}
      {editor && (
        <CaseloadEvalForm data={data} initial={editor.ev} editing={editor.editing} onSave={save}
          onDelete={editor.editing ? () => deleteEval(editor.ev) : undefined} onCancel={() => setEditor(null)} />
      )}
    </Page>
  );
}

function ReEvalAgendaView({ data, agenda, iso, fresh, doneOpen, onDoneToggle, onEdit, onStart, hasEvals }: {
  data: AppData;
  agenda: ReEvalAgenda;
  iso: string;
  fresh: string | null;
  doneOpen: boolean;
  onDoneToggle: (open: boolean) => void;
  onEdit: (ev: CaseloadEval) => void;
  onStart: (student: Student) => void;
  hasEvals: boolean;
}) {
  const row = ({ ev, name, due }: ReEvalItem) => {
    const isDone = caseloadEvalStage(ev) === 'done';
    const { done, total } = checklistCount(ev.checklist);
    const next = nextChecklistItem(ev.checklist, CASELOAD_EVAL_CHECKLIST_ITEMS);
    const words = isDone ? { text: due ? `Report due ${fmtMD(due)}` : 'Done', sub: '', tone: '' as const } : dueWords(due, iso);
    const peer = !isDone && ev.peerReviewBy ? dueWords(ev.peerReviewBy, iso, 7) : null;
    return (
      <li key={ev.id} className={fresh === ev.id ? 'is-fresh' : undefined}>
        <button type="button" className="iep-row ce-row" onClick={() => onEdit(ev)}>
          <span className={`ce-row-date ${toneClass(words.tone)}`}>
            {isDone && <span className="ce-done-check" aria-hidden><Check size={13} strokeWidth={3} /></span>}
            <span>
              {due ? <DueDate mark={reevalMark(ev, data, iso)} closed={isDone} /> : words.text || <span className="ce-faint">No consent date</span>}
              {words.sub && <span className="ie-row-sub ce-row-sub">{words.sub}</span>}
            </span>
          </span>
          <span>
            <strong>{name}</strong>
            <span className="iep-row-detail">
              {ev.reasons.join(', ') || 'Re-eval'}
              {' · '}
              {isDone ? 'Done' : <><b className="ce-num">{done}</b> of {total}{next && ` · Next: ${next}`}</>}
              {peer && (
                <span className={peer.tone ? 'tone-warning' : undefined}>
                  {' · '}Peer review <DueDate mark={peerMark(ev, data, iso)} />
                </span>
              )}
            </span>
          </span>
          {ev.ready && !isDone ? <span className="ce-ready-tag">Ready for the ARD</span> : <span />}
          <ChevronRight className="iep-row-arrow" size={16} aria-hidden />
        </button>
      </li>
    );
  };

  const section = (id: ReEvalSection, title: string, items: ReEvalItem[], area: string) =>
    items.length > 0 && (
      <section aria-labelledby={`ce-${id}`} data-area={area}>
        <h2 id={`ce-${id}`} tabIndex={-1}>{title} <span className="ce-h-count">{items.length}</span></h2>
        <ul className="iep-list">{items.map(row)}</ul>
      </section>
    );

  const allClear = agenda.open === 0 && agenda.needs.length === 0;
  return (
    <div className="iep-agenda ce-agenda">
      {allClear && (
        hasEvals ? (
          <div className={`ce-all-done-state${fresh ? ' is-fresh' : ''}`} data-area="all-re-evals-done">
            <EmptyState title="All re-evals done" pose="celebrate">
              Nothing is left open. Students whose triennial is within {RE_EVAL_LEAD_DAYS} days will show up here.
            </EmptyState>
          </div>
        ) : (
          <EmptyState title="No re-evals yet.">
            Use Add re-eval when one comes up. Students whose triennial is within {RE_EVAL_LEAD_DAYS} days show up here on their own.
          </EmptyState>
        )
      )}
      {section('overdue', 'Overdue', agenda.overdue, 'overdue-re-evals')}
      {section('soon', 'Due soon', agenda.soon, 'due-soon-re-evals')}
      {agenda.needs.length > 0 && (
        <section aria-labelledby="ce-needs" data-area="needs-re-eval">
          <h2 id="ce-needs" tabIndex={-1}>Needs a re-eval <span className="ce-h-count">{agenda.needs.length}</span></h2>
          <p className="ce-section-note">Triennial due within {RE_EVAL_LEAD_DAYS} days and no re-eval started.</p>
          <ul className="iep-list">
            {agenda.needs.map(({ student, due, reedBy }) => {
              const words = dueWords(due, iso);
              return (
                <li key={student.id}>
                  <button type="button" className="iep-row ce-row" onClick={() => onStart(student)}>
                    <span className={`ce-row-date ${toneClass(words.tone)}`}><DueDate mark={cycleMark(student, 'triennial', iso)} /></span>
                    <span>
                      <strong>{listName(data, student)}</strong>
                      <span className="iep-row-detail">Triennial IEP{student.meetingType && student.meetingType !== 'Triennial' ? ` · Meeting type: ${student.meetingType}` : ''}{reedBy && <span className={reedBy <= addDaysISO(iso, 14) ? 'tone-warning' : undefined}> · {reedBy < iso ? 'Recommended REED target passed' : 'Recommended REED target'} {fmtMD(reedBy)}</span>}</span>
                    </span>
                    <span className="iep-schedule-action">Start re-eval</span>
                    <ChevronRight className="iep-row-arrow" size={16} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {section('consent', 'Waiting on consent', agenda.consent, 'waiting-on-consent')}
      {section('active', 'In progress', agenda.active, 'in-progress-re-evals')}
      {agenda.done.length > 0 && (
        <details className="iep-completed" data-area="done-re-evals" open={doneOpen} onToggle={(e) => onDoneToggle(e.currentTarget.open)}>
          <summary id="ce-done" tabIndex={-1}>Done <span className="muted">{agenda.done.length}</span></summary>
          <ul className="iep-list">{agenda.done.map(row)}</ul>
        </details>
      )}
    </div>
  );
}

/** Column definitions for the Caseload Evals table view. */
export function buildCaseloadEvalColumns({
  data,
  iso,
  onEdit,
}: {
  data: AppData;
  iso: string;
  onEdit: (ev: CaseloadEval) => void;
}): Column<CaseloadEval>[] {
  const lists = data.settings.lists;
  const name = (r: CaseloadEval) => personName(data, r.studentId);
  const isDone = (r: CaseloadEval) => caseloadEvalStage(r) === 'done';
  const due = (r: CaseloadEval) => caseloadEvalIepDue(r, data, iso);
  // Checklist columns follow the work; consent and report stay in step with their dates.
  const checks = syncEvalChecklistColumns<CaseloadEvalChecklist, CaseloadEval>(
    checklistColumns<CaseloadEvalChecklist, CaseloadEval>('Checklist', CASELOAD_EVAL_CHECKLIST_ITEMS, 'Ready for the ARD'),
    iso,
  );
  return [
    {
      key: 'studentId',
      header: 'Student',
      kind: 'computed',
      width: 190,
      sticky: true,
      render: (r) => (
        <button type="button" className="link-btn ce-name" title={name(r) || undefined} onClick={() => onEdit(r)}>
          {name(r) || 'No student picked'}
        </button>
      ),
      sortValue: (r) => name(r),
      searchText: (r) => name(r),
    },
    {
      key: 'iepDue',
      header: 'Report due',
      kind: 'computed',
      width: 170,
      render: (r) => {
        const d = due(r);
        if (!d) return <span className="ce-faint">—</span>;
        if (isDone(r)) return <DueDate mark={reevalMark(r, data, iso)} closed />;
        const words = dueWords(d, iso);
        return <><DueDate mark={reevalMark(r, data, iso)} />{words.sub && ' · ' + words.sub}</>;
      },
      // Open re-evals first by due date; done ones last.
      sortValue: (r) => `${isDone(r) ? 1 : 0}|${due(r) || '9999-12-31'}`,
      cellClass: (r) => (isDone(r) ? undefined : toneClass(dueWords(due(r), iso).tone) || undefined),
    },
    {
      key: 'progress',
      header: 'Progress',
      kind: 'computed',
      width: 220,
      render: (r) => {
        const { done, total } = checklistCount(r.checklist);
        const next = nextChecklistItem(r.checklist, CASELOAD_EVAL_CHECKLIST_ITEMS);
        return (
          <span className="ce-progress">
            <b className="ce-num">{done}</b> of {total}
            {next ? <span className="muted"> · Next: {next}</span> : <span className="tone-success"> · Done</span>}
          </span>
        );
      },
      sortValue: (r) => {
        const { done, total } = checklistCount(r.checklist);
        return done / total;
      },
    },
    {
      key: 'consentDate',
      header: 'Consent date',
      kind: 'date',
      width: 140,
      set: ((v: string, r: CaseloadEval) => datedItemPatch(r, 'consent', v)) as Column<CaseloadEval>['set'],
    },
    { key: 'assessmentDate', header: 'Testing date', kind: 'date', width: 140 },
    { key: 'peerReviewBy', header: 'Peer review by', kind: 'date', width: 150, render: r => r.peerReviewBy && <DueDate mark={peerMark(r, data, iso)} closed={isDone(r)} /> },
    ...checks,
    { key: 'reasons', header: 'Reasons', kind: 'multi', width: 170, multiOptions: lists.caseloadEvalReason },
    { key: 'areasOfConcern', header: 'Areas of concern', kind: 'multi', width: 170, multiOptions: lists.areasOfConcern },
    { key: 'notes', header: 'Notes', kind: 'longtext', width: 240 },
  ];
}

function ReEvalTable({ data, iso, onEdit, onPatch, onDelete }: {
  data: AppData;
  iso: string;
  onEdit: (ev: CaseloadEval) => void;
  onPatch: (id: string, p: Partial<CaseloadEval>) => void;
  onDelete: (ev: CaseloadEval) => void;
}) {
  const columns = useMemo(() => buildCaseloadEvalColumns({ data, iso, onEdit }), [data, iso, onEdit]);

  return (
    <DataTable
      rows={data.caseloadEvals}
      columns={columns}
      onPatch={onPatch}
      onDelete={onDelete}
      rowLabel={(r) => personName(data, r.studentId)}
      rowNoun="re-evaluation"
      rowClass={(r) => (caseloadEvalStage(r) === 'done' ? 'row-grey' : undefined)}
      defaultSort={{ key: 'iepDue', dir: 1 }}
      emptyText="No re-evals yet. Use Add re-eval when one comes up."
    />
  );
}
