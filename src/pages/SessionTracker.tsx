import { DataTable, type Column } from '../components/DataTable';
import { Card, Page, Stat } from '../components/Page';
import { DateInput, NumberInput, Select, toOpts } from '../components/cells';
import { useNav } from '../lib/nav';
import { fmtDate, fmtMD, mondayOf, toISO, today } from '../lib/dates';
import { useStore } from '../lib/store';
import { computeTracker, type TrackerRow, type WeekType } from '../lib/tracker';
import type { TrackerSettings } from '../lib/types';

type Row = TrackerRow & { id: string };

const WEEK_TYPES: WeekType[] = ['Direct', 'Indirect', 'No School'];

const COLUMNS: Column<Row>[] = [
  { key: 'name', header: 'Student', kind: 'computed', sticky: true, width: 170, render: (r) => r.name },
  { key: 'sessions', header: 'Sessions', kind: 'computed', render: (r) => r.sessions ?? '' },
  { key: 'perPeriod', header: 'Per period', kind: 'computed', render: (r) => r.perPeriod },
  { key: 'expected', header: 'Sessions expected', kind: 'computed', render: (r) => r.expected },
  { key: 'done', header: 'Sessions done', kind: 'computed', render: (r) => r.done },
  {
    key: 'pctDone',
    header: '% done',
    kind: 'computed',
    render: (r) => (r.pctDone === null ? '' : `${Math.round(r.pctDone * 100)}%`),
    cellClass: (r) => (r.pctDone !== null && r.pctDone < 0.8 ? 'warn-60' : undefined),
  },
  { key: 'excused', header: 'Excused misses', kind: 'computed', render: (r) => r.excused },
  { key: 'makeupsDone', header: 'Makeups done', kind: 'computed', render: (r) => r.makeupsDone },
  {
    key: 'owed',
    header: 'Makeups still owed',
    kind: 'computed',
    render: (r) => r.owed,
    cellClass: (r) => (r.owed > 0 ? 'warn-30' : undefined),
  },
];

export default function SessionTracker() {
  const { data, setSettings } = useStore();
  const { go } = useNav();
  const td = today();
  const t = computeTracker(data, td);
  const cfg = data.settings.tracker;
  const cm = toISO(mondayOf(td));
  const rows: Row[] = t.rows.map((r) => ({ ...r, id: r.studentId }));
  const goSessions = () => go('sessionLogs');
  const totalOwed = t.rows.reduce((a, r) => a + r.owed, 0);

  const setCfg = (p: Partial<TrackerSettings>) => setSettings((s) => ({ ...s, tracker: { ...s.tracker, ...p } }));
  const setWeekType = (monday: string, type: string) =>
    setSettings((s) => {
      const tr = s.tracker;
      const indirect = tr.indirectWeeks.filter((m) => m !== monday);
      const noSchool = tr.noSchoolWeeks.filter((m) => m !== monday);
      if (type === 'Indirect') indirect.push(monday);
      if (type === 'No School') noSchool.push(monday);
      return { ...s, tracker: { ...tr, indirectWeeks: indirect.sort(), noSchoolWeeks: noSchool.sort() } };
    });

  return (
    <Page
      title="Session Tracker"
      icon="📈"
      stats={
        <>
          <Stat label={`Direct weeks so far · as of ${fmtMD(td)}`} value={t.directWeeksSoFar} icon="📆" />
          <Stat
            label="Makeups owed"
            value={totalOwed}
            icon="⏳"
            color={totalOwed ? 'var(--red)' : 'var(--green)'}
            onClick={goSessions}
          />
          <Stat label="Students tracked" value={t.rows.length} icon="🧒" color="var(--blue)" />
        </>
      }
      actions={
        <button type="button" className="btn" onClick={goSessions}>
          👀 Who's left this week →
        </button>
      }
    >
      <div className="cards tracker-cards">
        <Card title="⚙️ School year" color="var(--purple)">
          <div className="row">
            <label className="field">
              First Monday
              <DateInput value={cfg.firstMonday} onCommit={(firstMonday) => setCfg({ firstMonday })} />
            </label>
            <label className="field">
              Last day
              <DateInput value={cfg.lastDay} onCommit={(lastDay) => setCfg({ lastDay })} />
            </label>
            <label className="field">
              Session days / week
              <NumberInput
                value={cfg.sessionDays}
                onCommit={(n) => n !== null && n >= 1 && setCfg({ sessionDays: Math.round(n) })}
              />
            </label>
          </div>
          <p className="muted tracker-note">
            {t.weeks.length} weeks · {t.weeks.filter((w) => w.type === 'Direct').length} direct ·{' '}
            {t.weeks.filter((w) => w.type === 'Indirect').length} indirect ·{' '}
            {t.weeks.filter((w) => w.type === 'No School').length} no school
          </p>
        </Card>
      </div>

      <div className="tracker-layout">
        <DataTable
          rows={rows}
          columns={COLUMNS}
          onPatch={() => undefined}
          emptyText="No active students on the caseload."
        />
        <Card title="📅 Weeks" color="var(--blue)" className="tracker-weeks">
          {t.weeks.length === 0 && <p className="muted">Set the first Monday and last day.</p>}
          <table className="grid">
            <thead>
              <tr>
                <th>Week of</th>
                <th>Type</th>
              </tr>
            </thead>
            <tbody>
              {t.weeks.map((w) => (
                <tr key={w.monday} className={w.monday === cm ? 'current-week' : undefined}>
                  <td>{fmtDate(w.monday)}</td>
                  <td className={w.type === 'No School' ? 'warn-60' : w.type === 'Indirect' ? 'late' : undefined}>
                    <Select
                      value={w.type}
                      options={toOpts(WEEK_TYPES)}
                      onCommit={(v) => setWeekType(w.monday, v || 'Direct')}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </Page>
  );
}
