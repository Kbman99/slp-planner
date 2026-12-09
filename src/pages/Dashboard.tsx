import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Card, Page } from '../components/Page';
import { CalendarExportDialog } from '../components/CalendarExportDialog';
import { BarChart, Donut } from '../components/charts';
import { useStore } from '../lib/store';
import { useNav, type PageId } from '../lib/nav';
import { MONTH_NAMES, today } from '../lib/dates';
import { computeDashboard } from '../lib/dashboard';

const QUICK_LINKS: { id: PageId; label: string; icon: string; color: string }[] = [
  { id: 'caseload', label: 'Caseload', icon: '👧🏽', color: 'var(--purple)' },
  { id: 'goals', label: 'Goals', icon: '🎯', color: 'var(--green)' },
  { id: 'availability', label: 'Availability', icon: '🕒', color: 'var(--blue)' },
  { id: 'iep', label: 'IEP Meetings', icon: '🗓️', color: 'var(--orange)' },
  { id: 'caseloadEvals', label: 'Caseload Evals', icon: '📋', color: 'var(--purple)' },
  { id: 'initialEvals', label: 'Initial Evals', icon: '🆕', color: 'var(--pink)' },
  { id: 'progressReports', label: 'Progress Reports', icon: '📈', color: 'var(--green)' },
  { id: 'sessionLogs', label: 'Sessions', icon: '📝', color: 'var(--blue)' },
  { id: 'tracker', label: 'Session Tracker', icon: '✅', color: 'var(--orange)' },
  { id: 'billing', label: 'Billing Log', icon: '💲', color: 'var(--purple)' },
  { id: 'dismissals', label: 'Dismissals', icon: '👋', color: 'var(--pink)' },
  { id: 'caregiverLog', label: 'Caregiver Contact Log', icon: '📞', color: 'var(--green)' },
  { id: 'staffInfo', label: 'Staff Contact Info', icon: '🏫', color: 'var(--blue)' },
  { id: 'staffLog', label: 'Staff Contact Log', icon: '💬', color: 'var(--orange)' },
  { id: 'ageCalc', label: 'Age Calculator', icon: '🎂', color: 'var(--purple)' },
  { id: 'settings', label: 'Settings & Backup', icon: '⚙️', color: 'var(--pink)' },
];

const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function Tile({
  value,
  label,
  sub,
  icon,
  color,
  onClick,
}: {
  value: ReactNode;
  label: string;
  sub?: string;
  icon: string;
  color: string;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="dash-tile-icon">{icon}</span>
      <span className="dash-tile-value">{value}</span>
      <span className="dash-tile-label">{label}</span>
      {sub && <span className="dash-tile-sub">{sub}</span>}
    </>
  );
  const style = { '--tile': color } as CSSProperties;
  return onClick ? (
    <button type="button" className="dash-tile clickable" style={style} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="dash-tile" style={style}>
      {body}
    </div>
  );
}

