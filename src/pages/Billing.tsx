import { Check } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useDialogs } from '../components/Dialog';
import { COMPACT_TABLE_BELOW, DataTable, searchRows, type Column } from '../components/DataTable';
import { useLogSession } from '../components/LogSession';
import { EmptyState } from '../components/Mascot';
import { Page, Stat } from '../components/Page';
import { CopyButton, Select, TextArea, type Opt } from '../components/cells';
import { absenceNote, billingRows, inBillingLog, matchesPersonFilter, monthOptions, monthRange, WHOLE_YEAR, type BillingRow } from '../lib/billing';
import { fmtDate, parseISO, todayISO } from '../lib/dates';
import { useNav } from '../lib/nav';
import { personOptions } from '../lib/people';
import { useStore } from '../lib/store';

const SHOW_OPTS: Opt[] = [
  { value: 'not', label: 'Not billed yet' },
  { value: 'all', label: 'All sessions' },
];

const PAGE_SIZE = 50;
const PAGE_SIZES = [50, 100, 200];

const sessionCount = (n: number) => `${n} ${n === 1 ? 'session' : 'sessions'}`;

/** School-year billing status so prior-year logs never trigger a false "every session is billed" state. */
export function billingYearStatus(
  sessionLogs: { date: string; studentId: string; attendance: string; setting: string; billed: boolean }[],
  today: Date,
): { thisYearLogs: number; priorYearUnbilled: number } {
  const [yearStart, yearEnd] = monthRange(WHOLE_YEAR, today);
  let thisYearLogs = 0;
  let priorYearUnbilled = 0;
  for (const log of sessionLogs) {
    if (!log.date || !inBillingLog(log)) continue;
    if (log.date >= yearStart && log.date <= yearEnd) thisYearLogs++;
    else if (log.date < yearStart && !log.billed) priorYearUnbilled++;
  }
  return { thisYearLogs, priorYearUnbilled };
}

