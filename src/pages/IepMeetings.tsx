import { CalendarDays } from 'lucide-react';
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
      ...checklistColumns<IepChecklist, IepMeeting>('IEP meeting checklist', IEP_CHECKLIST_ITEMS),
      { key: 'notes', header: 'Notes', kind: 'longtext', width: 240 },
    ];
  }, [data, lists]);

  return (
    <Page
      title="IEP Meetings"
      actions={
        <button type="button" className="btn" onClick={() => setExporting(true)}>
          <CalendarDays size={16} strokeWidth={2.2} /> Export calendar
        </button>
      }
      stats={
        <>
          <Stat label="meetings completed to date" value={stats.completed} />
          <Stat label="meetings remaining" value={stats.remaining} />
          <Stat label="meetings remaining this month" value={stats.thisMonth} />
        </>
      }
    >
      <DataTable
        rows={data.iepMeetings}
        columns={columns}
        onPatch={(id, p) => patch('iepMeetings', id, p)}
        onAdd={() => add('iepMeetings', newIepMeeting())}
        onDelete={(r) => remove('iepMeetings', r.id, deletedLabel('IEP meeting', personName(data, r.person)))}
        addLabel="Add meeting"
        rowClass={(r) => (r.done ? 'row-grey' : undefined)}
        defaultSort={{ key: 'date', dir: 1 }}
        emptyText="No IEP meetings yet. Use Add meeting to put the first one on the calendar."
      />
      {exporting && <CalendarExportDialog onClose={() => setExporting(false)} />}
    </Page>
  );
}
