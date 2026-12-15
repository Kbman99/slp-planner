import { DueDate } from '../components/DueDate';
import { meetingMark } from '../lib/dueMarks';
import { CalendarDays, ChevronRight, Pencil, Plus, Search } from 'lucide-react';
import { useNav, useVisitState } from '../lib/nav';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarExportDialog } from '../components/CalendarExportDialog';
import { Page, Stat, useFindShortcut } from '../components/Page';
import { DataTable, type Column } from '../components/DataTable';
import { IepMeetingForm } from '../components/IepMeetingForm';
import { Check, toOpts } from '../components/cells';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { newIepMeeting } from '../lib/defaults';
import { MONTH_NAMES, addDaysISO, fmtDate, fmtDowMD, fmtMD, mondayOf, today, toISO } from '../lib/dates';
import { createPersonIndex, listName, nameMatches, personName, personOptions, slugName } from '../lib/people';
import { IEP_CHECKLIST_ITEMS, iepChecklistProgress, iepMeetingDue, iepMeetingStats, monthOf, noticeBy, slpSendsIepNotice } from '../lib/evals';
import { checklistColumns, progressColumn, withCurrent } from '../lib/evalColumns';
import { buildIepAgenda, openReedBy, reevalDueMarks, type SchedulingNeed } from '../lib/iepAgenda';
import { applyPostMeetingUpdate } from '../lib/meetingCycle';
import { track } from '../lib/telemetry';
import type { AppData, IepChecklist, IepMeeting, InitialEval, Student } from '../lib/types';

export function iepMeetingColumns(
  data: AppData,
  onPatch: (id: string, patch: Partial<IepMeeting>) => void,
  onEdit: (meeting: IepMeeting) => void,
  todayISO?: string,
): Column<IepMeeting>[] {
  const lists = data.settings.lists;
  const people = personOptions(data);
  const name = (id: string) => personName(data, id);
  return [
    {
      key: 'month',
      header: 'Month',
      kind: 'computed',
      width: 90,
      render: (r) => <b>{monthOf(r.date, MONTH_NAMES)}</b>,
      sortValue: (r) => r.date,
      searchText: (r) => monthOf(r.date, MONTH_NAMES),
    },
    { key: 'done', header: 'Done', kind: 'check', width: 54 },
    { key: 'date', header: 'Meeting date', kind: 'date', width: 130 },
    {
      key: 'person',
      header: 'Student',
      kind: 'select',
      width: 230,
      options: (r) => withCurrent(people, r.person, name),
      sortValue: (r) => name(r.person),
      searchText: (r) => name(r.person),
    },
    { key: 'status', header: 'Status', kind: 'select', width: 140, options: toOpts(lists.iepStatus) },
    {
      key: 'iepDue',
      header: 'IEP due date',
      kind: 'computed',
      width: 100,
      render: (r) => <DueDate mark={meetingMark(data, r, todayISO)} closed={r.done} full />,
      sortValue: (r) => iepMeetingDue(data, r, todayISO),
    },
    { key: 'meetingType', header: 'Meeting type', kind: 'select', width: 120, options: toOpts(lists.meetingType) },
    progressColumn<IepMeeting>((r) => iepChecklistProgress(data, r)),
    ...checklistColumns<IepChecklist, IepMeeting>('Meeting checklist', IEP_CHECKLIST_ITEMS).map((col) =>
      col.key === 'cl_sentNotice'
        ? {
            ...col,
            kind: 'computed' as const,
            cellClass: () => 'k-check',
            render: (r: IepMeeting) => {
              if (!slpSendsIepNotice(data, r.person)) {
                const cm = data.students.find((s) => s.id === r.person)?.caseManager;
                const label = cm ? `ARD notice handled by ${cm}` : 'ARD notice handled by case manager';
                return (
                  <span className="muted" title={label} aria-label={label}>
                    —
                  </span>
                );
              }
              const who = name(r.person);
              return (
                <Check
                  value={Boolean(r.checklist.sentNotice)}
                  onCommit={(v) => onPatch(r.id, { checklist: { ...r.checklist, sentNotice: v } })}
                  ariaLabel={who ? `Sent notice for ${who}` : 'Sent notice'}
                />
              );
            },
            sortValue: (r: IepMeeting) => (slpSendsIepNotice(data, r.person) ? (r.checklist.sentNotice ? 1 : 0) : -1),
            searchText: () => '',
          }
        : col,
    ),
    { key: 'notes', header: 'Notes', kind: 'longtext', width: 240 },
    {
      key: 'edit', header: '', kind: 'computed', width: 48,
      render: (r) => (
        <button type="button" className="icon-btn" aria-label={`Edit meeting for ${name(r.person) || 'unknown student'}`}
          onClick={() => onEdit(r)}><Pencil size={16} aria-hidden /></button>
      ),
    },
  ];
}

