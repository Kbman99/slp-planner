import { DueDate } from '../components/DueDate';
import { cycleMark, transferMark } from '../lib/dueMarks';
import './studentLists.css';
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Check, ChevronDown, ChevronRight, Phone, Plus, Search } from 'lucide-react';
import { DataTable, type Column } from '../components/DataTable';
import { BirthdayCake } from '../components/BirthdayCake';
import { MOD, Page, Stat, useFindShortcut } from '../components/Page';
import { toOpts } from '../components/cells';
import { EmptyState } from '../components/Mascot';
import { newStudent } from '../lib/defaults';
import { daysUntil, fmtDate, fmtMD, fmtShort, isBirthday, relDays, today, todayISO } from '../lib/dates';
import { effectiveAnnualDue, effectiveTriennialDue, transferIepDue, transferIepEstimated } from '../lib/evals';
import { setStudentOrder, useNav, useVisitState } from '../lib/nav';
import {
  canHaveSessions,
  deleteStudentData,
  fullName,
  hasServiceFrequency,
  pendingEnrollment,
  weeklyMinutes,
} from '../lib/people';
import { useStore } from '../lib/store';
import { computeTracker, type TrackerRow } from '../lib/tracker';
import { HOW_ADDED_OPTIONS, type AppData, type Caregiver, type Student } from '../lib/types';
import { StudentSnapshot } from './Snapshot';
import { DEFAULT_ROSTER_SORT, sortRoster, type RosterSort, type RosterSortKey } from '../lib/rosterSort';
import { taskOpen, track } from '../lib/telemetry';

type View = 'roster' | 'sheet';
const VIEW_KEY = 'slp-caseload-view';

const dueClass = (iso: string) => {
  const n = daysUntil(iso);
  if (n === null) return undefined;
  return n < 0 ? 'warn-30' : n <= 60 ? 'warn-60' : undefined;
};

function caregiverCols(n: 1 | 2): Column<Student>[] {
  const k = n === 1 ? 'caregiver1' : 'caregiver2';
  const field = (f: keyof Caregiver, kind: 'text' | 'phone' | 'email', label: string): Column<Student> => ({
    key: `${k}.${f}`,
    header: `Caregiver ${n} ${label}`,
    kind,
    width: f === 'email' ? 180 : 130,
    get: (r) => r[k][f],
    set: (v: string, r) => ({ [k]: { ...r[k], [f]: v } }) as Partial<Student>,
  });
  return [field('name', 'text', 'name'), field('phone', 'phone', 'phone'), field('email', 'email', 'email')];
}

