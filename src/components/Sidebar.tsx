import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Bug, ChevronRight, Lock, MessageCircleHeart, NotebookPen, Settings } from 'lucide-react';
import { useNav, type PageId } from '../lib/nav';
import { GROUPS, PAGE_META, PINNED, SETTINGS_ENTRY, groupOf, tabsFor, type NavEntry } from '../lib/navModel';
import { useAppLock } from './AppLock';
import { useReports } from './Feedback';
import { useSessionDrafts } from './LogSession';
import { QuickJumpButton } from './QuickJump';

const OPEN_KEY = 'slp-nav-open';

function EntryButton({ entry }: { entry: NavEntry }) {
  const nav = useNav();
  const ref = useRef<HTMLButtonElement>(null);
  const active = entry.pages.includes(nav.page) || Boolean(entry.within?.includes(nav.page));
  // On a short window the list scrolls, so a page opened from a link elsewhere may sit out of view.
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  return (
    <button
      ref={ref}
      type="button"
      className={`nav-item${active ? ' active' : ''}`}
      // With several pages, the tab marks the exact one.
      aria-current={active ? (entry.pages.length > 1 ? 'true' : 'page') : undefined}
      onClick={() => nav.go(entry.pages[0], {}, 'sidebar')}
    >
      <entry.icon className="nav-icon" size={18} strokeWidth={2.2} aria-hidden />
      {entry.label}
    </button>
  );
}

/** Pinned pages, then collapsible groups (remembered; the current page's group opens itself), then the footer. */
export function Sidebar({ brand }: { brand: ReactNode }) {
  const nav = useNav();
  const drafts = useSessionDrafts();
  const [open, setOpen] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]');
      return Array.isArray(saved) ? saved : [];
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
    <nav className="sidebar" data-area="sidebar" aria-label="Main">
      <div className="nav-scroll">
        {brand}
        <QuickJumpButton />
        <div className="nav-section">
          {PINNED.map((e) => (
            <EntryButton key={e.label} entry={e} />
          ))}
          {drafts.labels.length > 0 && nav.page !== 'logSession' && (
            <button
              type="button"
              className="nav-item nav-draft"
              onClick={drafts.resume}
            >
              <NotebookPen className="nav-icon" size={18} strokeWidth={2.2} aria-hidden />
              <span className="nav-draft-text">
                <span>{drafts.labels.length === 1 ? 'Resume draft' : 'Unfinished sessions'}</span>
                <span className="nav-draft-sub" title={drafts.labels.join('\n')}>
                  {drafts.labels.length === 1 ? drafts.labels[0] : `${drafts.labels.length} drafts`}
                </span>
              </span>
            </button>
          )}
        </div>
        {GROUPS.map((g) => {
          const isOpen = Boolean(nav.params.tour) || open.includes(g.id);
          const holdsCurrent = !isOpen && current === g.id;
          return (
            <div key={g.id} className={`nav-section${isOpen ? ' open' : ''}`}>
              <button
                type="button"
                id={`nav-group-${g.id}`}
                className={`nav-group${holdsCurrent ? ' holds-current' : ''}`}
                aria-expanded={isOpen}
                aria-current={holdsCurrent ? 'true' : undefined}
                title={holdsCurrent ? "You're on a page in here" : undefined}
                onClick={() => update((prev) => (prev.includes(g.id) ? prev.filter((x) => x !== g.id) : [...prev, g.id]))}
              >
                <ChevronRight className={`nav-chevron${isOpen ? ' open' : ''}`} size={14} strokeWidth={2.6} aria-hidden />
                {g.title}
                {holdsCurrent && <span className="nav-dot" aria-hidden />}
              </button>
              {isOpen && (
                <div className="nav-group-items" role="group" aria-labelledby={`nav-group-${g.id}`}>
                  {g.entries.map((e) => (
                    <EntryButton key={e.label} entry={e} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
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
        aria-current={inSettings ? 'page' : undefined}
        onClick={() => nav.go(SETTINGS_ENTRY.pages[0], {}, 'sidebar')}
      >
        <Settings size={16} strokeWidth={2.2} aria-hidden /> Settings
      </button>
      <button type="button" className="footer-btn" onClick={() => reports.open('bug')}>
        <Bug size={16} strokeWidth={2.2} aria-hidden /> Report a bug
      </button>
      <button type="button" className="footer-btn" onClick={() => reports.open('feedback')}>
        <MessageCircleHeart size={16} strokeWidth={2.2} aria-hidden /> Feedback
      </button>
      {enabled && (
        <button type="button" className="footer-btn" onClick={() => void lockNow()}>
          <Lock size={16} strokeWidth={2.2} aria-hidden /> Lock now
        </button>
      )}
    </div>
  );
}

/**
 * Tabs across the top of pages that share one sidebar entry (e.g. Sessions · Session Tracker · Billing Log).
 * Each one opens a page, so they are navigation to assistive tech, not an ARIA tablist (which promises arrow keys).
 */
export function PageTabs() {
  const nav = useNav();
  const entry = tabsFor(nav.page);
  if (!entry) return null;
  return (
    <nav className="page-tabs" data-area="tabs" aria-label={`${entry.label} pages`}>
      {entry.pages.map((id: PageId) => (
        <button
          key={id}
          type="button"
          aria-current={id === nav.page ? 'page' : undefined}
          className={id === nav.page ? 'on' : ''}
          onClick={() => id !== nav.page && nav.go(id, {}, 'tab')}
        >
          {PAGE_META[id].label}
        </button>
      ))}
    </nav>
  );
}
