import { useEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { Page } from '../components/Page';
import { Mascot } from '../components/Mascot';
import { DataTable, type Column } from '../components/DataTable';
import { DateInput, ProgressBar } from '../components/cells';
import { useStore } from '../lib/store';
import { useNav } from '../lib/nav';
import { fmtDate } from '../lib/dates';
import { sortStudents } from '../lib/people';
import { quarterSummary, reportNotExpected, type QuarterSummary } from '../lib/evals';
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

  // A quarter is done when every expected report is written and sent. Pip pops in when that happens on this page.
  const summaries = useMemo(() => QUARTERS.map((q) => quarterSummary(data, q)), [data]);
  const doneSig = QUARTERS.filter((_, i) => isDone(summaries[i])).join();
  const prevDone = useRef(doneSig);
  const [fresh, setFresh] = useState<string[]>([]);
  useEffect(() => {
    const before = prevDone.current.split(',');
    prevDone.current = doneSig;
    const added = doneSig.split(',').filter((q) => q && !before.includes(q));
    if (added.length) setFresh(added);
  }, [doneSig]);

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
        render: (r) => (r.student.dismissed ? '—' : <Check size={16} strokeWidth={2.6} aria-label="Active" />),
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
      actions={
        <button type="button" className="btn" onClick={() => nav.go('caseload')}>
          Caseload
        </button>
      }
    >
      <div className="pr-tiles">
        {QUARTERS.map((q, i) => {
          const s = summaries[i];
          const info = QUARTER_INFO[q];
          const done = isDone(s);
          return (
            <div key={q} className={`pr-tile${done ? ' is-done' : ''}${fresh.includes(q) ? ' is-fresh' : ''}`}>
              <div className="pr-tile-head">
                {info.label}
              </div>
              <DateInput
                className="pr-due"
                value={due[q]}
                onCommit={(v) => setSettings((st) => ({ ...st, progressDue: { ...st.progressDue, [q]: v } }))}
              />
              {done ? (
                <Mascot pose="celebrate" size={110} className="pr-img" label={`${info.short} done`} />
              ) : (
                <img className="pr-img" src={s.image} alt={`${info.short} progress stage ${s.stage}`} />
              )}
              <div className="pr-pct">
                {done ? `${info.short} is done` : `${Math.round(s.pct * 100)}% written`}
              </div>
              <div className="muted pr-sub">
                {s.written} of {s.expected} written
              </div>
              <ProgressBar value={s.sent} max={s.expected} color={done ? 'var(--success)' : 'var(--accent)'} />
              <div className={`pr-sub ${done ? 'pr-done-note' : 'muted'}`}>
                {done ? (
                  <>
                    <Check size={15} strokeWidth={3} aria-hidden /> Every report sent to caregivers
                  </>
                ) : (
                  `${s.sent} of ${s.expected} sent to caregivers`
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="muted pr-hint">
        Students are listed automatically from the caseload, sorted by last name. Shaded cells: the student joined after that
        quarter's due date, so no report is expected.
      </p>
      <DataTable
        rows={rows}
        columns={columns}
        onPatch={onPatch}
        rowClass={(r) => (r.student.dismissed ? 'row-grey' : undefined)}
        emptyText="No students yet. Add students on the Caseload page and they show up here."
      />
    </Page>
  );
}

const isDone = (s: QuarterSummary) => s.expected > 0 && s.written >= s.expected && s.sent >= s.expected;
