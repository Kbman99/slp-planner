import { useMemo } from 'react';
import { Page } from '../components/Page';
import { DataTable, type Column } from '../components/DataTable';
import { DateInput, ProgressBar } from '../components/cells';
import { useStore } from '../lib/store';
import { useNav } from '../lib/nav';
import { fmtDate } from '../lib/dates';
import { sortStudents } from '../lib/people';
import { quarterSummary, reportNotExpected } from '../lib/evals';
import { QUARTERS, type ProgressReportMark, type Quarter, type Student } from '../lib/types';

const QUARTER_INFO: Record<Quarter, { label: string; short: string; color: string }> = {
  q1: { label: '1st quarter due', short: 'Q1', color: 'var(--yellow)' },
  q2: { label: '2nd quarter due', short: 'Q2', color: 'var(--red)' },
  q3: { label: '3rd quarter due', short: 'Q3', color: 'var(--purple)' },
  q4: { label: '4th quarter due', short: 'Q4', color: 'var(--pink)' },
};

const EMPTY_MARK: ProgressReportMark = { written: false, sent: false, notes: '' };

/** Table row: the student plus their progress-report marks (data.progressReports[student.id]). */
interface Row {
  id: string;
  student: Student;
  marks: Partial<Record<Quarter, ProgressReportMark>>;
}

export default function ProgressReports() {
  const { data, setData, setSettings, patch } = useStore();
  const nav = useNav();
  const due = data.settings.progressDue;

  const rows = useMemo(
    (): Row[] =>
      sortStudents(data.students.filter((s) => s.firstName || s.lastName)).map((s) => ({
        id: s.id,
        student: s,
        marks: data.progressReports[s.id] ?? {},
      })),
    [data.students, data.progressReports],
  );

  const columns = useMemo((): Column<Row>[] => {
    const quarterCols = (q: Quarter): Column<Row>[] => {
      const group = `${QUARTER_INFO[q].short} · due ${fmtDate(due[q])}`;
      const cellClass = (r: Row) => (reportNotExpected(r.student, due[q]) ? 'late' : undefined);
      const field = <K extends keyof ProgressReportMark>(
        k: K,
        header: string,
        kind: 'check' | 'text',
        width: number,
      ): Column<Row> => ({
        key: `${q}_${k}`,
        header,
        kind,
        width,
        group,
        cellClass,
        get: (r) => (r.marks[q] ?? EMPTY_MARK)[k],
        set: (v: ProgressReportMark[K], r) => ({ marks: { ...r.marks, [q]: { ...(r.marks[q] ?? EMPTY_MARK), [k]: v } } }),
      });
      return [field('written', 'Written', 'check', 70), field('sent', 'Sent to caregiver', 'check', 80), field('notes', 'Notes', 'text', 160)];
    };
    return [
      {
        key: 'first',
        header: 'First name',
        kind: 'computed',
        width: 110,
        sticky: true,
        render: (r) => r.student.firstName,
        sortValue: (r) => r.student.firstName,
        searchText: (r) => r.student.firstName,
      },
      {
        key: 'last',
        header: 'Last name',
        kind: 'computed',
        width: 110,
        sticky: true,
        render: (r) => r.student.lastName,
        sortValue: (r) => r.student.lastName,
        searchText: (r) => r.student.lastName,
      },
      {
        key: 'dataLink',
        header: 'Link to data',
        kind: 'link',
        width: 180,
        get: (r) => r.student.dataLink,
        set: (v: string, r) => ({ student: { ...r.student, dataLink: v } }),
      },
      ...QUARTERS.flatMap(quarterCols),
      {
        key: 'active',
        header: 'Active?',
        kind: 'computed',
        width: 70,
        render: (r) => (r.student.dismissed ? '—' : '✓'),
        sortValue: (r) => (r.student.dismissed ? 0 : 1),
      },
      {
        key: 'dateAdded',
        header: 'Date added',
        kind: 'computed',
        width: 100,
        render: (r) => fmtDate(r.student.dateAdded),
        sortValue: (r) => r.student.dateAdded,
      },
    ];
  }, [due]);

  const onPatch = (id: string, p: Partial<Row>) => {
    if (p.student) patch('students', id, { dataLink: p.student.dataLink });
    if (p.marks) {
      const marks = p.marks;
      setData((d) => ({ ...d, progressReports: { ...d.progressReports, [id]: marks } }));
    }
  };

  return (
    <Page
      title="Progress Reports"
      icon="📈"
      actions={
        <button type="button" className="btn" onClick={() => nav.go('caseload')}>
          👧🏽 Caseload
        </button>
      }
    >
      <div className="pr-tiles">
        {QUARTERS.map((q) => {
          const s = quarterSummary(data, q);
          const info = QUARTER_INFO[q];
          return (
            <div key={q} className="pr-tile" style={{ borderColor: info.color }}>
              <div className="pr-tile-head" style={{ background: info.color }}>
                {info.label}
              </div>
              <DateInput
                className="pr-due"
                value={due[q]}
                onCommit={(v) => setSettings((st) => ({ ...st, progressDue: { ...st.progressDue, [q]: v } }))}
              />
              <img className="pr-img" src={s.image} alt={`${info.short} progress stage ${s.stage}`} />
              <div className="pr-pct" style={{ color: info.color }}>
                {Math.round(s.pct * 100)}% written
              </div>
              <div className="muted pr-sub">
                {s.written} of {s.expected} written
              </div>
              <ProgressBar value={s.sent} max={s.expected} color={info.color} />
              <div className="muted pr-sub">
                {s.sent} of {s.expected} sent to caregivers
              </div>
            </div>
          );
        })}
      </div>
      <p className="muted pr-hint">
        Students are listed automatically from the caseload, sorted by last name. Blue cells: the student joined after that
        quarter's due date, so no report is expected.
      </p>
      <DataTable
        rows={rows}
        columns={columns}
        onPatch={onPatch}
        rowClass={(r) => (r.student.dismissed ? 'row-grey' : undefined)}
        emptyText="Add students on the Caseload tab to see them here."
      />
    </Page>
  );
}