export default function Billing() {
  const { data, setData } = useStore();
  const { confirm } = useDialogs();
  const { go } = useNav();
  const logSession = useLogSession();
  const todayIso = todayISO();
  const months = useMemo(() => monthOptions(parseISO(todayIso)!), [todayIso]);
  const [month, setMonth] = useState(WHOLE_YEAR);
  const [show, setShow] = useState('not');
  const [who, setWho] = useState('');
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    const forPeriod = billingRows(data, month, show === 'not', parseISO(todayIso)!);
    return who ? forPeriod.filter((r) => matchesPersonFilter(data, r.log.studentId, who)) : forPeriod;
  }, [data, month, show, who, todayIso]);
  const studentOpts = useMemo(() => personOptions(data), [data]);

  const markBilled = (ids: Set<string>, billed: boolean, undoLabel?: string) =>
    setData(
      (d) => ({
        ...d,
        sessionLogs: d.sessionLogs.map((l) => (ids.has(l.id) && l.billed !== billed ? { ...l, billed } : l)),
      }),
      undoLabel,
    );

  const setNote = (id: string, note: string) =>
    setData(
      (d) => ({
        ...d,
        sessionLogs: d.sessionLogs.map((l) => {
          if (l.id !== id) return l;
          const { billingNote: _old, ...rest } = l;
          return note.trim() ? { ...rest, billingNote: note } : rest;
        }),
      }),
      'Edited billing note',
    );

  const columns = useMemo(
    (): Column<BillingRow>[] => [
      {
        key: 'date',
        header: 'Date',
        kind: 'computed',
        width: 96,
        narrowWidth: 84,
        get: (r) => r.log.date,
        render: (r) => (
          <button type="button" className="link-btn" title="Open session" onClick={() => logSession({ logId: r.id })}>
            {fmtDate(r.log.date)}
          </button>
        ),
      },
      {
        key: 'student',
        header: 'Student',
        kind: 'computed',
        width: 150,
        narrowWidth: 110,
        sortValue: (r) => r.student,
        searchText: (r) => r.student,
        render: (r) =>
          r.nav ? (
            <button type="button" className="link-btn" onClick={() => go(r.nav!.page, r.nav!.params)}>
              {r.student}
            </button>
          ) : (
            r.student
          ),
      },
      // A narrow window drops these two first: the student's name links to the rest.
      { key: 'idNumber', header: 'ID #', kind: 'computed', hideBelow: COMPACT_TABLE_BELOW, render: (r) => r.idNumber },
      { key: 'grade', header: 'Grade', kind: 'computed', hideBelow: COMPACT_TABLE_BELOW, render: (r) => r.grade },
      { key: 'attendance', header: 'Attendance', kind: 'computed', get: (r) => r.log.attendance, render: (r) => r.log.attendance },
      { key: 'setting', header: 'Setting', kind: 'computed', get: (r) => r.log.setting, render: (r) => r.log.setting },
      { key: 'minutes', header: 'Minutes', kind: 'computed', get: (r) => (r.missed ? null : r.log.minutes), render: (r) => (r.missed ? '' : (r.log.minutes ?? '')) },
      {
        key: 'note',
        header: 'Progress note',
        kind: 'computed',
        width: 340,
        narrowWidth: 220,
        searchText: (r) => r.note,
        render: (r) =>
          r.missed ? (
            // Missed sessions are billed too; the note is hers to write, with a suggestion until she does.
            <div className="billing-note">
              <TextArea
                value={r.log.billingNote ?? ''}
                rows={2}
                placeholder={absenceNote(r.log, r.student)}
                ariaLabel={`Billing note for ${r.student}, ${fmtDate(r.log.date)}`}
                onCommit={(v) => setNote(r.id, v)}
              />
              <CopyButton text={r.note} />
            </div>
          ) : (
            <div className="billing-note">
              <span>{r.note}</span>
              <CopyButton text={r.note} />
            </div>
          ),
      },
      // A checkbox has no words to find; without this, "al" would match the hidden "false" of every unbilled session.
      { key: 'billed', header: 'Billed', kind: 'check', searchText: () => '' },
    ],
    [go, logSession],
  );

  // What the filters and the search leave, on every page. The counts, the copy and the billing all use this one list.
  const matches = useMemo(() => searchRows(rows, columns, query), [rows, columns, query]);
  const { minutes, unbilledIds, allNotes } = useMemo(
    () => ({
      minutes: matches.reduce((a, r) => a + (r.missed ? 0 : (r.log.minutes ?? 0)), 0),
      unbilledIds: matches.filter((r) => !r.log.billed).map((r) => r.id),
      allNotes: matches.map((r) => `${fmtDate(r.log.date)} – ${r.student}: ${r.note}`).join('\n\n'),
    }),
    [matches],
  );
  const notBilled = unbilledIds.length;

  const billMatches = async () => {
    // Fixed before asking, so what is billed is what the question counted, whatever changes while it is open.
    const ids = new Set(unbilledIds);
    const search = query.trim();
    const ok = await confirm({
      title: `Mark ${sessionCount(ids.size)} as billed?`,
      message: search
        ? matches.length > PAGE_SIZE ? `This includes all sessions matching “${search}” across all pages.` : `This includes only sessions matching “${search}”.`
        : matches.length > PAGE_SIZE
          ? 'Includes sessions on every page, not just this one.'
          : undefined,
      confirmLabel: 'Mark billed',
    });
    if (ok) markBilled(ids, true, `Marked ${sessionCount(ids.size)} as billed`);
  };

  const yearStatus = useMemo(
    () => billingYearStatus(data.sessionLogs, parseISO(todayIso)!),
    [data.sessionLogs, todayIso],
  );
  const allCaughtUp = rows.length === 0 && show === 'not' && yearStatus.thisYearLogs > 0;
  const priorNote =
    yearStatus.priorYearUnbilled > 0
      ? `${sessionCount(yearStatus.priorYearUnbilled)} from an earlier school year ${yearStatus.priorYearUnbilled === 1 ? 'is' : 'are'} still unbilled on Sessions.`
      : '';

  return (
    <Page
      title="Billing Log"
      subtitle={matches.length > 0 ? 'Copied notes can include student names. Paste them only into district-approved systems.' : undefined}
      stats={
        <>
          <Stat label={matches.length === 1 ? 'session' : 'sessions'} value={matches.length} />
          <Stat label="minutes" value={minutes} />
          <Stat label="not billed" value={notBilled} tone={notBilled ? 'warning' : undefined} />
        </>
      }
      actions={
        <>
          {matches.length > 0 && (
            <CopyButton
              text={allNotes}
              label={matches.length === 1 ? 'Copy 1 note' : `Copy ${matches.length} notes`}
              className="btn"
            />
          )}
          <button type="button" className="btn btn-primary" disabled={notBilled === 0} onClick={billMatches}>
            <Check size={16} strokeWidth={2.2} aria-hidden /> {notBilled ? `Mark ${notBilled} as billed` : 'Mark as billed'}
          </button>
        </>
      }
    >
      {allCaughtUp && !who && month === WHOLE_YEAR ? (
        <div className="billing-caught-up">
          <EmptyState pose="celebrate" title="Every session this school year is billed.">
            Switch to{' '}
            <button type="button" className="link-btn" onClick={() => setShow('all')}>
              All sessions
            </button>{' '}
            to review or copy notes from billed sessions.{priorNote && ` ${priorNote}`}
          </EmptyState>
        </div>
      ) : (
        <DataTable
          rows={rows}
          columns={columns}
          search={{ query, onQueryChange: setQuery, matches }}
          pageSize={PAGE_SIZE}
          pageSizeOptions={PAGE_SIZES}
          resetPageKey={`${month}|${show}|${who}`}
          fitNarrow
          onPatch={(id, p) => {
            if (p.billed !== undefined) {
              const row = rows.find((r) => r.id === id);
              markBilled(
                new Set([id]),
                p.billed,
                `${p.billed ? 'Marked billed' : 'Marked unbilled'}${row ? `: ${row.student}` : ''}`,
              );
            }
          }}
          toolbar={
            <>
              <label className="billing-filter">
                Month
                <Select value={month} options={months} onCommit={setMonth} className="filter" placeholder="Whole school year" />
              </label>
              <label className="billing-filter">
                Student
                <Select value={who} options={studentOpts} onCommit={setWho} className="filter" placeholder="All students" />
              </label>
              <label className="billing-filter">
                Show
                <Select value={show} options={SHOW_OPTS} onCommit={(v) => setShow(v || 'not')} className="filter" />
              </label>
            </>
          }
          emptyText={
            priorNote && month === WHOLE_YEAR && !who && show === 'not'
              ? `Nothing to bill this school year yet. ${priorNote}`
              : 'Nothing to bill for this selection. Sessions you log show up here.'
          }
        />
      )}
    </Page>
  );
}
