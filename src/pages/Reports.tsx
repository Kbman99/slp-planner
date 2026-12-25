import { FileDown, Printer, Search, Sheet, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LineChart } from '../components/charts';
import { EmptyState } from '../components/Mascot';
import { Page } from '../components/Page';
import { Select, toOpts } from '../components/cells';
import { addDaysISO, fmtDate, parseISO, toISO, today } from '../lib/dates';
import { downloadTextFile } from '../lib/download';
import { useNav, useVisitState } from '../lib/nav';
import { activeStudents, nameMatches, personOptions, studentOptions } from '../lib/people';
import {
  REPORT_GROUPS,
  buildReport,
  reportDef,
  splitPersonLabel,
  toCsv,
  toggleShownIds,
  whoSummary,
  type Report,
  type ReportBlock,
  type ReportId,
  type ReportOptions,
  type ReportSwitch,
} from '../lib/reports';
import { currentPeriod, periodLabel, periodRange, SNAP_PERIODS, type SnapPeriod } from '../lib/snapshot';
import { useStore } from '../lib/store';
import { logProblem, type Problem } from '../lib/problems';
import { track } from '../lib/telemetry';
import { useDialogs } from '../components/Dialog';
import { confirmExport } from '../components/ExportNotice';
import { usePrintPreview } from '../components/PrintPreview';
import { ReportProblem } from '../components/Problems';
import type { Settings } from '../lib/types';

type Preset = SnapPeriod | 'month' | 'last30' | 'custom';

function presetRange(settings: Settings, preset: Exclude<Preset, 'custom'>, now: Date): { from: string; to: string } {
  const t = toISO(now);
  if (preset === 'month') return { from: `${t.slice(0, 7)}-01`, to: t };
  if (preset === 'last30') return { from: addDaysISO(t, -30), to: t };
  return periodRange(settings, preset, now);
}

const SWITCH_LABEL: Record<ReportSwitch, string> = {
  details: 'Student details',
  summary: 'Written summary',
  chart: 'Chart',
  scores: 'Every score',
  groupNotes: 'Group notes',
};
const NO_PICKED_PEOPLE: string[] = [];

export interface ReportSaveFeedback {
  status: string;
  problem: Problem | null;
}

export const EMPTY_SAVE_FEEDBACK: ReportSaveFeedback = { status: '', problem: null };

