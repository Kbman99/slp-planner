import { CalendarDays, ChevronRight, Pencil, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CalendarExportDialog } from '../components/CalendarExportDialog';
import { Page, Stat } from '../components/Page';
import { DataTable, type Column } from '../components/DataTable';
import { IepMeetingForm } from '../components/IepMeetingForm';
import { Check, toOpts } from '../components/cells';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { newIepMeeting } from '../lib/defaults';
import { MONTH_NAMES, addDaysISO, fmtDate, fmtDowMD, fmtMD, mondayOf, today, toISO } from '../lib/dates';
import { personName, personOptions } from '../lib/people';
import { IEP_CHECKLIST_ITEMS, iepChecklistProgress, iepMeetingDue, iepMeetingStats, monthOf, noticeBy, slpSendsIepNotice } from '../lib/evals';
import { checklistColumns, progressColumn, withCurrent } from '../lib/evalColumns';
import { buildIepAgenda, openReedBy, reevalDueNote, type SchedulingNeed } from '../lib/iepAgenda';
import type { AppData, IepChecklist, IepMeeting } from '../lib/types';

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
      render: (r) => fmtDate(iepMeetingDue(data, r, todayISO)),
      sortValue: (r) => iepMeetingDue(data, r, todayISO),
    },
    { key: 'meetingType', header: 'Meeting type', kind: 'select', width: 120, options: toOpts(lists.meetingType) },
    progressColumn<IepChecklist, IepMeeting>('Progress', (r) => iepChecklistProgress(data, r)),
    ...checklistColumns<IepChecklist, IepMeeting>('IEP meeting checklist', IEP_CHECKLIST_ITEMS).map((col) =>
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

export default function IepMeetings() {
  const { data, patch, remove, setData } = useStore();
  const [exporting, setExporting] = useState(false);
  const [view, setView] = useState<'agenda' | 'table'>('agenda');
  const [editor, setEditor] = useState<{ meeting: IepMeeting; editing: boolean } | null>(null);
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

  const columns = useMemo(
    () => iepMeetingColumns(data, (id, p) => patch('iepMeetings', id, p), edit, nowISO),
    [data, patch, nowISO],
  );

  return (
    <Page
      title="IEP Meetings"
      actions={
        <>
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
        <IepAgenda data={data} now={now} onEdit={edit} onSchedule={create} />
      ) : (
        <DataTable
          rows={data.iepMeetings}
          columns={columns}
          onPatch={(id, p) => patch('iepMeetings', id, p)}
          onDelete={(r) => remove('iepMeetings', r.id, deletedLabel('IEP meeting', personName(data, r.person)))}
          rowClass={(r) => (r.done ? 'row-grey' : undefined)}
          defaultSort={{ key: 'date', dir: 1 }}
          emptyText="No IEP meetings yet. Use Add meeting to get started."
        />
      )}
      {editor && (
        <IepMeetingForm data={data} initial={editor.meeting} editing={editor.editing} onCancel={() => setEditor(null)}
          onSave={(meeting, student) => {
            // One change, so the meeting and the dates it moves are undone together.
            setData((d) => ({
              ...d,
              iepMeetings: editor.editing ? d.iepMeetings.map((m) => (m.id === meeting.id ? meeting : m)) : [...d.iepMeetings, meeting],
              students: student ? d.students.map((s) => (s.id === student.id ? { ...s, ...student.patch } : s)) : d.students,
            }), student ? `Updated ${personName(data, student.id)}’s due dates` : undefined);
            setEditor(null);
          }} />
      )}
      {exporting && <CalendarExportDialog onClose={() => setExporting(false)} />}
    </Page>
  );
}

function IepAgenda({ data, now, onEdit, onSchedule }: {
  data: AppData;
  now: Date;
  onEdit: (meeting: IepMeeting) => void;
  onSchedule: (need: SchedulingNeed) => void;
}) {
  const iso = toISO(now);
  const thisWeek = toISO(mondayOf(now));
  const { scheduling, attention, upcoming, copies, completed } = buildIepAgenda(data, iso);
  const name = (person: string) => personName(data, person) || 'No student picked';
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
    const reeval = m.done ? '' : [reevalDueNote(data, m.person), reed && `Recommended REED target ${fmtMD(reed)}`].filter(Boolean).join(' · ');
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
            {reeval && <span className="iep-row-detail">{reeval}</span>}
          </span>
          {note && <span className={tone}>{note}</span>}
          <ChevronRight className="iep-row-arrow" size={16} aria-hidden />
        </button>
      </li>
    );
  };
  return (
    <div className="iep-agenda">
      {scheduling.length > 0 && (
        <section aria-labelledby="iep-scheduling" data-area="needs-scheduling">
          <h2 id="iep-scheduling">Needs scheduling</h2>
          <ul className="iep-list">
            {scheduling.map((need) => (
              <li key={need.draft?.id ?? `${need.person}:${need.meetingType}:${need.due}`}>
                <button type="button" className="iep-row" onClick={() => onSchedule(need)}>
                  <span className={`iep-row-date${need.urgent || (need.due && need.due < iso) ? ' tone-danger' : ''}`}>
                    {need.urgent ? 'ASAP' : need.due ? `${need.due < iso ? 'Overdue' : 'Due'} ${fmtMD(need.due)}` : 'No date'}
                  </span>
                  <span><strong>{name(need.person)}</strong><span className="iep-row-detail">{need.note || need.meetingType || 'IEP meeting'}</span></span>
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
      <section aria-labelledby="iep-upcoming" data-area="upcoming-meetings">
        <h2 id="iep-upcoming">Upcoming meetings</h2>
        {upcoming.size ? Array.from(upcoming, ([week, meetings]) => (
          <div key={week} className="iep-week">
            <h3>{week === thisWeek ? 'This week' : 'Week of'} <span>{fmtMD(week)}–{fmtMD(addDaysISO(week, 6))}</span></h3>
            <ul className="iep-list">{meetings.map((m) => row(m))}</ul>
          </div>
        )) : <p className="muted">No upcoming meetings on the agenda.</p>}
      </section>
      <details className="iep-completed" data-area="completed-meetings">
        <summary>Completed meetings <span className="muted">{completed.length}</span></summary>
        {completed.length ? <ul className="iep-list">{completed.map((m) => row(m))}</ul> : <p className="muted">No completed meetings yet.</p>}
      </details>
    </div>
  );
}