const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);

/**
 * Names for the agenda, by person id ('' when nobody is picked). Where grade, teacher and ID number don't tell two people
 * with one name apart, whether they're an initial eval or dismissed, or else their birthday, does.
 */
export function agendaNames(data: AppData): (person: string) => string {
  const index = createPersonIndex(data);
  const people: (Student | InitialEval)[] = [...data.students, ...data.initialEvals.filter((e) => index.find(e.id)?.rec === e)];
  const groups = new Map<string, (Student | InitialEval)[]>();
  for (const p of people) {
    const key = slugName(listName(data, p));
    const group = groups.get(key);
    if (group) group.push(p);
    else groups.set(key, [p]);
  }
  const traits: ((p: Student | InitialEval) => string)[] = [
    (p) => ('qualifies' in p ? 'initial eval' : p.dismissed ? 'dismissed' : ''),
    (p) => (p.dob ? `born ${fmtDate(p.dob)}` : ''),
  ];
  const names = new Map<string, string>();
  for (const group of groups.values()) {
    for (const p of group) {
      const trait = group.length > 1 && traits.find((of) => of(p) && group.every((o) => o === p || of(o) !== of(p)));
      names.set(p.id, trait ? listName(data, p, trait(p)) : listName(data, p));
    }
  }
  return (person) => names.get(index.canonicalId(person)) ?? '';
}