function buildColumns(data: AppData, go: (id: string) => void): Column<Student>[] {
  const l = data.settings.lists;
  return [
    {
      key: 'snapshot',
      header: '',
      kind: 'computed',
      width: 64,
      render: (r) => (
        <button type="button" className="btn btn-small" title="Open student snapshot" data-return-id={r.id} onClick={() => go(r.id)}>
          View
        </button>
      ),
    },
    { key: 'firstName', header: 'First name', kind: 'text', sticky: true, width: 110 },
    { key: 'lastName', header: 'Last name', kind: 'text', sticky: true, width: 110 },
    { key: 'idNumber', header: 'ID number', kind: 'text', width: 100 },
    { key: 'dob', header: 'DOB', kind: 'date' },
    { key: 'teacher', header: 'Teacher', kind: 'text', width: 110 },
    { key: 'grade', header: 'Grade', kind: 'select', options: toOpts(l.grade) },
    { key: 'homeLanguage', header: 'Home language', kind: 'text', width: 100 },
    { key: 'interpreter', header: 'Interpreter', kind: 'check' },
    { key: 'meetingType', header: 'Meeting type this year', kind: 'select', options: toOpts(l.meetingType) },
    { key: 'annualDue', header: 'Annual IEP due', kind: 'date', render: r => cycleMark(r, 'annual').target && <DueDate mark={cycleMark(r, 'annual')} both />, cellClass: (r) => dueClass(effectiveAnnualDue(r)) },
    { key: 'triennialDue', header: 'Triennial IEP due', kind: 'date', render: r => cycleMark(r, 'triennial').target && <DueDate mark={cycleMark(r, 'triennial')} both />, cellClass: (r) => dueClass(effectiveTriennialDue(r)) },
    { key: 'serviceMinutes', header: 'Service minutes', kind: 'number', width: 80 },
    { key: 'perPeriod', header: 'Per period', kind: 'select', options: toOpts(l.perPeriod) },
    { key: 'sessionsPerPeriod', header: 'Sessions per period', kind: 'number', width: 80 },
    { key: 'primaryEligibility', header: 'Primary eligibility', kind: 'select', options: toOpts(l.eligibility) },
    { key: 'secondaryEligibility', header: 'Secondary eligibility', kind: 'select', options: toOpts(l.eligibility) },
    { key: 'speechOnly', header: 'Speech only', kind: 'check', cellClass: (r) => (r.speechOnly ? 'good' : undefined) },
    { key: 'caseManager', header: 'Case manager', kind: 'text', width: 120 },
    { key: 'services', header: 'Services', kind: 'text', width: 120 },
    { key: 'goalAreas', header: 'Goal areas', kind: 'multi', multiOptions: l.goalAreas, width: 150 },
    { key: 'dismissed', header: 'Dismissed', kind: 'check' },
    ...caregiverCols(1),
    ...caregiverCols(2),
    { key: 'notes', header: 'Notes', kind: 'longtext', width: 200 },
    { key: 'howAdded', header: 'How added', kind: 'select', options: toOpts(HOW_ADDED_OPTIONS) },
    { key: 'dateAdded', header: 'Date added', kind: 'date' },
    { key: 'dataLink', header: 'Data link', kind: 'link', width: 160 },
  ];
}

export default function Caseload() {
  const nav = useNav();
  return nav.params.studentId ? <StudentSnapshot studentId={nav.params.studentId} /> : <CaseloadTable />;
}

function CaseloadTable() {
  const { data, add, patch, setData } = useStore();
  const nav = useNav();
  useFindShortcut();
  const [view, setViewState] = useState<View>(() => (localStorage.getItem(VIEW_KEY) === 'sheet' ? 'sheet' : 'roster'));
  const setView = (v: View) => {
    localStorage.setItem(VIEW_KEY, v);
    setViewState(v);
    track('feature', 'view', 'caseload', v);
  };
  const showOrder = useCallback((ids: string[] | null) => setStudentOrder(nav.params, ids), [nav.params]);
  const columns = useMemo(
    () => buildColumns(data, (studentId) => nav.go('caseload', { studentId })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.settings.lists],
  );

  const named = data.students.filter((s) => s.firstName || s.lastName);
  const active = named.filter((s) => !s.dismissed);
  const minutes = Math.round(active.filter((s) => canHaveSessions(s, todayISO())).reduce((a, s) => a + weeklyMinutes(s), 0) * 10) / 10;
  const speechOnly = active.filter((s) => s.speechOnly).length;
  const logged = new Set(data.dismissals.map((d) => d.studentId));
  const unlogged = named.filter((s) => s.dismissed && !logged.has(s.id));

  const addStudent = () => {
    const s = newStudent();
    add('students', s);
    taskOpen('add_student', 'caseload');
    const guided = nav.params.setup === 'student' || nav.params.tour === 'caseload';
    nav.go('caseload', { studentId: s.id, edit: '1', new: '1', ...(guided && { setup: 'student' }) });
  };

  return (
    <Page
      title="Caseload"
      stats={
        <>
          <Stat label={active.length === 1 ? "student" : "students"} value={active.length} />
          <Stat label="service minutes a week" value={minutes} />
          <Stat label="speech only" value={speechOnly} />
        </>
      }
      actions={
        <>
          <div className="seg student-list-view" role="group" aria-label="View">
            <button type="button" aria-pressed={view === 'roster'} className={view === 'roster' ? 'on' : ''} onClick={() => setView('roster')}>
              Roster
            </button>
            <button type="button" aria-pressed={view === 'sheet'} className={view === 'sheet' ? 'on' : ''} onClick={() => setView('sheet')}>
              Spreadsheet
            </button>
          </div>
          <button type="button" className="btn btn-primary" data-tour-anchor="add-student" onClick={addStudent}>
            <Plus size={16} strokeWidth={2.2} aria-hidden /> Add student
          </button>
        </>
      }
    >
      {unlogged.length > 0 && (
        <p className="ro-notice">
          {unlogged.map(fullName).join(', ')} {unlogged.length === 1 ? 'is' : 'are'} marked dismissed but not
          logged on Dismissals.{' '}
          <button type="button" className="btn btn-small btn-quiet" onClick={() => nav.go('dismissals')}>
            Go to Dismissals
          </button>
        </p>
      )}
      {view === 'roster' ? (
        <Roster />
      ) : (
        <DataTable
          rows={data.students}
          columns={columns}
          onPatch={(id, p) => patch('students', id, p)}
          toolbar={<CaregiverLogLink />}
          rowNoun="student"
          deleteMessage="This removes the student's sessions, goals, paperwork, contacts, availability, and drafts. Use Dismiss from the student page to keep their history."
          onDelete={(r) => setData((d) => deleteStudentData(d, r.id), `Deleted ${fullName(r) || 'student'} and their records`)}
          rowClass={(r) => (r.dismissed ? 'row-grey' : undefined)}
          emptyText="No students yet. Use Add student to start your caseload."
          viewKey="caseload"
          onOrder={showOrder}
        />
      )}
    </Page>
  );
}

