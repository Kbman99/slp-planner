import { useEffect, useState } from 'react';
import { NotebookPen } from 'lucide-react';
import { useStore } from '../lib/store';
import { fmtDowMD, todayISO } from '../lib/dates';
import { findPerson, listName, listShortName } from '../lib/people';
import { fmtClock } from '../lib/schedule';
import { liveDrafts } from '../lib/sessionDraft';
import type { AppData, SessionDraft } from '../lib/types';
import { IconChip } from './Page';
import { useListPeek } from './SessionPeek';
import { useLogSession } from './LogSession';
import '../pages/sessionDrafts.css';

/** Resolved display name for a session log's person id (full or short), or '' for unknown/orphan ids. */
export function sessionPersonLabel(data: AppData, id: string, short = false): string {
  const p = findPerson(data, id);
  if (!p) return '';
  return short ? listShortName(data, p.rec) : listName(data, p.rec);
}

/** Unfinished sessions listed before "Show all". */
const DRAFTS_SHOWN = 4;

/** When and what kind of session a draft is: "Today · Makeup · Group". Never its notes or scores. */
function draftDetail({ draft }: SessionDraft): string {
  const attendance = draft.entries[0]?.attendance;
  return [
    !draft.date ? 'No date' : draft.date === todayISO() ? 'Today' : fmtDowMD(draft.date),
    attendance && attendance !== 'Present' && draft.entries.every((e) => e.attendance === attendance) ? attendance : '',
    draft.setting,
    draft.originalIds.length ? 'Editing a logged session' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Sessions started but not saved, above every view so they can be picked up from here. Nothing at all when there are none. */
export function UnfinishedSessions({ showAll = false, remember, openDrafts }: { openDrafts?: () => void; showAll?: boolean; remember?: (all: boolean) => void }) {
  const { data } = useStore();
  const logSession = useLogSession();
  const [all, setAll] = useState(showAll);
  useEffect(() => {
    remember?.(all);
  }, [all, remember]);
  const peek = useListPeek();
  const drafts = liveDrafts(data);
  if (!drafts.length) return null;
  return (
    <section className="sd" aria-labelledby="sd-title" data-area="drafts">
      <h2 id="sd-title" className="sd-title">
        <IconChip icon={NotebookPen} small />
        {drafts.length === 1 ? 'Unfinished session' : `${drafts.length} unfinished sessions`}
        {openDrafts && <button type="button" className="link-btn" onClick={openDrafts}>Open drafts</button>}
      </h2>
      {peek.panel}
      <div className="sd-main">
        <ul className="sd-list">
          {(all ? drafts : drafts.slice(0, DRAFTS_SHOWN)).map((x) => {
            const names = x.draft.entries.map((e) => sessionPersonLabel(data, e.studentId, true)).filter(Boolean).join(', ');
            const detail = draftDetail(x);
            return (
              <li key={x.id}>
                <button type="button" className="sd-text peek-link" title="View session"
                  onClick={() => peek.open(x.draft.date, e => Object.values(e.actionTargets).some(t => t.kind === 'resume-draft' && t.draftId === x.id))}>
                  {openDrafts && <span className="agenda-time">{x.draft.startMinute == null ? '—' : fmtClock(x.draft.startMinute)}</span>}
                  <span className="sd-who">{names}</span>
                  <span className="sd-detail">{detail}</span>
                </button>
                <button type="button" className="btn btn-small" aria-label={`Resume ${names}, ${detail}`} onClick={() => logSession({ draftId: x.id })}>
                  Resume
                </button>
              </li>
            );
          })}
        </ul>
        {drafts.length > DRAFTS_SHOWN && (
          <button type="button" className="btn btn-quiet btn-small sd-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            {all ? 'Show fewer' : `Show all (${drafts.length})`}
          </button>
        )}
      </div>
    </section>
  );
}
