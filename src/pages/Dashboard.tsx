import { useMemo, useState } from 'react';
import { CalendarDays, Check, ChevronRight } from 'lucide-react';
import { Card, Page, Stat, type Tone } from '../components/Page';
import { CalendarExportDialog } from '../components/CalendarExportDialog';
import { BarChart, Donut } from '../components/charts';
import { useStore } from '../lib/store';
import { useNav } from '../lib/nav';
import { MONTH_NAMES, today } from '../lib/dates';
import { computeDashboard } from '../lib/dashboard';

const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

function greeting(now: Date): string {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/** One hairline row: a label, its number, and a chevron when it opens a page. */
function Fact({ label, value, tone, onClick }: { label: string; value: number; tone?: Tone; onClick?: () => void }) {
  const body = (
    <>
      <span className="dash-fact-label">{label}</span>
      <span className={`dash-fact-value${tone ? ` tone-${tone}` : ''}`}>{value}</span>
      {onClick ? (
        <ChevronRight size={16} strokeWidth={2.2} className="dash-chev" aria-hidden />
      ) : (
        <span className="dash-chev-space" aria-hidden />
      )}
    </>
  );
  return (
    <li>
      {onClick ? (
        <button type="button" className="dash-fact clickable" onClick={onClick}>
          {body}
        </button>
      ) : (
        <div className="dash-fact">{body}</div>
      )}
    </li>
  );
}

export default function Dashboard() {
  const { data } = useStore();
  const [exporting, setExporting] = useState(false);
  const { go } = useNav();
  const now = today();
  const d = useMemo(() => computeDashboard(data, today()), [data]);
  const monthName = MONTH_NAMES[now.getMonth()];
  const overdue = d.comingUp.filter((it) => it.tone === 'past').length;
  const dueSoon = d.comingUp.filter((it) => it.tone === 'today' || it.tone === 'soon').length;

  return (
    <Page
      title={greeting(new Date())}
      subtitle={now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
      stats={
        <>
          <Stat value={d.caseloadSize} label={plural(d.caseloadSize, 'student')} onClick={() => go('caseload')} />
          <Stat value={d.speechOnly} label="speech only" />
          <Stat value={fmtNum(d.minutesWeek)} label="service minutes a week" />
          <Stat value={fmtNum(d.minutesMonth)} label="a month" />
        </>
      }
      actions={
        <button type="button" className="btn" onClick={() => setExporting(true)}>
          <CalendarDays size={17} strokeWidth={2.2} aria-hidden />
          Export to calendar
        </button>
      }
    >
      <div className="dash-grid">
        <Card
          title="Coming up"
          className="dash-coming"
          actions={
            <span className="dash-head-note">
              {overdue > 0 && <span className="tone-danger">{overdue} overdue · </span>}
              {dueSoon > 0 && <span className="tone-warning">{dueSoon} due soon · </span>}
              next two weeks
            </span>
          }
        >
          {d.comingUp.length ? (
            <ul className="dash-list">
              {d.comingUp.map((it, i) => (
                <li key={i}>
                  <button
                    type="button"
                    className={`dash-item${it.tone ? ` tone-${it.tone}` : ''}`}
                    onClick={() => go(it.page, it.params)}
                  >
                    <span className="dash-item-date">{it.dateLabel}</span>
                    <span className="dash-item-text">{it.text}</span>
                    {it.tone === 'past' && <span className="dash-pill">Overdue</span>}
                    <ChevronRight size={16} strokeWidth={2.2} className="dash-chev" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="dash-clear">
              <Check size={18} strokeWidth={2.4} aria-hidden />
              Nothing due or overdue in the next two weeks
            </p>
          )}
        </Card>

        <div className="dash-side">
          <Card title="Sessions">
            <div className="dash-sessions">
              {d.behind > 0 ? (
                <>
                  <p className="dash-sessions-main tone-warning">
                    {d.behind} {plural(d.behind, 'session')} behind
                  </p>
                  <p className="dash-note">Makeups owed across your caseload</p>
                </>
              ) : (
                <>
                  <p className="dash-sessions-main tone-success">
                    <Check size={20} strokeWidth={2.6} aria-hidden />
                    All caught up
                  </p>
                  <p className="dash-note">No makeup sessions owed</p>
                </>
              )}
              <button type="button" className="btn btn-quiet btn-small dash-sessions-link" onClick={() => go('tracker')}>
                {d.behind > 0 ? 'See who is owed' : 'Open session tracker'}
                <ChevronRight size={16} strokeWidth={2.2} aria-hidden />
              </button>
            </div>
          </Card>

          <Card title="Deadlines">
            <ul className="dash-facts">
              <Fact
                label="Caseload evals due in 60 days"
                value={d.caseloadEvalsDue60}
                tone={d.caseloadEvalsDue60 ? 'warning' : undefined}
                onClick={() => go('caseloadEvals')}
              />
              <Fact
                label="Initial evals due in 60 days"
                value={d.initialEvalsDue60}
                tone={d.initialEvalsDue60 ? 'warning' : undefined}
                onClick={() => go('initialEvals')}
              />
              <Fact
                label={`IEP meetings left in ${monthName}`}
                value={d.iepRemainingMonth}
                tone={d.iepRemainingMonth ? 'warning' : undefined}
                onClick={() => go('iep')}
              />
            </ul>
          </Card>
        </div>
      </div>

      <div className="dash-lower">
        <Card title="Evaluations">
          {d.evals.completed + d.evals.inProgress + d.evals.notStarted > 0 ? (
            <BarChart
              data={[
                { label: 'Completed', value: d.evals.completed, color: 'var(--success)' },
                { label: 'In progress', value: d.evals.inProgress, color: 'var(--accent)' },
                { label: 'Not started', value: d.evals.notStarted, color: 'var(--faint)' },
              ]}
            />
          ) : (
            <p className="dash-note">No evaluations yet.</p>
          )}
        </Card>
        <Card title="IEP meetings">
          <Donut
            data={[
              { label: 'Completed', value: d.iepDone, color: 'var(--success)' },
              { label: 'Remaining', value: d.iepRemaining, color: 'var(--accent)' },
            ]}
            center={String(d.iepDone + d.iepRemaining)}
          />
        </Card>
        <Card title="This school year">
          <ul className="dash-facts">
            <Fact label="Triennials due" value={d.triennials} />
            <Fact label="Students added" value={d.addedThisYear} />
            <Fact label="Dismissed from speech" value={d.speechDismissals} onClick={() => go('dismissals')} />
            <Fact label="Moved or withdrew" value={d.movedWithdrew} />
          </ul>
        </Card>
      </div>
      {exporting && <CalendarExportDialog onClose={() => setExporting(false)} />}
    </Page>
  );
}
