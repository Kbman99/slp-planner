import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { Check, ChevronRight, ExternalLink, X } from 'lucide-react';
import { Page, Stat, useFindShortcut } from '../components/Page';
import { EmptyState, Mascot } from '../components/Mascot';
import { DataTable, type Column } from '../components/DataTable';
import { DateInput, TextInput } from '../components/cells';
import { openLink, useStore } from '../lib/store';
import { useNav, useVisitState } from '../lib/nav';
import { daysUntil, fmtDate, fmtDowMD, today } from '../lib/dates';
import { fullName, sortStudents } from '../lib/people';
import { quarterSummary, reportNotExpected, type QuarterSummary } from '../lib/evals';
import {
  EMPTY_PROGRESS_MARK,
  QUARTER_INFO,
  defaultProgressQuarter,
  isProgressEntered,
  progressReportStep,
  slpSendsProgressReport,
} from '../lib/progressReports';
import { QUARTERS, type ProgressReportMark, type Quarter, type Student } from '../lib/types';
import './progressReports.css';

/** Table row: the student plus their progress-report marks (data.progressReports[student.id]). */
interface Row {
  id: string;
  student: Student;
  marks: Partial<Record<Quarter, ProgressReportMark>>;
}

function isQuarter(v: string | undefined): v is Quarter {
  return !!v && (QUARTERS as readonly string[]).includes(v);
}

/** A student's data sheet. Links are often saved without https://, so every way of opening one goes through openLink. */
export function DataSheetLink({ url, name }: { url: string; name: string }) {
  const open = (e: ReactMouseEvent) => {
    e.preventDefault();
    openLink(url);
  };
  return (
    <a
      className="icon-btn pr-ext"
      href={url}
      target="_blank"
      rel="noreferrer"
      title="Open data link"
      aria-label={`Open data link for ${name}`}
      onClick={open}
      onAuxClick={(e) => e.button === 1 && open(e)}
    >
      <ExternalLink size={15} strokeWidth={2.2} aria-hidden />
    </a>
  );
}

