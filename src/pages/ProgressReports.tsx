import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, ExternalLink } from 'lucide-react';
import { Page, Stat } from '../components/Page';
import { EmptyState, Mascot } from '../components/Mascot';
import { DataTable, type Column } from '../components/DataTable';
import { DateInput } from '../components/cells';
import { useStore } from '../lib/store';
import { useNav } from '../lib/nav';
import { daysUntil, fmtDate, fmtDowMD, toISO, today } from '../lib/dates';
import { fullName, sortStudents } from '../lib/people';
import { quarterSummary, reportNotExpected, type QuarterSummary } from '../lib/evals';
import { QUARTERS, type ProgressReportMark, type Quarter, type Student } from '../lib/types';

const QUARTER_INFO: Record<Quarter, { label: string; short: string }> = {
  q1: { label: '1st quarter', short: 'Q1' },
  q2: { label: '2nd quarter', short: 'Q2' },
  q3: { label: '3rd quarter', short: 'Q3' },
  q4: { label: '4th quarter', short: 'Q4' },
};

const EMPTY_MARK: ProgressReportMark = { written: false, sent: false, notes: '' };

/** Table row: the student plus their progress-report marks (data.progressReports[student.id]). */
interface Row {
  id: string;
  student: Student;
  marks: Partial<Record<Quarter, ProgressReportMark>>;
}

function defaultQuarter(due: Record<Quarter, string>): Quarter {
  const t = toISO(today());
  return QUARTERS.find((q) => due[q] && due[q] >= t) ?? 'q4';
}

function NoteInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const save = () => {
    if (draft !== value) onCommit(draft);
  };
  return (
    <input
      type="text"
      className="pr-note-input"
      placeholder="Add note…"
      aria-label="Progress report note"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget.blur(), save())}
    />
  );
}

