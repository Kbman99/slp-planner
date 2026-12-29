import { initialPeerMark } from '../lib/dueMarks';
import { DueDate } from '../components/DueDate';
import './studentLists.css';
import { Check, ChevronRight, Plus, UserPlus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Confetti } from '../components/Confetti';
import { ContactForm } from '../components/ContactForm';
import { DataTable, type Column } from '../components/DataTable';
import { useDialogs } from '../components/Dialog';
import { InitialEvalForm } from '../components/InitialEvalForm';
import { EmptyState, Mascot } from '../components/Mascot';
import { Page, Stat } from '../components/Page';
import { DateInput, toOpts } from '../components/cells';
import { datedItemPatch, syncEvalChecklistColumns } from '../components/evalChecklistDates';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { useNav, useVisitState } from '../lib/nav';
import { track } from '../lib/telemetry';
import { newInitialEval, newStudent, uid } from '../lib/defaults';
import { ageString, fmtDowMD, fmtMD, today, toISO } from '../lib/dates';
import { fullName } from '../lib/people';
import { INITIAL_EVAL_CHECKLIST_ITEMS, checklistCount, dueTone, nextChecklistItem, toneClass } from '../lib/evals';
import { caregiverColumns, checklistColumns } from '../lib/evalColumns';
import {
  QUALIFIES_CHOICES,
  addedThisYear,
  agendaItem,
  awaitingCaseload,
  buildInitialEvalAgenda,
  dueWords,
  qualifiesLabel,
  type AgendaItem,
  type InitialEvalAgenda,
} from '../lib/initialEvalAgenda';
import { threeYearsAfter, triennialPlanningTarget } from '../lib/texasRules';
import type { InitialEval, Settings, Student } from '../lib/types';

type Source = 'agenda' | 'table' | 'drawer' | 'link';

/** "7 of 11 · Next: Write report" (or "11 of 11" when every item is ticked). */
function progressText(ev: InitialEval) {
  const { done, total } = checklistCount(ev.checklist);
  const next = nextChecklistItem(ev.checklist, INITIAL_EVAL_CHECKLIST_ITEMS);
  return `${done} of ${total}${next ? ` · Next: ${next}` : ''}`;
}

