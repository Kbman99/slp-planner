import { useMemo, useState } from 'react';
import { CalendarExportDialog } from '../components/CalendarExportDialog';
import { Page, Stat } from '../components/Page';
import { DataTable, type Column } from '../components/DataTable';
import { toOpts } from '../components/cells';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { newIepMeeting } from '../lib/defaults';
import { MONTH_NAMES, fmtDate, today } from '../lib/dates';
import { personName, personOptions } from '../lib/people';
import { IEP_CHECKLIST_ITEMS, iepMeetingDue, iepMeetingStats, monthOf } from '../lib/evals';
import { checklistColumns, progressColumn, withCurrent } from '../lib/evalColumns';
import type { IepChecklist, IepMeeting } from '../lib/types';

export default function IepMeetings() {
  const { data, add, patch, remove } = useStore();
  const [exporting, setExporting] = useState(false);
  const lists = data.settings.lists;
  const stats = iepMeetingStats(data.iepMeetings, today());

  const columns = useMemo((): Column<IepMeeting>[] => {
    const people = personOptions(data);
    const name = (id: string) => personName(data, id);
    return [
      {
        key: 'month',
        header: 'Month',
        kind: 'computed',
        width: 90,
        render: (r) => <b>{monthOf(r.date, MONTH_NAMES).toUpperCase()}</b>,
        sortValue: (r) => r.date,
        searchText: (r) => monthOf(r.date, MONTH_NAMES),
      },
      { key: 'done', header: 'Done', kind: 'check', width: 54 },
      { key: 'date', header: 'Meeting date', kind: 'date', width: 130 },
      {
        key: 'person',
        header: 'Student',
        kind: 'select',
        width: 190,
        options: (r) => withCurrent(people, r.person, name),
        sortValue: (r) => name(r.person),
        searchText: (r) => name(r.person),
      },
      { key: 'status', header: 'Status', kind: 'select', width: 110, options: toOpts(lists.iepStatus) },
      {
        key: 'iepDue',
        header: 'IEP due date',
        kind: 'computed',
        width: 100,
        render: (r) => fmtDate(iepMeetingDue(data, r)),
        sortValue: (r) => iepMeetingDue(data, r),
      },
      { key: 'meetingType', header: 'Meeting type', kind: 'select', width: 120, options: toOpts(lists.meetingType) },
      progressColumn<IepChecklist, IepMeeting>(),
      ...checklistColumns<IepChecklist, IepMeeting>('IEP MEETING CHECKLIST', IEP_CHECKLIST_ITEMS),
      { key: 'notes', header: 'Notes', kind: 'longtext', width: 240 },
    ];
  }, [data, lists]);

  return (
    <Page
      title="IEP Meetings"
      icon="🗓️"
      actions={
        <button type="button" className="btn" onClick={() => setExporting(true)}>
          📅 Export calendar
        </button>
      }
      stats={
        <>
          <Stat icon="✅" label="Meetings completed to date" value={stats.completed} color="var(--green)" />
          <Stat icon="⏳" label="Meetings remaining" value={stats.remaining} color="var(--purple)" />
          <Stat icon="🗓️" label="Meetings remaining this month" value={stats.thisMonth} color="var(--pink)" />
        </>
      }
    >
      <DataTable
        rows={data.iepMeetings}
        columns={columns}
        onPatch={(id, p) => patch('iepMeetings', id, p)}
        onAdd={() => add('iepMeetings', newIepMeeting())}
        onDelete={(r) => remove('iepMeetings', r.id, deletedLabel('IEP meeting', personName(data, r.person)))}
        addLabel="+ Add meeting"
        rowClass={(r) => (r.done ? 'row-grey' : undefined)}
        defaultSort={{ key: 'date', dir: 1 }}
        emptyText="No IEP meetings yet."
      />
      {exporting && <CalendarExportDialog onClose={() => setExporting(false)} />}
    </Page>
  );
}