/** Print, save as PDF, or export to a spreadsheet: one preview that is exactly what comes out. */
export default function Reports() {
  const { data, setSettings } = useStore();
  const { params } = useNav();
  const { settings } = data;
  const now = today();
  const todayKey = toISO(now);

  const [id, setId] = useVisitState<ReportId>('reports.id', () => reportDef(params.report).id);
  const def = reportDef(id);
  // Kept per kind of report: student reports share their picks, and a caseload-wide one starts with everyone.
  const [who, setWho] = useVisitState<Record<string, string[]>>('reports.who', () => ({ [def.who]: params.who ? [params.who] : [] }));
  const picked = who[def.who] ?? NO_PICKED_PEOPLE;
  const [preset, setPreset] = useVisitState<Preset>('reports.preset', () => (params.report?.endsWith('Contacts') ? 'year' : currentPeriod(settings, now)));
  const [custom, setCustom] = useVisitState('reports.custom', () => periodRange(settings, 'year', now));
  const [initials, setInitials] = useVisitState('reports.initials', false);
  const [on, setOn] = useVisitState<Record<ReportSwitch, boolean>>('reports.on', { details: true, summary: true, chart: true, scores: true, groupNotes: false });
  const [contactType, setContactType] = useVisitState('reports.contactType', params.type ?? '');
  const [rows, setRows] = useVisitState('reports.rows', 10);
  const [feedback, setFeedback] = useState<ReportSaveFeedback>(EMPTY_SAVE_FEEDBACK);

  const { from, to } = preset === 'custom' ? custom : presetRange(settings, preset, now);
  const effectiveContactType = def.contactType ? contactType : '';
  const options = useMemo<ReportOptions>(
    () => ({ ...on, who: picked, from, to, initials, contactType: effectiveContactType, rows }),
    [on, picked, from, to, initials, effectiveContactType, rows],
  );
  const report = useMemo(() => buildReport(data, id, options, parseISO(todayKey)!), [data, id, options, todayKey]);
  const badRange = def.range && from > to;
  const ready = !report.empty && !badRange;
  // No student's name in the file name: it shows in folders, print queues and synced drives.
  const fileName = `${report.title} ${todayKey}`;

  useEffect(() => setFeedback(EMPTY_SAVE_FEEDBACK), [id, options]);

  const { print, preparing, preview } = usePrintPreview(fileName, id, ready && !def.sheetOnly);
  const { confirm } = useDialogs();
  const save = async (kind: 'pdf' | 'csv') => {
    if (!(await confirmExport(confirm, kind))) return;
    setFeedback(EMPTY_SAVE_FEEDBACK);
    const name = `${fileName}.${kind}`;
    try {
      let saved = true;
      if (kind === 'pdf') saved = await window.desktop!.savePdf(name);
      else if (window.desktop) saved = await window.desktop.saveFile(name, toCsv(report.csv!));
      else downloadTextFile(name, toCsv(report.csv!), 'text/csv');
      if (saved) {
        setFeedback({ status: kind === 'pdf' ? 'PDF saved.' : 'Spreadsheet saved.', problem: null });
        track('feature', 'reports', kind, id);
      }
    } catch (e) {
      logProblem('Report file not saved', e);
      setFeedback({
        status: 'That file couldn’t be saved. If it is open in another program, close it and try again.',
        problem: { title: 'A report file could not be saved', error: e },
      });
    }
  };

  return (
    <Page
      title="Reports"
      subtitle="Print, save a PDF, or export to a spreadsheet."
      actions={
        <>
          {feedback.status && <span className="rp-status" role="status">{feedback.status}</span>}
          {feedback.problem && <ReportProblem problem={feedback.problem} />}
          {report.csv && (
            <button type="button" className={`btn${def.sheetOnly ? ' btn-primary' : ''}`} disabled={!ready} onClick={() => void save('csv')}>
              <Sheet size={16} strokeWidth={2.2} aria-hidden /> Save spreadsheet
            </button>
          )}
          {!def.sheetOnly && (
            <>
              {window.desktop && (
                <button type="button" className="btn" disabled={!ready} onClick={() => void save('pdf')}>
                  <FileDown size={16} strokeWidth={2.2} aria-hidden /> Save PDF
                </button>
              )}
              <button type="button" className="btn btn-primary" disabled={!ready || preparing} onClick={print}>
                <Printer size={16} strokeWidth={2.2} aria-hidden /> Print
              </button>
            </>
          )}
        </>
      }
    >
      {preview}
      <div className="rp">
        <nav className="rp-list" aria-label="Reports">
          {REPORT_GROUPS.map((g) => (
            <section key={g.title} aria-labelledby={`rp-${g.title}`}>
              <h2 id={`rp-${g.title}`}>{g.title}</h2>
              {g.reports.map((r) => (
                <button key={r.id} type="button" className={r.id === id ? 'on' : undefined} aria-pressed={r.id === id} onClick={() => setId(r.id)}>
                  {r.label}
                </button>
              ))}
            </section>
          ))}
        </nav>

        <div className="rp-work">
          <div className="rp-options" data-area="report-options">
            <p className="rp-hint">{def.hint}.</p>
            <div className="rp-fields">
              {def.range && (
                <label className="field">
                  Dates
                  <select
                    value={preset}
                    onChange={(e) => {
                      const next = e.target.value as Preset;
                      if (next === 'custom') setCustom({ from, to });
                      setPreset(next);
                    }}
                  >
                    {SNAP_PERIODS.map((p) => (
                      <option key={p} value={p}>
                        {p === 'year' ? 'Whole school year' : periodLabel(p)}
                        {p !== 'year' && p === currentPeriod(settings, now) ? ' (this quarter)' : ''}
                      </option>
                    ))}
                    <option value="month">This month</option>
                    <option value="last30">Last 30 days</option>
                    <option value="custom">Pick dates…</option>
                  </select>
                </label>
              )}
              {def.range && preset === 'custom' && (
                <>
                  <label className="field">
                    From
                    <input type="date" value={custom.from} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} />
                  </label>
                  <label className="field">
                    To
                    <input type="date" value={custom.to} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} />
                  </label>
                </>
              )}
              {def.contactType && (
                <label className="field">
                  Contact type
                  <Select className="" value={contactType} options={toOpts(settings.lists.contactType)} onCommit={setContactType} placeholder="All types" />
                </label>
              )}
              {def.blankRows && (
                <label className="field">
                  Blank rows
                  <select value={rows} onChange={(e) => setRows(Number(e.target.value))}>
                    {[6, 10, 14, 20].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
              )}
              {!def.sheetOnly && (
                <label className="field rp-school">
                  School or district (optional)
                  <input value={settings.reportHeader ?? ''} placeholder="Shown under the title" onChange={(e) => setSettings((s) => ({ ...s, reportHeader: e.target.value }))} />
                </label>
              )}
            </div>

            <WhoPicker key={def.who} kind={def.who} picked={picked} onChange={(ids) => setWho((w) => ({ ...w, [def.who]: ids }))} />

            <div className="rp-switches">
              {def.switches?.map((k) => (
                <label key={k}>
                  <input type="checkbox" checked={on[k]} onChange={(e) => setOn((s) => ({ ...s, [k]: e.target.checked }))} /> {SWITCH_LABEL[k]}
                </label>
              ))}
              {def.who !== 'staff' && (
                <label>
                  <input type="checkbox" checked={initials} onChange={(e) => setInitials(e.target.checked)} /> Initials instead of names
                </label>
              )}
            </div>
            {on.groupNotes && def.switches?.includes('groupNotes') && (
              <p className="field-hint tone-warning">Group notes are shared by everyone in the session and may name other students.</p>
            )}
            {initials && <p className="field-hint">Birthdays and ID numbers are left out too. Notes and goals print as written, so check them for names.</p>}
            {badRange && <p className="field-hint tone-danger">The “From” date is after the “To” date.</p>}
          </div>

          {report.empty || badRange ? (
            <div className="rp-empty">
              {badRange ? (
                'Fix the dates to see the report.'
              ) : def.who === 'student' && !picked.length ? (
                <EmptyState pose="page" size={112} title="Who is this one for?">
                  Pick one or more students above and it fills in here.
                </EmptyState>
              ) : (
                <EmptyState size={88} title={report.empty} />
              )}
            </div>
          ) : (
            <Paper report={report} header={settings.reportHeader ?? ''} by={settings.userName} on={todayKey} />
          )}
        </div>
      </div>
    </Page>
  );
}