/** Column definitions for the Initial Evals table view. */
export function buildInitialEvalColumns({
  settings,
  iso,
  studentIds,
  onOpen,
  onOpenStudent,
  onAddToCaseload,
  onPatch,
}: {
  settings: Settings;
  iso: string;
  studentIds: Set<string>;
  onOpen: (ev: InitialEval) => void;
  onOpenStudent: (studentId: string) => void;
  onAddToCaseload: (ev: InitialEval) => void;
  onPatch: (id: string, patch: Partial<InitialEval>) => void;
}): Column<InitialEval>[] {
  const lists = settings.lists;
  const item = (r: InitialEval) => agendaItem(r, settings, iso);
  const checks = syncEvalChecklistColumns<InitialEval['checklist'], InitialEval>(
    checklistColumns<InitialEval['checklist'], InitialEval>('Evaluation checklist', INITIAL_EVAL_CHECKLIST_ITEMS, 'Ready for the ARD'),
    iso,
  );
  return [
    {
      key: 'name',
      header: 'Student',
      kind: 'computed',
      width: 190,
      sticky: true,
      render: (r) => (
        <button type="button" className="link-btn ie-name" title={`Open ${fullName(r) || 'this eval'}`} onClick={() => onOpen(r)}>
          {fullName(r) || 'No name yet'}
        </button>
      ),
      sortValue: (r) => `${r.lastName} ${r.firstName}`.trim().toLowerCase(),
      searchText: fullName,
    },
    {
      key: 'evalDue',
      header: 'Eval due',
      kind: 'computed',
      width: 230,
      render: (r) => {
        const { due, tone, mark, stage } = item(r);
        if (!due) return <span className="ie-faint">Starts at consent</span>;
        const sub = dueWords(due, iso, tone);
        return <><DueDate mark={mark} closed={stage === 'decision' || stage === 'done'} />{sub && ' · ' + sub}</>;
      },
      cellClass: (r) => toneClass(item(r).tone) || undefined,
      sortValue: (r) => item(r).due,
      searchText: (r) => fmtDowMD(item(r).due) + ' ' + item(r).basis,
    },
    {
      key: 'progress',
      header: 'Progress',
      kind: 'computed',
      width: 260,
      render: (r) => <span className="ie-progress-cell">{progressText(r)}</span>,
      sortValue: (r) => {
        const { done, total } = checklistCount(r.checklist);
        return done / total;
      },
    },
    {
      key: 'consentDate',
      header: 'Consent',
      kind: 'date',
      width: 150,
      set: (v: string, r) => datedItemPatch(r, 'consent', v),
    },
    {
      key: 'peerReviewBy',
      header: 'Peer review by',
      kind: 'computed',
      width: 200,
      render: (r) => {
        const stage = item(r).stage;
        const tone = stage === 'consent' || stage === 'active' ? dueTone(r.peerReviewBy, iso) : '';
        return (
          <span className="ie-date-cell">
            <DateInput value={r.peerReviewBy} ariaLabel={`Peer review by for ${fullName(r) || 'this eval'}`}
              onCommit={(peerReviewBy) => onPatch(r.id, { peerReviewBy })} />
            {r.peerReviewBy && <span className={tone ? 'tone-warning' : undefined}>
              <DueDate mark={initialPeerMark(r, settings, iso)} closed={stage === 'decision' || stage === 'done'} />
            </span>}
          </span>
        );
      },
      sortValue: (r) => r.peerReviewBy,
      searchText: (r) => fmtDowMD(r.peerReviewBy),
    },
    {
      key: 'qualifies',
      header: 'Qualifies',
      kind: 'select',
      width: 170,
      options: QUALIFIES_CHOICES.map(({ value, label }) => ({ value, label })),
      searchText: (r) => qualifiesLabel(r.qualifies),
    },
    {
      key: 'caseload',
      header: 'Caseload',
      kind: 'computed',
      width: 170,
      render: (r) =>
        r.addedStudentId && studentIds.has(r.addedStudentId) ? (
          <button type="button" className="link-btn ie-on-caseload" onClick={() => onOpenStudent(r.addedStudentId)}>
            <Check size={16} strokeWidth={2.4} aria-hidden /> On caseload
          </button>
        ) : awaitingCaseload(r) ? (
          <button type="button" className="btn btn-small" disabled={!fullName(r)} title={fullName(r) ? undefined : 'Enter a name first'}
            onClick={() => onAddToCaseload(r)}>
            <UserPlus size={16} strokeWidth={2.2} aria-hidden /> Add to caseload
          </button>
        ) : null,
      sortValue: (r) => (r.addedStudentId ? 2 : awaitingCaseload(r) ? 1 : 0),
    },
    ...checks,
    { key: 'idNumber', header: 'Student ID', kind: 'text', width: 120 },
    { key: 'reason', header: 'Reason', kind: 'select', width: 170, options: toOpts(lists.initialEvalReason) },
    { key: 'dob', header: 'DOB', kind: 'date', width: 150 },
    { key: 'teacher', header: 'Teacher', kind: 'text', width: 130 },
    { key: 'grade', header: 'Grade', kind: 'select', width: 100, options: toOpts(lists.grade) },
    { key: 'referrer', header: 'Referred by', kind: 'text', width: 130 },
    { key: 'areasOfConcern', header: 'Areas of concern', kind: 'multi', width: 190, multiOptions: lists.areasOfConcern },
    { key: 'referralDate', header: 'Referral date', kind: 'date', width: 150 },
    { key: 'assessmentDate', header: 'Testing date', kind: 'date', width: 150 },
    { key: 'age', header: 'Age at testing', kind: 'computed', width: 150, render: (r) => ageString(r.dob, r.assessmentDate) },
    ...caregiverColumns<InitialEval>('caregiver1', 1),
    ...caregiverColumns<InitialEval>('caregiver2', 2),
    { key: 'notes', header: 'Notes', kind: 'longtext', width: 240 },
  ];
}

/** Title for the caregiver contact drawer launched from an initial evaluation. */
export function contactFormTitle(person: { firstName: string; lastName: string }): string {
  const name = fullName(person);
  return name ? `Log contact with ${name}'s family` : 'Log contact with the family';
}

