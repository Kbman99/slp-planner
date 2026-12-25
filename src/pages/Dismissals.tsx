import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { COMPACT_TABLE_BELOW, DataTable, type Column } from '../components/DataTable';
import { Page } from '../components/Page';
import { toOpts } from '../components/cells';
import { uid } from '../lib/defaults';
import { fmtDate, todayISO } from '../lib/dates';
import { personName, studentOptions } from '../lib/people';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { DISMISSAL_REASONS, type AppData, type Dismissal } from '../lib/types';

const newDismissal = (studentId: string, date: string): Dismissal => ({ id: uid(), studentId, date, reason: '', notes: '' });

function columns(data: AppData): Column<Dismissal>[] {
  const stu = (r: Dismissal) => data.students.find((s) => s.id === r.studentId);
  const name = (r: Dismissal) => personName(data, r.studentId);
  return [
    {
      key: 'studentId',
      header: 'Student',
      kind: 'select',
      width: 240,
      narrowWidth: 160,
      options: studentOptions(data),
      sortValue: name,
      searchText: name,
    },
    { key: 'idNumber', header: 'ID number', kind: 'computed', hideBelow: 880, render: (r) => stu(r)?.idNumber ?? '', sortValue: (r) => stu(r)?.idNumber },
    // A narrow window drops DOB and Teacher first, then the ID number: the student column names who it is.
    { key: 'dob', header: 'DOB', kind: 'computed', hideBelow: COMPACT_TABLE_BELOW, render: (r) => fmtDate(stu(r)?.dob ?? ''), sortValue: (r) => stu(r)?.dob },
    { key: 'teacher', header: 'Teacher', kind: 'computed', hideBelow: COMPACT_TABLE_BELOW, render: (r) => stu(r)?.teacher ?? '', sortValue: (r) => stu(r)?.teacher },
    { key: 'grade', header: 'Grade', kind: 'computed', render: (r) => stu(r)?.grade ?? '', sortValue: (r) => stu(r)?.grade },
    { key: 'date', header: 'Dismissal date', kind: 'date' },
    { key: 'reason', header: 'Reason', kind: 'select', options: toOpts(DISMISSAL_REASONS) },
    { key: 'notes', header: 'Notes', kind: 'longtext', width: 240, narrowWidth: 170 },
  ];
}

export default function Dismissals() {
  const { data, add, patch, remove, setData } = useStore();
  const logged = new Set(data.dismissals.map((d) => d.studentId));
  const missing = data.students.filter((s) => s.dismissed && !logged.has(s.id));
  const logThem = () => {
    const t = todayISO();
    setData((d) => ({ ...d, dismissals: [...d.dismissals, ...missing.map((s) => newDismissal(s.id, t))] }));
  };
  return (
    <Page
      title="Dismissals"
      stats={
        missing.length ? (
          <div className="alert warn">
            <AlertTriangle size={16} strokeWidth={2.2} /> {missing.length} dismissed student{missing.length === 1 ? '' : 's'} not logged yet{' '}
            <button type="button" className="btn btn-small btn-primary" onClick={logThem}>
              Log them
            </button>
          </div>
        ) : (
          <div className="alert ok"><CheckCircle2 size={16} strokeWidth={2.2} /> All dismissals logged</div>
        )
      }
    >
      <DataTable
        rows={data.dismissals}
        columns={columns(data)}
        onPatch={(id, p) => patch('dismissals', id, p)}
        onAdd={() => add('dismissals', newDismissal('', todayISO()))}
        onDelete={(r) => remove('dismissals', r.id, deletedLabel('dismissal', personName(data, r.studentId)))}
        defaultSort={{ key: 'date', dir: -1 }}
        fitNarrow
        emptyText="No dismissals yet. Use Add row when a student leaves speech."
      />
    </Page>
  );
}