/** Choose who is in the report: one line when closed, a searchable checklist when open. */
function WhoPicker({ kind, picked, onChange }: { kind: 'student' | 'caseload' | 'person' | 'staff'; picked: string[]; onChange: (ids: string[]) => void }) {
  const { data } = useStore();
  const must = kind === 'student';
  const [open, setOpen] = useState(must && !picked.length);
  const [q, setQ] = useState('');
  const toggleBtnRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const noun = kind === 'staff' ? 'staff' : 'students';
  const people = useMemo(() => {
    if (kind === 'staff')
      return data.staff.filter((s) => s.name).sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ value: s.id, label: s.position ? `${s.name} (${s.position})` : s.name }));
    return kind === 'person' ? personOptions(data) : studentOptions(data);
  }, [data, kind]);
  const pickedSet = useMemo(() => new Set(picked), [picked]);
  const shown = useMemo(() => people.filter((p) => nameMatches(p.label, q)), [people, q]);
  const shownIds = useMemo(() => shown.map((p) => p.value), [shown]);
  const allShownPicked = shownIds.length > 0 && shownIds.every((id) => pickedSet.has(id));
  const activeIds = useMemo(() => (must ? activeStudents(data).map((s) => s.id) : []), [data, must]);
  const allActivePicked = must && activeIds.length > 0 && picked.length === activeIds.length && activeIds.every((id) => pickedSet.has(id));
  const names = useMemo(() => people.filter((p) => pickedSet.has(p.value)).map((p) => p.label), [people, pickedSet]);
  const toggle = (id: string) => onChange(pickedSet.has(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const summary = whoSummary(kind, names);
  const query = q.trim();
  const closePanel = (returnFocus = false) => {
    setOpen(false);
    setQ('');
    if (returnFocus) requestAnimationFrame(() => toggleBtnRef.current?.focus());
  };
  const toggleOpen = () => {
    if (open) {
      closePanel(false);
    } else {
      setOpen(true);
      if (people.length) requestAnimationFrame(() => searchRef.current?.focus());
    }
  };
  return (
    <div className="rp-who">
      <div className="rp-who-line">
        <span className="rp-who-label">{kind === 'staff' ? 'Staff' : 'Students'}</span>
        <strong className="rp-who-summary">{summary}</strong>
        <div className="rp-who-line-actions">
          <button ref={toggleBtnRef} type="button" className="link-btn" aria-expanded={open} onClick={toggleOpen}>
            {open ? 'Done' : names.length ? 'Change' : must ? 'Choose' : 'Narrow it down'}
          </button>
          {!open && names.length > 0 && (
            <button type="button" className="link-btn rp-who-reset" onClick={() => onChange([])}>
              {must ? 'Clear' : `All ${noun}`}
            </button>
          )}
        </div>
      </div>
      {open && (
        <div
          className="rp-who-panel"
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            if (q && document.activeElement === searchRef.current) {
              setQ('');
            } else {
              closePanel(true);
            }
          }}
        >
          <div className="rp-who-tools">
            <div className="goal-search rp-who-search">
              <Search size={15} strokeWidth={2.4} aria-hidden />
              <input
                ref={searchRef}
                type="search"
                className="search"
                placeholder={`Search ${noun}…`}
                aria-label={`Search ${noun}`}
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              {q && (
                <button
                  type="button"
                  className="rp-who-search-clear"
                  aria-label="Clear search"
                  onClick={() => {
                    setQ('');
                    searchRef.current?.focus();
                  }}
                >
                  <X size={14} strokeWidth={2.4} aria-hidden />
                </button>
              )}
            </div>
            <div className="rp-who-actions">
              {query && shown.length > 0 && (
                <button type="button" className="btn btn-small" onClick={() => onChange(toggleShownIds(picked, shownIds))}>
                  {allShownPicked ? `Deselect shown (${shown.length})` : `Select shown (${shown.length})`}
                </button>
              )}
              {must && (
                <button type="button" className="btn btn-small" disabled={!activeIds.length || allActivePicked} onClick={() => onChange(activeIds)}>
                  All active students
                </button>
              )}
              <button type="button" className="btn btn-small" disabled={!picked.length} onClick={() => onChange([])}>
                {must ? 'Clear' : `Back to all ${noun}`}
              </button>
            </div>
            {people.length > 0 && (
              <span className="rp-who-count" aria-live="polite">
                {query ? (
                  <>
                    <strong>{shown.length}</strong> of {people.length} shown
                    {names.length > 0 && <> · <strong>{names.length}</strong> selected</>}
                  </>
                ) : names.length > 0 ? (
                  <><strong>{names.length}</strong> of {people.length} selected</>
                ) : (
                  <><strong>{people.length}</strong> {noun}</>
                )}
              </span>
            )}
          </div>
          {shown.length > 0 ? (
            <ul className="rp-who-grid" aria-label={kind === 'staff' ? 'Staff list' : 'Student list'}>
              {shown.map((p) => {
                const checked = pickedSet.has(p.value);
                const { name, tag } = splitPersonLabel(p.label);
                return (
                  <li key={p.value}>
                    <label className={`rp-who-item${checked ? ' is-picked' : ''}`}>
                      <input type="checkbox" checked={checked} onChange={() => toggle(p.value)} />
                      <span className="rp-who-name">
                        {name}
                        {tag && <span className="rp-who-tag"> {tag}</span>}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rp-who-empty muted">
              {people.length ? (
                <>
                  Nobody matches “{query}”.{' '}
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      setQ('');
                      searchRef.current?.focus();
                    }}
                  >
                    Clear search
                  </button>
                </>
              ) : (
                `No ${noun} added yet.`
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** The printed pages. Always light, whatever the app's theme. */
function Paper({ report, header, by, on }: { report: Report; header: string; by: string; on: string }) {
  return (
    <div className="rp-papers" aria-label="Preview">
      {report.sheets.map((s) => (
        <article key={s.key} className="rp-paper">
          <header>
            <div>
              <h2>{report.title}</h2>
              {header.trim() && <p>{header.trim()}</p>}
            </div>
            <p className="rp-paper-meta">
              {report.range && <strong>{report.range}</strong>}
              <span>Printed {fmtDate(on)}{by.trim() && ` by ${by.trim()}`}</span>
            </p>
          </header>
          {s.subject && <p className="rp-subject">{s.subject}</p>}
          {s.facts.length > 0 && <Facts items={s.facts} />}
          {s.blocks.map((b, i) => <Block key={i} block={b} />)}
        </article>
      ))}
    </div>
  );
}

function Facts({ items }: { items: [string, string][] }) {
  return (
    <dl className="rp-facts">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Block({ block: b }: { block: ReportBlock }) {
  switch (b.kind) {
    case 'heading':
      return (
        <h3>
          {b.text}
          {b.aside && <span>{b.aside}</span>}
        </h3>
      );
    case 'text':
      return <p>{b.text}</p>;
    case 'facts':
      return <Facts items={b.items} />;
    case 'list': {
      const List = b.numbered ? 'ol' : 'ul';
      return (
        <List className="rp-goals">
          {b.items.map((it, i) => (
            <li key={i}>
              {it.text}
              {it.sub.length > 0 && <ul>{it.sub.map((x, j) => <li key={j}>{x}</li>)}</ul>}
            </li>
          ))}
        </List>
      );
    }
    case 'chart':
      return (
        <figure>
          <LineChart points={b.points} from={b.from} to={b.to} target={b.target} width={640} height={170} />
          <figcaption>Percent correct by session{b.target !== null && `. The dashed line is the ${b.target}% criterion`}.</figcaption>
        </figure>
      );
    case 'table':
      return (
        <table className={b.blank ? 'is-blank' : undefined}>
          <thead>
            <tr>{b.table.columns.map((c) => <th key={c.label} scope="col" className={c.num ? 'num' : undefined}>{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {b.table.rows.map((r, i) => (
              <tr key={i}>
                {r.map((v, j) => {
                  const c = b.table.columns[j];
                  return <td key={j} className={c.num ? 'num' : c.nowrap && v.length <= 24 ? 'nowrap' : undefined}>{v}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      );
  }
}