/** "12/19" inside the next year, "2/8/28" beyond it, so a triennial two years out can't read as this spring. */
const rosterDate = (iso: string, days: number) => (Math.abs(days) < 330 ? fmtMD(iso) : fmtShort(iso));

/**
 * Annual and triennial due dates as two aligned lines. Dates that can wait stay plain; an overdue or
 * soon one says so in words and gets the status tint. An open transfer deadline comes first.
 */
function DueDatesCell({ s }: { s: Student }) {
  const { data } = useStore();
  const items = [
    { label: 'Transfer', date: transferIepDue(s, data.settings), mark: transferMark(transferIepDue(s, data.settings), transferIepEstimated(s, data.settings), undefined, s.transferAbsences) },
    { label: 'Annual', date: effectiveAnnualDue(s), mark: cycleMark(s, 'annual') },
    { label: 'Triennial', date: effectiveTriennialDue(s), mark: cycleMark(s, 'triennial') },
  ].flatMap((d) => {
    const days = daysUntil(d.date);
    return days === null ? [] : [{ ...d, days }];
  });
  if (!items.length) return <span className="muted">—</span>;
  return (
    <dl className="ro-dates">
      {items.map(({ label, date, days, mark }) => {
        const tone = days < 0 ? ' is-overdue' : days <= 30 ? ' is-soon' : '';
        const when = rosterDate(date, days);
        return (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={`ro-date${tone}`} title={mark ? undefined : `${label} IEP due ${fmtDate(date)}, ${relDays(date)}`}>
              {mark ? <><DueDate mark={mark} />{days >= 0 && days <= 30 ? ' · ' + relDays(date) : ''}</> : days < 0 ? `Overdue · ${when}` : days <= 30 ? `${when} · ${relDays(date)}` : when}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function WeekCell({ r }: { r: TrackerRow | undefined }) {
  if (!r || r.weekExpected === 0) return <span className="muted">—</span>;
  const done = r.weekLogged >= r.weekExpected;
  return (
    <span className={done ? 'ro-week done' : 'ro-week'}>
      {done && <Check size={15} strokeWidth={2.6} />}
      {Math.min(r.weekLogged, r.weekExpected)}/{r.weekExpected}
    </span>
  );
}

function service(s: Student): string {
  if (s.serviceMinutes === null && !s.perPeriod) return '—';
  const per = s.perPeriod ? s.perPeriod.toLowerCase() : '';
  return `${s.serviceMinutes ?? '?'} min${per ? ` ${per}` : ''}`;
}

function CaregiverLogLink() {
  const nav = useNav();
  return (
    <button type="button" className="btn btn-quiet" onClick={() => nav.go('caregiverLog')}>
      <Phone size={16} strokeWidth={2.2} aria-hidden /> Caregiver contact log
    </button>
  );
}

/** Compact caseload list; every row opens the student's page. */
function Roster() {
  const { data } = useStore();
  const nav = useNav();
  const [q, setQ] = useVisitState('roster.query', '');
  const [gradePick, setGrade] = useVisitState('roster.grade', '');
  const [onlyOwed, setOnlyOwed] = useVisitState('roster.owed', false);
  const [showDismissed, setShowDismissed] = useVisitState('roster.dismissed', false);
  const [sort, setSort] = useVisitState<RosterSort>('roster.sort', DEFAULT_ROSTER_SORT);
  const tracker = useMemo(() => new Map(computeTracker(data, today()).rows.map((r) => [r.studentId, r])), [data]);


  const grades = useMemo(() => {
    const set = new Set(data.students.filter((s) => !s.dismissed && s.grade).map((s) => s.grade));
    const order = data.settings.lists.grade;
    return [...set].sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b);
    });
  }, [data.students, data.settings.lists.grade]);

  // The last student in the grade can have been moved or dismissed meanwhile; the filter goes with them.
  const grade = grades.length > 1 && grades.includes(gradePick) ? gradePick : '';
  const needle = q.trim().toLowerCase();
  const match = (s: Student) => {
    if (grade && s.grade !== grade) return false;
    if (onlyOwed && !(tracker.get(s.id)?.owed)) return false;
    return !needle || [fullName(s), s.teacher, s.grade, s.idNumber].some((x) => x.toLowerCase().includes(needle));
  };
  const list = data.students.filter(match);
  const gradeOrder = data.settings.lists.grade;
  const active = sortRoster(list.filter((s) => !s.dismissed && (s.firstName || s.lastName)), sort, gradeOrder);
  const dismissed = sortRoster(list.filter((s) => s.dismissed && (s.firstName || s.lastName)), sort, gradeOrder);
  const sorted = sort.key !== DEFAULT_ROSTER_SORT.key || sort.dir !== DEFAULT_ROSTER_SORT.dir;
  const unnamed = list.filter((s) => !s.firstName && !s.lastName);
  const open = (id: string) => nav.go('caseload', { studentId: id });
  const hasFilters = Boolean(needle || grade || onlyOwed);
  /** The rows on screen, top to bottom. */
  const listed = [...active, ...unnamed, ...(showDismissed ? dismissed : [])];
  // Previous and next on the student page step through the rows listed here.
  useEffect(() => setStudentOrder(nav.params, hasFilters || sorted ? listed.map((s) => s.id) : null));

  /** A header that sorts by its column: once ascending, again descending. */
  const sortHeader = (key: RosterSortKey, label: string, title?: string) => (
    <th aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} title={title}>
      <button
        type="button"
        className="th-sort"
        onClick={() => {
          setSort((cur) => ({ key, dir: cur.key === key ? (cur.dir === 1 ? -1 : 1) : 1 }));
          track('feature', 'table_sort', 'roster', key);
        }}
      >
        {label}
        {sort.key === key && <span className="sort-ind" aria-hidden>{sort.dir === 1 ? ' ▲' : ' ▼'}</span>}
      </button>
    </th>
  );

  /** From the search box: Enter opens the first match, Down moves to it. */
  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      // With nothing searched or filtered, the first student is not a match for anything.
      if (!e.repeat && hasFilters && listed.length) open(listed[0].id);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      // Matches can all be in the closed Dismissed section; then its heading is the first thing to reach.
      const rows = e.currentTarget.closest('.table-wrap');
      (rows?.querySelector<HTMLElement>('.ro-name-btn') ?? rows?.querySelector<HTMLElement>('.ro-section-btn'))?.focus();
    }
  };

  const row = (s: Student) => {
    const t = tracker.get(s.id);
    const pending = pendingEnrollment(s, todayISO());
    const hasFreq = hasServiceFrequency(s);
    return (
      <tr key={s.id} className={s.dismissed ? 'row-grey' : undefined} onClick={() => open(s.id)}>
        <td className="ro-name">
          <span className="ro-name-line">
            <button
              type="button"
              className="ro-name-btn"
              data-return-id={s.id}
              onClick={(e) => {
                e.stopPropagation();
                open(s.id);
              }}
            >
              {s.firstName || s.lastName ? fullName(s) : <span className="muted">(no name)</span>}
            </button>
            {!s.dismissed && isBirthday(s.dob, todayISO()) && <BirthdayCake />}
            {s.speechOnly && <span className="ro-tag">Speech only</span>}
          </span>
        </td>
        <td>{s.grade || '—'}</td>
        <td>{s.teacher || '—'}</td>
        <td>
          {pending ? (
            <span className="ro-pending">{pending}</span>
          ) : hasFreq ? (
            service(s)
          ) : (
            <span className="muted">No frequency</span>
          )}
        </td>
        <td>{s.dismissed ? <span className="muted">Dismissed</span> : <DueDatesCell s={s} />}</td>
        <td>{s.dismissed || pending ? <span className="muted">—</span> : <WeekCell r={t} />}</td>
        <td className={t && t.owed > 0 ? 'ro-owed tone-warning' : undefined}>
          {s.dismissed || pending || !t ? '—' : t.owed ? <span className="ro-balance">{t.owed}</span> : 0}
        </td>
        <td className="ro-go">
          <ChevronRight size={18} strokeWidth={2.2} aria-hidden />
        </td>
      </tr>
    );
  };

  return (
    <div className="table-wrap" data-area="roster">
      <div className="table-toolbar">
        <label className="ro-find">
          <Search size={16} aria-hidden />
          <input
            type="search"
            className="search ro-search"
            placeholder={`Name, teacher, grade or ID (${MOD}+F)`}
            aria-label="Search caseload"
            title="Enter opens the first match, Down arrow moves to it"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onSearchKey}
          />
        </label>
        {grades.length > 1 && (
          <select
            className="filter"
            aria-label="Filter by grade"
            value={grade}
            onChange={(e) => setGrade(e.target.value)}
          >
            <option value="">All grades</option>
            {grades.map((g) => (
              <option key={g} value={g}>
                Grade {g}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className={`btn btn-small${onlyOwed ? ' is-active-filter' : ''}`}
          aria-pressed={onlyOwed}
          onClick={() => setOnlyOwed((v) => !v)}
        >
          Makeups owed
        </button>
        <div className="spacer" />
        <CaregiverLogLink />
      </div>
      <table className="grid roster">
        <thead>
          <tr>
            {sortHeader('name', 'Student')}
            {sortHeader('grade', 'Grade')}
            {sortHeader('teacher', 'Teacher')}
            <th>Service</th>
            {sortHeader('due', 'Annual / Triennial', 'Sorts by whichever is due next')}
            <th title="Sessions logged / expected this week">This week</th>
            <th title="Makeup sessions still owed">Owed</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {active.map(row)}
          {unnamed.map(row)}
          {active.length + unnamed.length === 0 && (
            <tr>
              <td colSpan={8} className="empty">
                {hasFilters ? (
                  <>
                    No students match these filters.{' '}
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        setQ('');
                        setGrade('');
                        setOnlyOwed(false);
                      }}
                    >
                      Clear filters
                    </button>
                  </>
                ) : (
                  <EmptyState title="No students yet.">
                    Use Add student to start your caseload, or import your planner sheet in Settings.
                  </EmptyState>
                )}
              </td>
            </tr>
          )}
          {dismissed.length > 0 && (
            <tr className="ro-section">
              <td colSpan={8}>
                <button
                  type="button"
                  className="ro-section-btn"
                  aria-expanded={showDismissed}
                  onClick={() => setShowDismissed((v) => !v)}
                >
                  {showDismissed ? <ChevronDown size={16} strokeWidth={2.2} aria-hidden /> : <ChevronRight size={16} strokeWidth={2.2} aria-hidden />} Dismissed ({dismissed.length})
                </button>
              </td>
            </tr>
          )}
          {showDismissed && dismissed.map(row)}
        </tbody>
      </table>
    </div>
  );
}