export default function InitialEvals() {
  const { data, setData, add, patch, remove } = useStore();
  const { confirm } = useDialogs();
  const nav = useNav();
  const [view, setView] = useVisitState<'agenda' | 'table'>('view', 'agenda');
  const evalId = nav.params.calendarRecordId || nav.params.evalId;
  // Links from Calendar or Dashboard open the drawer once per visit: returning (e.g. from Back or the logger) must not reopen it.
  const [linkUsed, setLinkUsed] = useVisitState('initialEvals.linkOpen', false);
  useEffect(() => {
    if (nav.params.createOn || evalId) setLinkUsed(true);
  }, [nav.params.createOn, evalId]);
  const [editor, setEditor] = useState<{ ev: InitialEval; editing: boolean } | null>(() => {
    if (linkUsed) return null;
    if (nav.params.createOn) return { ev: { ...newInitialEval(), assessmentDate: nav.params.createOn }, editing: false };
    const ev = evalId ? data.initialEvals.find((e) => e.id === evalId) : undefined;
    return ev ? { ev, editing: true } : null;
  });
  const [contactFor, setContactFor] = useState<InitialEval | null>(null);
  const [moment, setMoment] = useState<{ key: number; studentId: string } | null>(null);
  const [confetti, setConfetti] = useState(false);
  const now = today();
  const iso = toISO(now);
  const { settings } = data;
  const agenda = useMemo(() => buildInitialEvalAgenda(data.initialEvals, settings, iso), [data.initialEvals, settings, iso]);
  const added = addedThisYear(data, now);

  const open = (ev: InitialEval, source: Source) => {
    setEditor({ ev, editing: true });
    track('feature', 'initial_eval', 'open', source);
  };
  const create = () => {
    setEditor({ ev: newInitialEval(), editing: false });
    track('feature', 'initial_eval', 'add_start');
  };

  useEffect(() => {
    if (!linkUsed && evalId && data.initialEvals.some((e) => e.id === evalId)) {
      track('feature', 'initial_eval', 'open', 'link');
    }
  }, [evalId]);

  const switchView = (v: 'agenda' | 'table') => {
    setView(v);
    track('feature', 'view', 'initial_evals', v);
  };

  const jumpTo = (id: string, stat: string) => {
    setView('agenda');
    track('feature', 'initial_eval', 'stat', stat);
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
  };

  const addToCaseload = (ev: InitialEval, source: Source) => {
    const name = fullName(ev);
    const student: Student = {
      ...newStudent(),
      firstName: ev.firstName,
      lastName: ev.lastName,
      idNumber: ev.idNumber ?? '',
      dob: ev.dob,
      teacher: ev.teacher,
      grade: ev.grade,
      caregiver1: { ...ev.caregiver1 },
      caregiver2: { ...ev.caregiver2 },
      goalAreas: [...ev.areasOfConcern],
      // The locked evaluation starts the three years: planner target 3 years − 1 day, legal limit 3 years.
      triennialDue: triennialPlanningTarget(ev.reportDate || ev.assessmentDate),
      triennialStatutoryDue: threeYearsAfter(ev.reportDate || ev.assessmentDate),
      speechOnly: Boolean(ev.speechOnly),
      notes: ev.notes,
      howAdded: 'My Initial Eval',
      dateAdded: iso,
    };
    const linked = { ...ev, addedStudentId: student.id };
    setData((d) => ({
      ...d,
      students: [...d.students, student],
      initialEvals: d.initialEvals.some((e) => e.id === ev.id)
        ? d.initialEvals.map((e) => (e.id === ev.id ? linked : e))
        : [...d.initialEvals, linked],
    }), `Added ${name} to caseload`);
    setEditor(null);
    setMoment({ key: Date.now(), studentId: student.id });
    setConfetti(true);
    track('feature', 'initial_eval', 'add_to_caseload', source);
  };

  const deleteEval = async (ev: InitialEval) => {
    const name = fullName(ev);
    const ok = await confirm({
      title: name ? `Delete ${name}'s initial eval?` : 'Delete this initial eval?',
      message: 'You can undo this right after.',
      confirmLabel: 'Delete eval',
      danger: true,
    });
    if (!ok) return;
    remove('initialEvals', ev.id, deletedLabel('initial eval', name));
    setEditor(null);
    track('feature', 'initial_eval', 'delete', 'drawer');
  };

  const openStudent = (studentId: string, edit?: boolean) =>
    nav.go('caseload', edit ? { studentId, edit: '1' } : { studentId }, 'link');

  const columns = useMemo(
    () =>
      buildInitialEvalColumns({
        settings,
        iso,
        studentIds: new Set(data.students.map((s) => s.id)),
        onOpen: (ev) => open(ev, 'table'),
        onOpenStudent: (id) => openStudent(id),
        onAddToCaseload: (ev) => addToCaseload(ev, 'table'),
        onPatch: (id, p) => patch('initialEvals', id, p),
      }),
    [data.students, settings, iso, patch],
  );

  const momentStudent = moment && data.students.find((s) => s.id === moment.studentId);
  const momentFirst = momentStudent ? momentStudent.firstName || fullName(momentStudent) : '';
  const empty = data.initialEvals.length === 0;

  return (
    <Page
      title="Initial Evals"
      stats={!empty && (
        <>
          {agenda.overdue > 0 && <Stat label="overdue" value={agenda.overdue} tone="danger" onClick={() => jumpTo('ie-urgent', 'overdue')} />}
          {agenda.soon > 0 && <Stat label="due in 2 weeks" value={agenda.soon} onClick={() => jumpTo('ie-urgent', 'soon')} />}
          <Stat label="open" value={agenda.open} />
          {added > 0 && <Stat label="added to caseload this year" value={added} />}
        </>
      )}
      actions={
        <>
          <div className="seg student-list-view" role="group" aria-label="Initial evals view">
            <button type="button" className={view === 'agenda' ? 'on' : ''} aria-pressed={view === 'agenda'} onClick={() => switchView('agenda')}>Agenda</button>
            <button type="button" className={view === 'table' ? 'on' : ''} aria-pressed={view === 'table'} onClick={() => switchView('table')}>Table</button>
          </div>
          <button type="button" className="btn btn-primary" onClick={create}>
            <Plus size={16} strokeWidth={2.2} aria-hidden /> Add referral
          </button>
        </>
      }
    >
      {moment && momentStudent && (
        <div key={moment.key} className="goal-moment ie-moment" role="status" data-area="caseload_added">
          <Mascot pose="celebrate" size={72} />
          <p>
            <strong>{momentFirst} is on your caseload</strong>
            <span>Add {momentFirst}&rsquo;s annual IEP date so the meeting shows up on time.</span>
          </p>
          <div className="ie-moment-actions">
            <button type="button" className="btn btn-small" onClick={() => openStudent(momentStudent.id)}>
              Open {momentFirst}&rsquo;s page
            </button>
            <button type="button" className="link-btn" onClick={() => openStudent(momentStudent.id, true)}>Add IEP dates</button>
          </div>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setMoment(null)}>
            <X size={16} strokeWidth={2.2} aria-hidden />
          </button>
        </div>
      )}
      {confetti && <Confetti from='[data-area="caseload_added"]' onDone={() => setConfetti(false)} />}

      {view === 'agenda' ? (
        empty ? (
          <div data-area="initial-evals-empty">
            <EmptyState title="When a referral comes in, add it here." pose="hello">
              I&rsquo;ll start the 45-school-day clock when consent arrives.
            </EmptyState>
          </div>
        ) : (
          <Agenda agenda={agenda} iso={iso} onOpen={(ev) => open(ev, 'agenda')} onAddToCaseload={(ev) => addToCaseload(ev, 'agenda')} />
        )
      ) : (
        <DataTable
          rows={data.initialEvals}
          columns={columns}
          onPatch={(id, p) => patch('initialEvals', id, p)}
          onDelete={(r) => remove('initialEvals', r.id, deletedLabel('initial eval', fullName(r)))}
          rowClass={(r) => (agendaItem(r, settings, iso).stage === 'done' ? 'row-grey' : undefined)}
          defaultSort={{ key: 'evalDue', dir: 1 }}
          rowLabel={fullName}
          rowNoun="initial eval"
          emptyText={`No referrals yet. Use Add referral when one comes in; the 45-school-day clock starts at consent.`}
        />
      )}

      {editor && (
        <InitialEvalForm
          data={data}
          initial={editor.ev}
          editing={editor.editing}
          onCancel={() => setEditor(null)}
          onSave={(ev) => {
            if (editor.editing) patch('initialEvals', ev.id, ev);
            else add('initialEvals', ev);
            setEditor(null);
            track('feature', 'initial_eval', editor.editing ? 'save' : 'add_done');
          }}
          onDelete={deleteEval}
          onAddToCaseload={(ev) => addToCaseload(ev, 'drawer')}
          onLogContact={(ev) => {
            setContactFor(ev);
            track('feature', 'initial_eval', 'log_contact');
          }}
          onOpenStudent={(id) => openStudent(id)}
        />
      )}
      {contactFor && (
        <ContactForm
          title={contactFormTitle(contactFor)}
          onCancel={() => setContactFor(null)}
          onSave={(draft) => {
            add('caregiverContacts', { id: uid(), ...draft, person: contactFor.addedStudentId || contactFor.id });
            setContactFor(null);
          }}
        />
      )}
    </Page>
  );
}

