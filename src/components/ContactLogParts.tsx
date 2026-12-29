import type { ReactNode } from 'react';
import { Search, Trash2 } from 'lucide-react';
import { fmtDate } from '../lib/dates';

/**
 * Presentation shared by the Caregiver and Staff contact logs. Each page keeps its own
 * filtering, linking, adding and deleting; these pieces only draw the common markup.
 */

export type ContactLogView = 'table' | 'feed';

/** Rows / Expanded switch in the page actions. */
export function ContactViewToggle({ view, onChange, label }: { view: ContactLogView; onChange: (v: ContactLogView) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      <button type="button" className={view === 'table' ? 'on' : ''} aria-pressed={view === 'table'} onClick={() => onChange('table')}>
        Rows
      </button>
      <button type="button" className={view === 'feed' ? 'on' : ''} aria-pressed={view === 'feed'} onClick={() => onChange('feed')}>
        Expanded
      </button>
    </div>
  );
}

/** Expanded view: search box plus the page's filters, then its cards or an empty note. */
export function ContactFeed({ query, onQueryChange, filters, empty, emptyText, children }: {
  query: string;
  onQueryChange: (q: string) => void;
  filters: ReactNode;
  empty: boolean;
  emptyText: string;
  children: ReactNode;
}) {
  return (
    <div className="clog-feed-wrap">
      <div className="clog-toolbar">
        <label className="goal-search">
          <Search size={15} strokeWidth={2.4} aria-hidden />
          <input
            type="search"
            className="search"
            placeholder="Search contacts and notes…"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
          />
        </label>
        {filters}
      </div>
      {empty ? <p className="muted">{emptyText}</p> : <ul className="clog-feed">{children}</ul>}
    </div>
  );
}

export function ContactFeedItem({ date, name, onOpen, aside, contactTypes, contactType, notes, onDelete }: {
  date: string;
  name: string;
  onOpen?: () => void;
  aside?: string;
  contactTypes?: string[];
  contactType?: string;
  notes: string;
  onDelete: () => void;
}) {
  const types = contactTypes?.length ? contactTypes : contactType ? [contactType] : [];
  return (
    <li className="card clog-item">
      <div className="clog-item-head">
        <span className="clog-date">{fmtDate(date) || 'No date'}</span>
        {onOpen ? (
          <button type="button" className="link-btn clog-who" onClick={onOpen}>
            {name}
          </button>
        ) : (
          <strong className="clog-who">{name}</strong>
        )}
        {aside && <span className="muted">({aside})</span>}
        {types.map((t) => (
          <span key={t} className="snap-contact-type">{t}</span>
        ))}
        <span className="spacer" />
        <button type="button" className="icon-btn del" title="Delete contact" aria-label={`Delete contact for ${name}`} onClick={onDelete}>
          <Trash2 size={15} strokeWidth={2.2} aria-hidden />
        </button>
      </div>
      {notes ? <p className="clog-note">{notes}</p> : <p className="muted clog-note">No notes recorded.</p>}
    </li>
  );
}