export default function IepMeetings() {
  const { data, patch, remove, setData } = useStore();
  const [exporting, setExporting] = useState(false);
  const [view, setView] = useState<'agenda' | 'table'>('agenda');
  const [query, setQuery] = useState('');
  const searched = useRef(false);
  const { params } = useNav();
  // The Calendar's Schedule link opens a new meeting once per visit: coming back to it (from the logger) must not open another.
  const [createUsed, setCreateUsed] = useVisitState('iep.createOn', false);
  useEffect(() => { if (params.createOn) setCreateUsed(true); }, [params.createOn]);
  const [editor, setEditor] = useState<{ meeting: IepMeeting; editing: boolean } | null>(() => {
    if (params.createOn && !createUsed) return {
      meeting: { ...newIepMeeting(), date: params.createOn, status: 'Tentative' }, editing: false,
    };
    const meeting = data.iepMeetings.find((m) => m.id === params.calendarRecordId);
    return meeting ? { meeting, editing: true } : null;
  });
  const edit = (meeting: IepMeeting) => setEditor({ meeting, editing: true });
  const create = (need?: SchedulingNeed) => {
    if (need?.draft) edit(need.draft);
    else setEditor({
      meeting: { ...newIepMeeting(), person: need?.person ?? '', meetingType: need?.meetingType ?? '', status: 'Tentative' },
      editing: false,
    });
  };
  const now = today();
  const nowISO = toISO(now);
  const stats = iepMeetingStats(data.iepMeetings, now);
  const nameOf = useMemo(() => agendaNames(data), [data]);

  // Ctrl+F (Cmd+F on a Mac) jumps to the search box of whichever view is showing, unless a panel is open.
  useFindShortcut();

  const find = (v: string) => {
    setQuery(v);
    if (v && !searched.current) {
      searched.current = true;
      track('feature', 'iep_search');
    }
  };

  const columns = useMemo(
    () => iepMeetingColumns(data, (id, p) => patch('iepMeetings', id, p), edit, nowISO),
    [data, patch, nowISO],
  );

  return (
    <Page
      title="Meetings"
      actions={
        <>
          {view === 'agenda' && (
            <label className="goal-search">
              <Search size={16} strokeWidth={2.4} aria-hidden />
              <input
                type="search"
                className="search"
                placeholder={`Find a student  (${IS_MAC ? 'Cmd' : 'Ctrl'}+F)`}
                aria-label="Find a student on the agenda"
                aria-keyshortcuts={IS_MAC ? 'Meta+F' : 'Control+F'}
                value={query}
                onChange={(e) => find(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Escape' && query) {
                    e.preventDefault();
                    e.stopPropagation();
                    setQuery('');
                  } else if (e.key === 'Enter' && query) {
                    // On to the results; Enter again opens the one in focus.
                    e.preventDefault();
                    document.querySelector<HTMLElement>('.iep-agenda .iep-row')?.focus();
                  }
                }}
              />
            </label>
          )}
          <div className="seg" role="group" aria-label="Meeting view">
            <button type="button" className={view === 'agenda' ? 'on' : ''} aria-pressed={view === 'agenda'} onClick={() => setView('agenda')}>Agenda</button>
            <button type="button" className={view === 'table' ? 'on' : ''} aria-pressed={view === 'table'} onClick={() => setView('table')}>Table</button>
          </div>
          <button type="button" className="btn" onClick={() => setExporting(true)}>
            <CalendarDays size={16} strokeWidth={2.2} aria-hidden /> Export calendar
          </button>
          <button type="button" className="btn btn-primary" onClick={() => create()}>
            <Plus size={16} strokeWidth={2.2} aria-hidden /> Add meeting
          </button>
        </>
      }
      stats={
        <>
          <Stat label={stats.completed === 1 ? 'meeting completed' : 'meetings completed'} value={stats.completed} />
          <Stat label={stats.remaining === 1 ? 'scheduled meeting still open' : 'scheduled meetings still open'} value={stats.remaining} />
          <Stat label="still open this month" value={stats.thisMonth} />
        </>
      }
    >
      {view === 'agenda' ? (
        <IepAgenda data={data} now={now} nameOf={nameOf} query={query} onClear={() => setQuery('')} onEdit={edit} onSchedule={create} />
      ) : (
        <DataTable
          rows={data.iepMeetings}
          columns={columns}
          onPatch={(id, p) => patch('iepMeetings', id, p)}
          onDelete={(r) => remove('iepMeetings', r.id, deletedLabel('meeting', personName(data, r.person)))}
          rowClass={(r) => (r.done ? 'row-grey' : undefined)}
          defaultSort={{ key: 'date', dir: 1 }}
          emptyText="No meetings yet. Use Add meeting to get started."
        />
      )}
      {editor && (
        <IepMeetingForm
          data={data}
          initial={editor.meeting}
          editing={editor.editing}
          nameOf={nameOf}
          onCancel={() => setEditor(null)}
          onSave={(meeting) => {
            setData((d) => ({
              ...d,
              iepMeetings: editor.editing ? d.iepMeetings.map((m) => (m.id === meeting.id ? meeting : m)) : [...d.iepMeetings, meeting],
            }));
            // A filter left on must not hide what was just saved.
            if (!nameMatches(nameOf(meeting.person), query)) setQuery('');
            setEditor(null);
          }}
          onApplyCycleUpdate={(meeting, selection, plan) => {
            if (!plan.canApply || !plan.student) return false;
            const label = `Updated ${personName(data, plan.student.id)}’s IEP dates`;
            // Validate and apply meeting + student cycle dates atomically so Undo reverses both together.
            const applied = setData((d) => {
              const liveMeeting = d.iepMeetings.find((row) => row.id === meeting.id);
              if (liveMeeting !== (editor.editing ? editor.meeting : undefined)) return d;
              return applyPostMeetingUpdate(d, meeting, selection, { saveMeeting: true, editing: editor.editing }).next;
            }, label);
            if (!applied) return false;
            if (!nameMatches(nameOf(meeting.person), query)) setQuery('');
            setEditor(null);
            return true;
          }}
        />
      )}
      {exporting && <CalendarExportDialog onClose={() => setExporting(false)} />}
    </Page>
  );
}