export default function Dashboard() {
  const { data } = useStore();
  const [exporting, setExporting] = useState(false);
  const { go } = useNav();
  const now = today();
  const d = useMemo(() => computeDashboard(data, today()), [data]);
  const monthName = MONTH_NAMES[now.getMonth()];

  return (
    <Page title="My Dashboard" icon="🌟">
      <div className="dash-top">
        <button type="button" className={`dash-hero stage-${d.mascot}`} onClick={() => go('tracker')} title="Open Session Tracker">
          <img src={`./img/mascot-${d.mascot}.png`} alt="" className="dash-mascot" />
          <div className="dash-hero-text">
            <div className="dash-date">
              {now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
            </div>
            <div className="dash-caption">{d.caption}</div>
            <div className="muted">{d.behind ? 'Makeups owed across your caseload' : 'No makeup sessions owed'}</div>
          </div>
        </button>
        <Card title="⚡ Quick links" color="var(--purple)" className="dash-links-card">
          <div className="dash-links">
            {QUICK_LINKS.map((l) => (
              <button
                key={l.id}
                type="button"
                className="dash-link"
                style={{ '--tile': l.color } as CSSProperties}
                onClick={() => go(l.id, {}, 'quick_link')}
              >
                <span>{l.icon}</span>
                {l.label}
              </button>
            ))}
          </div>
        </Card>
      </div>

      <h2 className="dash-section">📊 Caseload overview</h2>
      <div className="dash-tiles">
        <Tile icon="👧🏽" value={d.caseloadSize} label="Caseload size" color="var(--purple)" onClick={() => go('caseload')} />
        <Tile icon="🗣️" value={d.speechOnly} label="Total speech only" color="var(--pink)" />
        <Tile
          icon="⏱️"
          value={fmtNum(d.minutesWeek)}
          label="Service minutes / week"
          sub={`${fmtNum(d.minutesMonth)} per month`}
          color="var(--green)"
        />
        <Tile icon="🔁" value={d.triennials} label="Triennials due this year" color="var(--blue)" />
        <Tile
          icon="👋"
          value={d.speechDismissals}
          label="Speech dismissals this year"
          sub={`${d.movedWithdrew} moved / withdrew`}
          color="var(--orange)"
          onClick={() => go('dismissals')}
        />
        <Tile icon="🆕" value={d.addedThisYear} label="Students added this year" color="var(--yellow)" />
      </div>

      <h2 className="dash-section">🚨 Alerts</h2>
      <div className="dash-tiles">
        <Tile
          icon="📋"
          value={d.caseloadEvalsDue60}
          label="Caseload evals due in next 60 days"
          color={d.caseloadEvalsDue60 ? 'var(--red)' : 'var(--green)'}
          onClick={() => go('caseloadEvals')}
        />
        <Tile
          icon="🆕"
          value={d.initialEvalsDue60}
          label="Initial evals due in next 60 days"
          color={d.initialEvalsDue60 ? 'var(--red)' : 'var(--green)'}
          onClick={() => go('initialEvals')}
        />
        <Tile
          icon="🗓️"
          value={d.iepRemainingMonth}
          label={`IEP meetings remaining in ${monthName}`}
          color={d.iepRemainingMonth ? 'var(--orange)' : 'var(--green)'}
          onClick={() => go('iep')}
        />
      </div>

      <div className="dash-bottom">
        <Card title="🧪 Evaluations" color="var(--blue)">
          <BarChart
            data={[
              { label: 'Completed', value: d.evals.completed, color: 'var(--green)' },
              { label: 'In Progress', value: d.evals.inProgress, color: 'var(--yellow)' },
              { label: 'Not Started', value: d.evals.notStarted, color: 'var(--red)' },
            ]}
          />
        </Card>
        <Card title="🗓️ IEP meetings" color="var(--pink)">
          <Donut
            data={[
              { label: 'Completed', value: d.iepDone, color: 'var(--green)' },
              { label: 'Remaining', value: d.iepRemaining, color: 'var(--pink)' },
            ]}
            center={String(d.iepDone + d.iepRemaining)}
          />
        </Card>
        <Card
          title={
            <>
              ⏰ Coming up · next 2 weeks
              <button type="button" className="btn btn-small" style={{ float: 'right' }} onClick={() => setExporting(true)}>
                📅 Export
              </button>
            </>
          }
          color="var(--orange)" className="dash-coming">
          {d.comingUp.length ? (
            <ul className="dash-coming-list">
              {d.comingUp.map((it, i) => (
                <li key={i} className={it.tone ? `tone-${it.tone}` : undefined} onClick={() => go(it.page, it.params)}>
                  <span className="dash-coming-date">{it.dateLabel}</span>
                  <span>{it.text}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="dash-clear">✅ Nothing due or overdue!</p>
          )}
        </Card>
      </div>
      {exporting && <CalendarExportDialog onClose={() => setExporting(false)} />}
    </Page>
  );
}
