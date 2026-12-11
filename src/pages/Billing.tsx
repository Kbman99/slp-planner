import { Check } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useDialogs } from '../components/Dialog';
import { DataTable, searchRows, type Column } from '../components/DataTable';
import { useLogSession } from '../components/LogSession';
import { EmptyState } from '../components/Mascot';
import { Page, Stat } from '../components/Page';
import { CopyButton, Select, type Opt } from '../components/cells';
import { billingRows, matchesPersonFilter, monthOptions, WHOLE_YEAR, type BillingRow } from '../lib/billing';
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

  const columns = useMemo(
    (): Column<BillingRow>[] => [
      {
        key: 'date',
        header: 'Date',
        kind: 'computed',
        width: 96,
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
      { key: 'idNumber', header: 'ID #', kind: 'computed', render: (r) => r.idNumber },
      { key: 'grade', header: 'Grade', kind: 'computed', render: (r) => r.grade },
      { key: 'attendance', header: 'Attendance', kind: 'computed', get: (r) => r.log.attendance, render: (r) => r.log.attendance },
      { key: 'setting', header: 'Setting', kind: 'computed', get: (r) => r.log.setting, render: (r) => r.log.setting },
      { key: 'minutes', header: 'Minutes', kind: 'computed', get: (r) => r.log.minutes, render: (r) => r.log.minutes ?? '' },
      {
        key: 'note',
        header: 'Progress note',
        kind: 'computed',
        width: 340,
        render: (r) => (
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
      minutes: matches.reduce((a, r) => a + (r.log.minutes ?? 0), 0),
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
        ? `Only sessions matching “${search}”${matches.length > PAGE_SIZE ? ', on every page' : ''}.`
        : matches.length > PAGE_SIZE
          ? 'This includes the sessions on every page.'
          : undefined,
      confirmLabel: 'Mark billed',
    });
    if (ok) markBilled(ids, true, `Marked ${sessionCount(ids.size)} as billed`);
  };

  const allCaughtUp = rows.length === 0 && show === 'not' && data.sessionLogs.length > 0;

  return (
    <Page
      title="Billing Log"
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
          <EmptyState pose="celebrate" title="Every session is billed.">
            Switch to{' '}
            <button type="button" className="link-btn" onClick={() => setShow('all')}>
              All sessions
            </button>{' '}
            to review or copy notes from billed sessions.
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
          emptyText="Nothing to bill for this selection. Sessions you log show up here."
        />
      )}
    </Page>
  );
}
