import { useEffect, useState, type ReactNode } from 'react';
import { useNav, type PageId } from '../lib/nav';
import { GROUPS, PAGE_META, PINNED, SETTINGS_ENTRY, groupOf, tabsFor, type NavEntry } from '../lib/navModel';
import { useAppLock } from './AppLock';
import { useReports } from './Feedback';

const OPEN_KEY = 'slp-nav-open';

function EntryButton({ entry }: { entry: NavEntry }) {
  const nav = useNav();
  const active = entry.pages.includes(nav.page);
  return (
    <button
      type="button"
      className={`nav-item${active ? ' active' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={() => nav.go(entry.pages[0], {}, 'sidebar')}
    >
      <span className="nav-icon">{entry.icon}</span>
      {entry.label}
    </button>
  );
}

/** Pinned pages, then collapsible groups (remembered; the current page's group opens itself), then the footer. */
export function Sidebar({ brand }: { brand: ReactNode }) {
  const nav = useNav();
  const [open, setOpen] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]');
    } catch {
      return [];
    }
  });
  /** Update from the latest state, so quick successive toggles don't overwrite each other. */
  const update = (fn: (prev: string[]) => string[]) =>
    setOpen((prev) => {
      const next = fn(prev);
      localStorage.setItem(OPEN_KEY, JSON.stringify(next));
      return next;
    });

  // Navigating into a collapsed group (e.g. from a dashboard link) opens it.
  const current = groupOf(nav.page)?.id;
  useEffect(() => {
    if (current) update((prev) => (prev.includes(current) ? prev : [...prev, current]));
    // Only when the page changes; the user may collapse the group afterwards.
  }, [nav.page]);

  return (
    <nav className="sidebar" data-area="sidebar">
      {brand}
      <div className="nav-section">
        {PINNED.map((e) => (
          <EntryButton key={e.label} entry={e} />
        ))}
      </div>
      {GROUPS.map((g) => {
        const isOpen = open.includes(g.id);
        return (
          <div key={g.id} className="nav-section">
            <button
              type="button"
              className="nav-group"
              aria-expanded={isOpen}
              onClick={() => update((prev) => (prev.includes(g.id) ? prev.filter((x) => x !== g.id) : [...prev, g.id]))}
            >
              <span className={`nav-chevron${isOpen ? ' open' : ''}`}>▸</span>
              {g.title}
              {!isOpen && current === g.id && <span className="nav-dot" title="You're on a page in here" />}
              {!isOpen && <span className="nav-count">{g.entries.length}</span>}
            </button>
            {isOpen && (
              <div className="nav-group-items">
                {g.entries.map((e) => (
                  <EntryButton key={e.label} entry={e} />
                ))}
              </div>
            )}
          </div>
        );
      })}
      <SidebarFooter />
    </nav>
  );
}

/** Settings, bug report, feedback, and the lock button when the app lock is on. */
function SidebarFooter() {
  const nav = useNav();
  const { enabled, lockNow } = useAppLock();
  const reports = useReports();
  const inSettings = SETTINGS_ENTRY.pages.includes(nav.page);
  return (
    <div className="nav-footer" data-area="sidebar_footer">
      <button
        type="button"
        className={`footer-btn${inSettings ? ' active' : ''}`}
        title="Settings & customize"
        onClick={() => nav.go(SETTINGS_ENTRY.pages[0], {}, 'sidebar')}
      >
        ⚙️ <span>Settings</span>
      </button>
      <button type="button" className="footer-btn" title="Report a bug" onClick={() => reports.open('bug')}>
        🐞 <span>Bug</span>
      </button>
      <button type="button" className="footer-btn" title="Send feedback" onClick={() => reports.open('feedback')}>
        💬 <span>Feedback</span>
      </button>
      {enabled && (
        <button type="button" className="footer-btn" title="Lock now" onClick={() => void lockNow()}>
          🔒 <span>Lock</span>
        </button>
      )}
    </div>
  );
}

/** Tabs across the top of pages that share one sidebar entry (e.g. Sessions · Session Tracker · Billing Log). */
export function PageTabs() {
  const nav = useNav();
  const entry = tabsFor(nav.page);
  if (!entry) return null;
  return (
    <div className="page-tabs" data-area="tabs" role="tablist" aria-label={entry.label}>
      {entry.pages.map((id: PageId) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={id === nav.page}
          className={id === nav.page ? 'on' : ''}
          onClick={() => id !== nav.page && nav.go(id, {}, 'tab')}
        >
          <span>{PAGE_META[id].icon}</span>
          {PAGE_META[id].label}
        </button>
      ))}
    </div>
  );
}