function Agenda({ agenda, iso, onOpen, onAddToCaseload }: {
  agenda: InitialEvalAgenda;
  iso: string;
  onOpen: (ev: InitialEval) => void;
  onAddToCaseload: (ev: InitialEval) => void;
}) {
  const { urgent, consent, active, decision, decided, overdue, soon } = agenda;
  const row = ({ ev, stage, due, tone, mark }: AgendaItem) => {
    const sub = dueWords(due, iso, tone);
    const detail = stage === 'done'
      ? [qualifiesLabel(ev.qualifies), ev.addedStudentId && 'On caseload'].filter(Boolean).join(' · ')
      : stage === 'consent'
        ? [ev.reason, ev.referralDate && `Referred ${fmtMD(ev.referralDate)}`].filter(Boolean).join(' · ')
        : ev.reason;
    const progress = stage !== 'done' && stage !== 'consent' ? checklistCount(ev.checklist) : null;
    const asking = stage === 'decision' && !ev.qualifies;
    const adding = awaitingCaseload(ev);
    return (
      <li key={ev.id} className="ie-item">
        <button type="button" className="ie-row" onClick={() => onOpen(ev)}>
          <span className={`ie-row-due ${toneClass(tone)}`}>
            {due ? <DueDate mark={mark} closed={stage === 'decision' || stage === 'done'} /> : <span className="ie-faint">{stage === 'consent' ? 'No consent yet' : 'No due date'}</span>}
            {sub && <span className="ie-row-sub">{sub}</span>}
          </span>
          <span className="ie-row-main">
            <strong>{fullName(ev) || 'No name yet'}</strong>
            {detail && <span className="iep-row-detail">{detail}</span>}
          </span>
          <span className="ie-row-progress">
            {progress && (
              <>
                <span className="ie-meter" aria-hidden>
                  <span style={{ width: `${100 * progress.done / progress.total}%` }} />
                </span>
                {progressText(ev)}
              </>
            )}
          </span>
          <span className="ie-row-tags">
            {ev.ready && stage !== 'done' && <span className="ie-ready-tag">Ready for the ARD</span>}
            {asking && <span className="ie-ask">Qualifies?</span>}
          </span>
          {!adding && <ChevronRight className="iep-row-arrow" size={16} aria-hidden />}
        </button>
        {adding && (
          <button type="button" className="btn btn-small ie-row-action" disabled={!fullName(ev)} onClick={() => onAddToCaseload(ev)}>
            <UserPlus size={16} strokeWidth={2.2} aria-hidden /> Add to caseload
          </button>
        )}
      </li>
    );
  };
  const section = (id: string, title: string, items: AgendaItem[], area: string) =>
    items.length > 0 && (
      <section id={id} aria-labelledby={`${id}-h`} data-area={area}>
        <h2 id={`${id}-h`}>{title} <span className="ie-section-count">{items.length}</span></h2>
        <ul className="iep-list">{items.map(row)}</ul>
      </section>
    );
  const urgentTitle = overdue && soon ? 'Overdue and due in 2 weeks' : overdue ? 'Overdue' : 'Due in 2 weeks';
  const nothingOpen = !urgent.length && !consent.length && !active.length && !decision.length;
  return (
    <div className="iep-agenda ie-agenda">
      {section('ie-urgent', urgentTitle, urgent, 'evals-due')}
      {section('ie-consent', 'Waiting on consent', consent, 'evals-consent')}
      {section('ie-active', 'In progress', active, 'evals-active')}
      {section('ie-decision-needed', 'Decision needed', decision, 'evals-decision')}
      {nothingOpen && <p className="muted">Nothing open. Every referral has a decision.</p>}
      <details className="iep-completed" data-area="evals-decided">
        <summary>Decided <span className="muted">{decided.length}</span></summary>
        {decided.length ? <ul className="iep-list">{decided.map(row)}</ul> : <p className="muted">No decided referrals yet.</p>}
      </details>
    </div>
  );
}