export function IepAgenda({ data, now, nameOf, query, onClear, onEdit, onSchedule }: {
  data: AppData;
  now: Date;
  /** Display name by person id, from agendaNames; the search matches what it shows. */
  nameOf: (person: string) => string;
  query: string;
  onClear: () => void;
  onEdit: (meeting: IepMeeting) => void;
  onSchedule: (need: SchedulingNeed) => void;
}) {
  const iso = toISO(now);
  const thisWeek = toISO(mondayOf(now));
  const agenda = useMemo(() => buildIepAgenda(data, iso), [data, iso]);
  const [completedOpen, setCompletedOpen] = useState(false);
  const searching = slugName(query) !== '';
  const keep = (person: string) => {
    if (!searching) return true;
    const label = nameOf(person);
    return label !== '' && nameMatches(label, query);
  };
  const scheduling = agenda.scheduling.filter((need) => keep(need.person));
  const attention = agenda.attention.filter(({ meeting }) => keep(meeting.person));
  const copies = agenda.copies.filter(({ meeting }) => keep(meeting.person));
  const completed = agenda.completed.filter((m) => keep(m.person));
  const upcoming = Array.from(agenda.upcoming, ([week, meetings]) => ({ week, meetings: meetings.filter((m) => keep(m.person)) }))
    .filter(({ meetings }) => meetings.length > 0);
  const found = scheduling.length + attention.length + copies.length + completed.length + upcoming.reduce((n, { meetings }) => n + meetings.length, 0);
  const name = (person: string) => nameOf(person) || 'No student picked';
  // Nothing found: the student may still be known, with nothing scheduled or due.
  const known = searching && !found ? personOptions(data).map((p) => p.value).filter(keep) : [];
  const only = known.length === 1 ? known[0] : '';
  const canAdd = only && !data.students.some((s) => s.id === only && s.dismissed);
  const typed = `“${query.trim()}”`;
  const row = (m: IepMeeting, note?: string, tone?: string) => {
    const sendsNotice = slpSendsIepNotice(data, m.person);
    const items = sendsNotice ? IEP_CHECKLIST_ITEMS : IEP_CHECKLIST_ITEMS.filter(([k]) => k !== 'sentNotice');
    const missing = items.filter(([key]) => !m.checklist[key]);
    const total = items.length;
    const prep = m.done ? '' : m.ready || !missing.length ? 'Ready' :
      `${total - missing.length} of ${total} done · Still open: ${missing[0][1]}`;
    const notice = noticeBy(data, m).date;
    const noticeNote = notice ? (notice < iso ? `Notice was due ${fmtMD(notice)}` : `Send notice by ${fmtMD(notice)}`) : '';
    const detail = [m.meetingType, m.status, prep].filter(Boolean).join(' · ');
    const reed = m.done ? '' : openReedBy(data, m.person);
    const reeval = m.done ? null : reevalDueMarks(data, m.person);
    return (
      <li key={m.id}>
        <button type="button" className="iep-row" onClick={() => onEdit(m)}>
          <span className="iep-row-date">{m.date ? fmtDowMD(m.date) : 'No date'}</span>
          <span>
            <strong>{name(m.person)}</strong>
            {(detail || noticeNote) && (
              <span className="iep-row-detail">
                {detail}
                {noticeNote && <span className={m.date >= iso ? (notice < iso ? 'tone-danger' : notice <= addDaysISO(iso, 5) ? 'tone-warning' : undefined) : undefined}>{detail && ' · '}{noticeNote}</span>}
              </span>
            )}
            {(reeval || reed) && (
              <span className="iep-row-detail">
                {reeval && <>Re-eval report due <DueDate mark={reeval.report} />{reeval.triennial && <> · Triennial <DueDate mark={reeval.triennial} /></>}</>}
                {reed && `${reeval ? ' · ' : ''}TEA recommends the REED by ${fmtDate(reed)}`}
              </span>
            )}
          </span>
          {note && <span className={tone}>{note}</span>}
          <ChevronRight className="iep-row-arrow" size={16} aria-hidden />
        </button>
      </li>
    );
  };
  return (
    <div className="iep-agenda">
      <p className="iep-search-status" role="status">
        {!searching ? ''
          : found ? `${found} ${found === 1 ? 'item' : 'items'} on the agenda for ${typed}`
            : only ? `${name(only)} has no meetings and nothing to schedule right now.`
              : known.length ? `${known.length} students match ${typed}, but none of them has a meeting or anything to schedule right now.`
                : `No students match ${typed}.`}
      </p>
      {searching && !found && (
        <div className="iep-search-empty" data-area="agenda-no-matches">
          {canAdd && <button type="button" className="btn" onClick={() => onSchedule({ person: only, meetingType: '', due: '' })}>Add a meeting</button>}
          <button type="button" className="btn btn-quiet" onClick={onClear}>Clear search</button>
        </div>
      )}
      {scheduling.length > 0 && (
        <section aria-labelledby="iep-scheduling" data-area="needs-scheduling">
          <h2 id="iep-scheduling">Needs scheduling</h2>
          <ul className="iep-list">
            {scheduling.map((need) => (
              <li key={need.draft?.id ?? `${need.person}:${need.meetingType}:${need.due}`}>
                <button type="button" className="iep-row" onClick={() => onSchedule(need)}>
                  <span className={`iep-row-date${need.urgent ? ' tone-warning' : need.due && need.due < iso ? ' tone-danger' : ''}`}>
                    {need.urgent ? 'ASAP' : need.mark && need.due ? <DueDate mark={need.mark} /> : need.due ? `${need.due < iso ? 'Overdue' : 'Due'} ${fmtDate(need.due)}` : 'No date'}
                  </span>
                  <span><strong>{name(need.person)}</strong><span className="iep-row-detail">{need.note || need.meetingType || 'Meeting'}</span></span>
                  <span className="iep-schedule-action">Schedule meeting</span>
                  <ChevronRight className="iep-row-arrow" size={16} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {attention.length > 0 && (
        <section aria-labelledby="iep-attention" data-area="meeting-attention">
          <h2 id="iep-attention">Needs attention</h2>
          <ul className="iep-list">
            {attention.map(({ meeting, due, late, past }) =>
              row(meeting, [late && `Scheduled after IEP deadline (${fmtMD(due)})`, past && 'Past meeting still open'].filter(Boolean).join(' · '),
                late ? 'tone-danger' : 'tone-warning'))}
          </ul>
        </section>
      )}
      {copies.length > 0 && (
        <section aria-labelledby="iep-copies" data-area="iep-copies-owed">
          <h2 id="iep-copies">Send parents the finished IEP</h2>
          <ul className="iep-list">
            {copies.map(({ meeting, due }) =>
              row(meeting, due ? `${due < iso ? 'Overdue ·' : 'Due'} ${fmtMD(due)}` : `Finalized ${fmtMD(meeting.finalizedDate!)}`, due && due < iso ? 'tone-danger' : 'tone-warning'))}
          </ul>
        </section>
      )}
      {(!searching || upcoming.length > 0) && (
        <section aria-labelledby="iep-upcoming" data-area="upcoming-meetings">
          <h2 id="iep-upcoming">Upcoming meetings</h2>
          {upcoming.length ? upcoming.map(({ week, meetings }) => (
            <div key={week} className="iep-week">
              <h3>{week === thisWeek ? 'This week' : 'Week of'} <span>{fmtMD(week)}–{fmtMD(addDaysISO(week, 6))}</span></h3>
              <ul className="iep-list">{meetings.map((m) => row(m))}</ul>
            </div>
          )) : <p className="muted">No upcoming meetings on the agenda.</p>}
        </section>
      )}
      {searching ? completed.length > 0 && (
        // Matches show without opening anything.
        <section aria-labelledby="iep-completed" data-area="completed-meetings">
          <h2 id="iep-completed">Completed meetings</h2>
          <ul className="iep-list">{completed.map((m) => row(m))}</ul>
        </section>
      ) : (
        <details className="iep-completed" data-area="completed-meetings" open={completedOpen} onToggle={(e) => setCompletedOpen(e.currentTarget.open)}>
          <summary>Completed meetings <span className="muted">{completed.length}</span></summary>
          {completed.length ? <ul className="iep-list">{completed.map((m) => row(m))}</ul> : <p className="muted">No completed meetings yet.</p>}
        </details>
      )}
    </div>
  );
}