export default function ProgressReports() {
  const { data, setData, setSettings, patch } = useStore();
  const nav = useNav();
  useFindShortcut();
  const due = data.settings.progressDue;
  // A `quarter` param opens that quarter (the page remounts for new params); returning keeps the one picked since.
  const [activeQ, setActiveQ] = useVisitState<Quarter>('quarter', () =>
    isQuarter(nav.params.quarter) ? nav.params.quarter : defaultProgressQuarter(due, today()),
  );
  const [view, setView] = useVisitState<'checklist' | 'table'>('view', 'checklist');
  const [filter, setFilter] = useVisitState<'all' | 'write' | 'enter' | 'send' | 'done'>('filter', 'all');
  const [query, setQuery] = useVisitState('query', '');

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
      const prev = prevStudent[q] ?? EMPTY_PROGRESS_MARK;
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
        get: (r) =>
          k === 'entered'
            ? isProgressEntered(r.marks[q])
            : (r.marks[q] ?? EMPTY_PROGRESS_MARK)[k],
        set: (v: ProgressReportMark[K], r) => ({ marks: { ...r.marks, [q]: { ...(r.marks[q] ?? EMPTY_PROGRESS_MARK), [k]: v } } }),
      });
      return [
        field('written', 'Written', 'check', 70),
        field('entered', 'Entered', 'check', 70),
        field('sent', 'Sent (CM)', 'check', 80),
        field('notes', 'Notes', 'text', 160),
      ];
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
  const expectedRows = rows.filter((r) => progressReportStep(r.student, activeDue, r.marks[activeQ]) !== 'not_expected');
  const stepCounts = { write: 0, enter: 0, send: 0, done: 0 };
  for (const r of expectedRows) {
    const step = progressReportStep(r.student, activeDue, r.marks[activeQ]);
    if (step !== 'not_expected') stepCounts[step]++;
  }

  const overdueOtherQuarters = useMemo(() => {
    return QUARTERS.flatMap((q, i) => {
      if (q === activeQ) return [];
      const s = summaries[i];
      const dLeft = daysUntil(due[q]);
      if (isDone(s) || s.expected === 0 || dLeft === null || dLeft >= 0) return [];
      const remaining = rows.filter((r) => {
        const st = progressReportStep(r.student, due[q], r.marks[q]);
        return st === 'write' || st === 'enter' || st === 'send';
      }).length;
      return [{ quarter: q, short: QUARTER_INFO[q].short, remaining }];
    });
  }, [activeQ, summaries, due, rows]);

  const activeDueText = activeDone
    ? 'All completed'
    : !activeDue || activeDays === null
      ? 'No due date set'
      : activeDays < 0
        ? `Was due ${fmtDowMD(activeDue)} · ${-activeDays} ${-activeDays === 1 ? 'day' : 'days'} late`
        : activeDays === 0
          ? `Due today (${fmtDowMD(activeDue)})`
          : activeDays <= 7
            ? `Due ${fmtDowMD(activeDue)} · in ${activeDays} ${activeDays === 1 ? 'day' : 'days'}`
            : `Due ${fmtDowMD(activeDue)}`;

  const activeDueTone = activeDone
    ? 'tone-success'
    : activeDays !== null && activeDays < 0
      ? 'tone-danger'
      : activeDays !== null && activeDays <= 7
        ? 'tone-warning'
        : 'muted';

  const filteredRows = expectedRows.filter((r) => {
    if (needle && !fullName(r.student).toLowerCase().includes(needle) && !r.student.grade.toLowerCase().includes(needle)) {
      return false;
    }
    return filter === 'all' || progressReportStep(r.student, activeDue, r.marks[activeQ]) === filter;
  });

  // Marking a report can take its row out of the filtered list, and the focus with it. The same checkbox of the row that
  // moves into its place takes over (the one above, at the end of the list), or the filter when that was the last row.
  const checklistRef = useRef<HTMLElement>(null);
  const marked = useRef<{ id: string; mark: 'written' | 'entered' | 'sent'; index: number } | null>(null);
  const mark = (id: string, which: 'written' | 'entered' | 'sent', on: boolean) => {
    marked.current = { id, mark: which, index: filteredRows.findIndex((r) => r.id === id) };
    updateMark(id, activeQ, { [which]: on });
  };
  useLayoutEffect(() => {
    const from = marked.current;
    marked.current = null;
    if (!from || filteredRows.some((r) => r.id === from.id)) return;
    const boxes = checklistRef.current?.querySelectorAll<HTMLElement>(`.pr-row [data-mark="${from.mark}"]`);
    const next = boxes?.[Math.min(from.index, boxes.length - 1)];
    (next ?? checklistRef.current?.querySelector<HTMLElement>('.pr-toolbar [aria-pressed="true"]'))?.focus();
  });

  return (
    <Page
      title="Progress Reports"
      stats={
        activeSummary.expected > 0 ? (
          <>
            <Stat value={`${activeSummary.written} of ${activeSummary.expected}`} label={`written in ${QUARTER_INFO[activeQ].short}`} />
            <Stat
              value={`${activeSummary.entered} of ${activeSummary.expected}`}
              label="entered in system"
              tone={activeDone ? 'success' : activeDays !== null && activeDays <= 5 ? 'warning' : undefined}
            />
            {activeSummary.sendExpected > 0 && (
              <Stat
                value={`${activeSummary.sent} of ${activeSummary.sendExpected}`}
                label="sent (case mgr)"
                tone={activeSummary.sent >= activeSummary.sendExpected ? 'success' : undefined}
              />
            )}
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
      <div className="pr-strip" role="group" aria-label="Quarters">
        {QUARTERS.map((q, i) => {
          const s = summaries[i];
          const info = QUARTER_INFO[q];
          const done = isDone(s);
          const selected = q === activeQ;
          const pct = s.expected ? Math.min(100, (s.written / s.expected) * 100) : 0;
          const dLeft = daysUntil(due[q]);
          const overdue = !done && s.expected > 0 && dLeft !== null && dLeft < 0;
          const dueTone = overdue ? 'tone-danger' : !done && s.expected > 0 && dLeft !== null && dLeft <= 7 ? 'tone-warning' : 'muted';
          return (
            <div
              key={q}
              className={`pr-qtile${selected ? ' is-selected' : ''}${done ? ' is-done' : ''}${overdue ? ' is-overdue' : ''}${fresh.includes(q) ? ' is-fresh' : ''}`}
            >
              <button
                type="button"
                className="pr-qtile-main"
                aria-pressed={selected}
                onClick={() => setActiveQ(q)}
              >
                <div className="pr-qtile-top">
                  <span className="pr-qtile-name">{info.label}</span>
                  {done ? (
                    <span className="pr-qtile-check" aria-label={`${info.short} complete`}>
                      <Check size={14} strokeWidth={3} aria-hidden />
                    </span>
                  ) : (
                    <span className={`pr-qtile-due ${dueTone}`}>{due[q] ? `${overdue ? 'Was due' : 'Due'} ${fmtDowMD(due[q])}` : 'No date'}</span>
                  )}
                </div>
                <div className="pr-qtile-meta muted">
                  {s.expected ? (
                    <>
                      <b>{s.written}</b>/{s.expected} written · <b>{s.entered}</b> entered
                      {s.sendExpected > 0 && <> · <b>{s.sent}/{s.sendExpected}</b> sent</>}
                    </>
                  ) : 'No reports expected'}
                </div>
                <div className={`dash-bar pr-qtile-bar${done ? ' done' : ''}`} role="presentation">
                  <span style={{ width: `${pct}%` }} />
                </div>
              </button>
            </div>
          );
        })}
      </div>

      {view === 'checklist' ? (
        <section ref={checklistRef} className="pr-checklist" aria-label={`${QUARTER_INFO[activeQ].label} checklist`}>
          {activeDone && (
            <div className={`pr-done-banner${fresh.includes(activeQ) ? ' is-fresh' : ''}`}>
              <Mascot pose="celebrate" size={64} label={`${QUARTER_INFO[activeQ].short} done`} />
              <div>
                <h2>{QUARTER_INFO[activeQ].short} done</h2>
                <p className="muted">
                  All <b>{activeSummary.expected}</b> progress reports are written and entered
                  {activeSummary.sendExpected > 0 ? <> (and all <b>{activeSummary.sendExpected}</b> case-managed reports sent)</> : ''}.
                </p>
              </div>
            </div>
          )}

          <div className="pr-sticky-bar">
            <div className="pr-context">
              <div className="pr-context-info">
                <h2 className="pr-context-title">{QUARTER_INFO[activeQ].label}</h2>
                <span className={`pr-context-due ${activeDueTone}`}>{activeDueText}</span>
              </div>
              <div className="pr-context-actions">
                {overdueOtherQuarters.map((oq) => (
                  <button
                    key={oq.quarter}
                    type="button"
                    className="pr-jump-btn"
                    onClick={() => {
                      setActiveQ(oq.quarter);
                      setFilter('all');
                    }}
                  >
                    {oq.short}: {oq.remaining} overdue
                    <ChevronRight size={13} strokeWidth={2.4} aria-hidden />
                  </button>
                ))}
                <label className="pr-context-date">
                  <span>{QUARTER_INFO[activeQ].short} due date</span>
                  <DateInput
                    className="pr-due"
                    value={due[activeQ]}
                    onCommit={(v) => setSettings((st) => ({ ...st, progressDue: { ...st.progressDue, [activeQ]: v } }))}
                  />
                </label>
              </div>
            </div>

            {expectedRows.length > 0 && (
              <div className="pr-toolbar">
                <div className="seg" role="group" aria-label="Filter reports">
                  <button type="button" aria-pressed={filter === 'all'} className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
                    All <span className="pr-filter-count">{expectedRows.length}</span>
                  </button>
                  <button type="button" aria-pressed={filter === 'write'} className={filter === 'write' ? 'on' : ''} onClick={() => setFilter('write')}>
                    To write <span className="pr-filter-count">{stepCounts.write}</span>
                  </button>
                  <button type="button" aria-pressed={filter === 'enter'} className={filter === 'enter' ? 'on' : ''} onClick={() => setFilter('enter')}>
                    To enter <span className="pr-filter-count">{stepCounts.enter}</span>
                  </button>
                  {activeSummary.sendExpected > 0 && (
                    <button type="button" aria-pressed={filter === 'send'} className={filter === 'send' ? 'on' : ''} onClick={() => setFilter('send')}>
                      To send <span className="pr-filter-count">{stepCounts.send}</span>
                    </button>
                  )}
                  <button type="button" aria-pressed={filter === 'done'} className={filter === 'done' ? 'on' : ''} onClick={() => setFilter('done')}>
                    Done <span className="pr-filter-count">{stepCounts.done}</span>
                  </button>
                </div>
                <div className="spacer" />
                <div className="pr-search-wrap">
                  <input
                    type="search"
                    className="search"
                    placeholder="Filter student…"
                    aria-label="Filter student"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && query) {
                        e.preventDefault();
                        setQuery('');
                      }
                    }}
                  />
                  {query && (
                    <button
                      type="button"
                      className="pr-search-clear"
                      aria-label="Clear student filter"
                      onClick={() => setQuery('')}
                    >
                      <X size={14} strokeWidth={2.4} aria-hidden />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {expectedRows.length === 0 ? (
            rows.length === 0 ? (
              <EmptyState title="No progress reports expected yet.">
                Add students on Caseload and they’ll appear here for each quarter.
              </EmptyState>
            ) : (
              <EmptyState title={`No progress reports expected for ${QUARTER_INFO[activeQ].short}.`}>
                Students who joined after this quarter’s due date or aren’t enrolled yet aren’t expected for {QUARTER_INFO[activeQ].short}. Adjust the due date above if needed.
              </EmptyState>
            )
          ) : (
            <>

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
                    const m = r.marks[activeQ] ?? EMPTY_PROGRESS_MARK;
                    const entered = isProgressEntered(m);
                    const sends = slpSendsProgressReport(r.student);
                    const rowDone = m.written && entered && (!sends || m.sent);
                    return (
                      <li key={r.id} className={`pr-row${rowDone ? ' is-done' : ''}`}>
                        <div className="pr-row-student">
                          <button
                            type="button"
                            className="pr-student-btn"
                            data-return-id={r.id}
                            title={`Open ${fullName(r.student)}'s ${QUARTER_INFO[activeQ].short} report`}
                            onClick={() => nav.go('caseload', { studentId: r.id, period: activeQ })}
                          >
                            <span className="pr-student-name">{fullName(r.student)}</span>
                            {r.student.grade && <span className="muted pr-student-grade">Grade {r.student.grade}</span>}
                            <ChevronRight size={15} strokeWidth={2.2} className="pr-chev" aria-hidden />
                          </button>
                          {r.student.dataLink && (
                            <DataSheetLink url={r.student.dataLink} name={fullName(r.student)} />
                          )}
                        </div>

                        <label className="pr-check">
                          <input
                            type="checkbox"
                            checked={m.written}
                            data-mark="written"
                            aria-label={`Mark ${QUARTER_INFO[activeQ].short} written for ${fullName(r.student)}`}
                            onChange={(e) => mark(r.id, 'written', e.target.checked)}
                          />
                          <span>Written</span>
                        </label>

                        <label className="pr-check">
                          <input
                            type="checkbox"
                            checked={entered}
                            data-mark="entered"
                            aria-label={`Mark ${QUARTER_INFO[activeQ].short} entered in system for ${fullName(r.student)}`}
                            onChange={(e) => mark(r.id, 'entered', e.target.checked)}
                          />
                          <span>Entered</span>
                        </label>

                        {sends ? (
                          <label className="pr-check">
                            <input
                              type="checkbox"
                              checked={m.sent}
                              data-mark="sent"
                              aria-label={`Mark ${QUARTER_INFO[activeQ].short} sent to caregiver for ${fullName(r.student)}`}
                              onChange={(e) => mark(r.id, 'sent', e.target.checked)}
                            />
                            <span>Sent</span>
                          </label>
                        ) : (
                          <span className="pr-cm-note muted" title="Case manager sends this student’s progress report">
                            Case mgr sends
                          </span>
                        )}

                        <TextInput
                          className="pr-note-input"
                          placeholder="Add note…"
                          ariaLabel={`Progress report note for ${fullName(r.student)}`}
                          revertOnEscape={false}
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
            Students are listed automatically from the caseload, sorted by last name. Shaded cells mean the student isn't enrolled yet or joined after that
            quarter’s due date, so no report is expected.
          </p>
          <DataTable
            rows={rows}
            columns={columns}
            onPatch={onPatch}
            rowClass={(r) => (r.student.dismissed ? 'row-grey' : undefined)}
            viewKey="progressReports"
            emptyText="No students yet. Add students on the Caseload page and they show up here."
          />
        </>
      )}
    </Page>
  );
}

const isDone = (s: QuarterSummary) =>
  s.expected > 0 && s.written >= s.expected && s.entered >= s.expected && s.sent >= s.sendExpected;