export default function ProgressReports() {
  const { data, setData, setSettings, patch } = useStore();
  const nav = useNav();
  const due = data.settings.progressDue;
  const [activeQ, setActiveQ] = useState<Quarter>(() => defaultQuarter(due));
  const [view, setView] = useState<'checklist' | 'table'>('checklist');
  const [filter, setFilter] = useState<'all' | 'write' | 'send' | 'done'>('all');
  const [query, setQuery] = useState('');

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

  const updateMark = (studentId: string, q: Quarter, patchMark: Partial<ProgressReportMark>) => {
    setData((d) => {
      const prevStudent = d.progressReports[studentId] ?? {};
      const prev = prevStudent[q] ?? EMPTY_MARK;
      return {
        ...d,
        progressReports: {
          ...d.progressReports,
          [studentId]: { ...prevStudent, [q]: { ...prev, ...patchMark } },
        },
      };
    });
  };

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

  const activeIdx = QUARTERS.indexOf(activeQ);
  const activeSummary = summaries[activeIdx];
  const activeDone = isDone(activeSummary);
  const activeDue = due[activeQ];
  const activeDays = daysUntil(activeDue);

  const needle = query.trim().toLowerCase();
  const expectedRows = rows.filter((r) => !r.student.dismissed && !reportNotExpected(r.student, activeDue));
  const filteredRows = expectedRows.filter((r) => {
    if (needle && !fullName(r.student).toLowerCase().includes(needle) && !r.student.grade.toLowerCase().includes(needle)) {
      return false;
    }
    const m = r.marks[activeQ] ?? EMPTY_MARK;
    if (filter === 'write') return !m.written;
    if (filter === 'send') return m.written && !m.sent;
    if (filter === 'done') return m.written && m.sent;
    return true;
  });

  return (
    <Page
      title="Progress Reports"
      stats={
        activeSummary.expected > 0 ? (
          <>
            <Stat value={`${activeSummary.written} of ${activeSummary.expected}`} label={`written in ${QUARTER_INFO[activeQ].short}`} />
            <Stat
              value={activeSummary.sent}
              label="sent to caregivers"
              tone={activeDone ? 'success' : activeDays !== null && activeDays <= 5 ? 'warning' : undefined}
            />
          </>
        ) : undefined
      }
      actions={
        <>
          <div className="seg" role="group" aria-label="View">
            <button type="button" aria-pressed={view === 'checklist'} className={view === 'checklist' ? 'on' : ''} onClick={() => setView('checklist')}>
              Checklist
            </button>
            <button type="button" aria-pressed={view === 'table'} className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}>
              All quarters
            </button>
          </div>
          <button type="button" className="btn" onClick={() => nav.go('caseload')}>
            Caseload
          </button>
        </>
      }
    >
      <div className="pr-strip" role="tablist" aria-label="Quarters">
        {QUARTERS.map((q, i) => {
          const s = summaries[i];
          const info = QUARTER_INFO[q];
          const done = isDone(s);
          const selected = q === activeQ;
          const pct = s.expected ? Math.min(100, (s.written / s.expected) * 100) : 0;
          const dLeft = daysUntil(due[q]);
          const dueTone = !done && dLeft !== null && dLeft < 0 ? 'tone-danger' : !done && dLeft !== null && dLeft <= 7 ? 'tone-warning' : 'muted';
          return (
            <div
              key={q}
              role="tab"
              aria-selected={selected}
              tabIndex={0}
              className={`pr-qtile${selected ? ' is-selected' : ''}${done ? ' is-done' : ''}${fresh.includes(q) ? ' is-fresh' : ''}`}
              onClick={() => setActiveQ(q)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveQ(q);
                }
              }}
            >
              <div className="pr-qtile-top">
                <span className="pr-qtile-name">{info.label}</span>
                {done ? (
                  <span className="pr-qtile-check" aria-label={`${info.short} complete`}>
                    <Check size={14} strokeWidth={3} aria-hidden />
                  </span>
                ) : (
                  <span className={`pr-qtile-due ${dueTone}`}>{due[q] ? `Due ${fmtDowMD(due[q])}` : 'No date'}</span>
                )}
              </div>
              <div className="pr-qtile-meta muted">
                <b>{s.written}</b> of <b>{s.expected}</b> written · <b>{s.sent}</b> sent
              </div>
              <div className={`dash-bar pr-qtile-bar${done ? ' done' : ''}`} role="presentation">
                <span style={{ width: `${pct}%` }} />
              </div>
              <div
                className="pr-qtile-date"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
              >
                <label className="pr-date-label">
                  <span>Due date</span>
                  <DateInput
                    className="pr-due"
                    value={due[q]}
                    onCommit={(v) => setSettings((st) => ({ ...st, progressDue: { ...st.progressDue, [q]: v } }))}
                  />
                </label>
              </div>
            </div>
          );
        })}
      </div>

      {view === 'checklist' ? (
        <section className="pr-checklist" aria-label={`${QUARTER_INFO[activeQ].label} checklist`}>
          {activeDone && (
            <div className={`pr-done-banner${fresh.includes(activeQ) ? ' is-fresh' : ''}`}>
              <Mascot pose="celebrate" size={64} label={`${QUARTER_INFO[activeQ].short} done`} />
              <div>
                <h2>{QUARTER_INFO[activeQ].short} done</h2>
                <p className="muted">
                  All <b>{activeSummary.expected}</b> progress reports are written and sent to caregivers.
                </p>
              </div>
            </div>
          )}

          {expectedRows.length === 0 ? (
            <EmptyState title="No progress reports expected yet.">
              Add students on Caseload and they’ll appear here for each quarter.
            </EmptyState>
          ) : (
            <>
              <div className="pr-toolbar">
                <div className="seg" role="group" aria-label="Filter reports">
                  <button type="button" aria-pressed={filter === 'all'} className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
                    All ({expectedRows.length})
                  </button>
                  <button type="button" aria-pressed={filter === 'write'} className={filter === 'write' ? 'on' : ''} onClick={() => setFilter('write')}>
                    To write
                  </button>
                  <button type="button" aria-pressed={filter === 'send'} className={filter === 'send' ? 'on' : ''} onClick={() => setFilter('send')}>
                    To send
                  </button>
                  <button type="button" aria-pressed={filter === 'done'} className={filter === 'done' ? 'on' : ''} onClick={() => setFilter('done')}>
                    Done
                  </button>
                </div>
                <div className="spacer" />
                <input
                  type="search"
                  className="search"
                  placeholder="Filter student…"
                  aria-label="Filter student"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>

              {filteredRows.length === 0 ? (
                <p className="muted pr-empty">
                  No students match this filter.{' '}
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      setFilter('all');
                      setQuery('');
                    }}
                  >
                    Show all
                  </button>
                </p>
              ) : (
                <ul className="pr-list">
                  {filteredRows.map((r) => {
                    const m = r.marks[activeQ] ?? EMPTY_MARK;
                    const rowDone = m.written && m.sent;
                    return (
                      <li key={r.id} className={`pr-row${rowDone ? ' is-done' : ''}`}>
                        <div className="pr-row-student">
                          <button
                            type="button"
                            className="pr-student-btn"
                            title={`Open ${fullName(r.student)}'s ${QUARTER_INFO[activeQ].short} report`}
                            onClick={() => nav.go('caseload', { studentId: r.id, period: activeQ })}
                          >
                            <span className="pr-student-name">{fullName(r.student)}</span>
                            {r.student.grade && <span className="muted">Grade {r.student.grade}</span>}
                            <ChevronRight size={15} strokeWidth={2.2} className="pr-chev" aria-hidden />
                          </button>
                          {r.student.dataLink && (
                            <a
                              className="icon-btn pr-ext"
                              href={r.student.dataLink}
                              target="_blank"
                              rel="noreferrer"
                              title="Open data link"
                              aria-label={`Open data link for ${fullName(r.student)}`}
                            >
                              <ExternalLink size={15} strokeWidth={2.2} aria-hidden />
                            </a>
                          )}
                        </div>

                        <label className="pr-check">
                          <input
                            type="checkbox"
                            checked={m.written}
                            onChange={(e) => updateMark(r.id, activeQ, { written: e.target.checked })}
                          />
                          <span>Written</span>
                        </label>

                        <label className="pr-check">
                          <input
                            type="checkbox"
                            checked={m.sent}
                            onChange={(e) => updateMark(r.id, activeQ, { sent: e.target.checked })}
                          />
                          <span>Sent</span>
                        </label>

                        <NoteInput
                          value={m.notes}
                          onCommit={(notes) => updateMark(r.id, activeQ, { notes })}
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </section>
      ) : (
        <>
          <p className="muted pr-hint">
            Students are listed automatically from the caseload, sorted by last name. Shaded cells mean the student joined after that
            quarter’s due date, so no report is expected.
          </p>
          <DataTable
            rows={rows}
            columns={columns}
            onPatch={onPatch}
            rowClass={(r) => (r.student.dismissed ? 'row-grey' : undefined)}
            emptyText="No students yet. Add students on the Caseload page and they show up here."
          />
        </>
      )}
    </Page>
  );
}

const isDone = (s: QuarterSummary) => s.expected > 0 && s.written >= s.expected && s.sent >= s.expected;
