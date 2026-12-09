import { useState } from 'react';
import { useDialogs } from '../components/Dialog';
import { DataTable, type Column } from '../components/DataTable';
import { Page, Stat } from '../components/Page';
import { CopyButton, Select, type Opt } from '../components/cells';
import { billingRows, monthOptions, WHOLE_YEAR, type BillingRow } from '../lib/billing';
import { fmtDate, today } from '../lib/dates';
import { useStore } from '../lib/store';

const SHOW_OPTS: Opt[] = [
  { value: 'not', label: 'Not billed yet' },
  { value: 'all', label: 'All sessions' },
];

const COLUMNS: Column<BillingRow>[] = [
  { key: 'date', header: 'Date', kind: 'computed', width: 90, get: (r) => r.log.date, render: (r) => fmtDate(r.log.date) },
  { key: 'student', header: 'Student', kind: 'computed', width: 150, render: (r) => r.student },
  { key: 'idNumber', header: 'ID #', kind: 'computed', render: (r) => r.idNumber },
  { key: 'grade', header: 'Grade', kind: 'computed', render: (r) => r.grade },
  { key: 'attendance', header: 'Attendance', kind: 'computed', get: (r) => r.log.attendance, render: (r) => r.log.attendance },
  { key: 'setting', header: 'Setting', kind: 'computed', get: (r) => r.log.setting, render: (r) => r.log.setting },
  { key: 'minutes', header: 'Minutes', kind: 'computed', get: (r) => r.log.minutes, render: (r) => r.log.minutes ?? '' },
  {
    key: 'note',
    header: 'Progress note (click → copy → paste into Frontline)',
    kind: 'computed',
    width: 480,
    render: (r) => (
      <div className="billing-note">
        <span>{r.note}</span>
        <CopyButton text={r.note} />
      </div>
    ),
  },
  { key: 'billed', header: 'Billed ✓', kind: 'check' },
];

export default function Billing() {
  const { data, setData } = useStore();
  const { confirm } = useDialogs();
  const td = today();
  const months = monthOptions(td);
  const [month, setMonth] = useState(WHOLE_YEAR);
  const [show, setShow] = useState('not');
  const rows = billingRows(data, month, show === 'not', td);

  const minutes = rows.reduce((a, r) => a + (r.log.minutes ?? 0), 0);
  const notBilled = rows.filter((r) => !r.log.billed).length;

  const markBilled = (ids: Set<string>, billed: boolean) =>
    setData((d) => ({
      ...d,
      sessionLogs: d.sessionLogs.map((l) => (ids.has(l.id) && l.billed !== billed ? { ...l, billed } : l)),
    }));

  const allNotes = rows.map((r) => `${fmtDate(r.log.date)} – ${r.student}: ${r.note}`).join('\n\n');

  return (
    <Page
      title="Billing Log"
      icon="💵"
      stats={
        <>
          <Stat label="Sessions" value={rows.length} icon="🗓️" />
          <Stat label="Minutes" value={minutes} icon="⏱️" color="var(--blue)" />
          <Stat label="Not billed" value={notBilled} icon="⏳" color={notBilled ? 'var(--orange)' : 'var(--green)'} />
        </>
      }
      actions={
        <>
          <button
            type="button"
            className="btn btn-primary"
            disabled={notBilled === 0}
            onClick={async () =>
              (await confirm({ title: `Mark ${notBilled} session(s) as billed?`, confirmLabel: 'Mark billed' })) &&
              markBilled(new Set(rows.map((r) => r.id)), true)
            }
          >
            ✓ Mark all shown as billed
          </button>
          <CopyButton text={allNotes} label="📋 Copy all notes" />
        </>
      }
    >
      <DataTable
        rows={rows}
        columns={COLUMNS}
        onPatch={(id, p) => {
          if (p.billed !== undefined) markBilled(new Set([id]), p.billed);
        }}
        toolbar={
          <>
            <label className="billing-filter">
              Month
              <Select value={month} options={months} onCommit={setMonth} className="filter" placeholder="Whole school year" />
            </label>
            <label className="billing-filter">
              Show
              <Select value={show} options={SHOW_OPTS} onCommit={(v) => setShow(v || 'not')} className="filter" />
            </label>
            <span className="muted">
              {rows.length} sessions · {minutes} minutes · {notBilled} not billed
            </span>
          </>
        }
        emptyText="No billable sessions for this selection"
      />
    </Page>
  );
}
