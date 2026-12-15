import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ArrowDown, ArrowUp, CornerDownLeft, NotebookPen, Search, UserRound, type LucideIcon } from 'lucide-react';
import { fmtDate, todayISO } from '../lib/dates';
import { useNav, type PageId, type Place } from '../lib/nav';
import { PAGE_META, QUICK_JUMP_PAGES } from '../lib/navModel';
import { canHaveSessions, listName, nameMatches, pendingEnrollment, slugName, sortStudents } from '../lib/people';
import { liveDrafts, matchingDraft, type OpenRequest } from '../lib/sessionDraft';
import { useStore } from '../lib/store';
import type { AppData, InitialEval, Student } from '../lib/types';
import { useLogSession } from './LogSession';
import { Modal } from './Page';
import './QuickJump.css';

/**
 * Ctrl+K (Cmd+K on a Mac): type part of a name or page and go there, or start that student's session.
 * What is typed lives only in the open dialog: it is never saved, remembered or counted.
 */

const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);
const MOD = IS_MAC ? 'Cmd' : 'Ctrl';

/** Anything that has to be finished or closed first: modals, the welcome screen, and the tour, which isn't modal. */
const BLOCKING = 'dialog[open], [aria-modal="true"], .welcome-tour';

interface JumpItem {
  key: string;
  icon: LucideIcon;
  label: string;
  note: string;
  /** Where it leads; null when already there. */
  to: Place | { log: OpenRequest } | null;
}

export interface JumpSection {
  id: 'students' | 'log' | 'pages';
  title: string;
  items: JumpItem[];
  /** Matches left out of `items`. */
  more: number;
}

interface JumpPerson {
  id: string;
  label: string;
  note: string;
  evaluation: boolean;
  canLog: boolean;
}

/** Everyone who has a page to open: the caseload, then initial evals not on it yet, then dismissed students. */
export function jumpPeople(data: AppData, iso: string): JumpPerson[] {
  const named = sortStudents(data.students.filter((s) => s.firstName || s.lastName));
  const evals = sortStudents(data.initialEvals.filter((e) => !e.addedStudentId && (e.firstName || e.lastName)));
  const people: (Student | InitialEval)[] = [...named.filter((s) => !s.dismissed), ...evals, ...named.filter((s) => s.dismissed)];
  const labels = new Map<string, number>();
  for (const p of people) labels.set(listName(data, p), (labels.get(listName(data, p)) ?? 0) + 1);
  return people.map((p) => {
    const student = 'dismissed' in p ? p : null;
    const shared = listName(data, p);
    // Same name, grade, teacher and ID: the birthday is what is left to tell them apart.
    const label = labels.get(shared)! > 1 && p.dob ? listName(data, p, `born ${fmtDate(p.dob)}`) : shared;
    const status = !student ? 'Initial eval' : student.dismissed ? 'Dismissed' : pendingEnrollment(student, iso);
    return {
      id: p.id,
      label,
      note: [p.grade, p.teacher, status].filter((x) => x && !label.includes(`(${x})`) && !label.includes(`(${x}, `)).join(' · '),
      evaluation: !student,
      canLog: Boolean(student && !student.dismissed && canHaveSessions(student, iso)),
    };
  });
}

/** Every page in sidebar order, with the sidebar section it belongs to. */
const PAGES = QUICK_JUMP_PAGES;

/** How well a name fits what was typed, best first: whole words, its start, word starts, then anywhere. null = not at all. */
function fit(name: string, query: string): number | null {
  const q = slugName(query);
  // slugName keeps only Latin letters and digits; other scripts are compared as typed.
  if (!q) return name.toLowerCase().includes(query.toLowerCase()) ? 0 : null;
  const n = slugName(name);
  if (`${n} `.startsWith(`${q} `)) return 0;
  if (n.startsWith(q)) return 1;
  if (q.split(' ').every((part) => n.split(' ').some((word) => word.startsWith(part)))) return 2;
  return nameMatches(name, query) ? 3 : null;
}

/** The entries that fit, best first, otherwise in the order given. */
function matching<T>(list: T[], fitOf: (x: T) => number | null): { item: T; rank: number }[] {
  return list
    .flatMap((item) => {
      const rank = fitOf(item);
      return rank === null ? [] : [{ item, rank }];
    })
    .sort((a, b) => a.rank - b.rank);
}

const best = (...ranks: (number | null)[]) => {
  const found = ranks.filter((r) => r !== null);
  return found.length ? Math.min(...found) : null;
};

/** What the dialog lists for `typed`: every page when empty, otherwise matching people, sessions to log and pages. */
export function jumpSections(data: AppData, people: JumpPerson[], at: Place, typed: string): JumpSection[] {
  const query = typed.trim();
  const isHere = (id: PageId) => {
    if (at.page !== id) return false;
    const keys = Object.keys(at.params);
    if (!keys.length) return true;
    if (id === 'calendar') return keys.every((k) => k === 'view') && at.params.view !== 'month';
    if (id === 'sessionLogs') return keys.every((k) => k === 'view') && at.params.view !== 'table';
    return false;
  };
  const pages = matching(
    // Like Ctrl+L, starting another blank session is not offered from inside the logger.
    PAGES.filter((p) => p.id !== 'logSession' || at.page !== 'logSession'),
    (p) => (query ? best(fit(PAGE_META[p.id].label, query), p.within && fit(p.within, query) !== null ? 3 : null) : 0),
  );
  const pageSection: JumpSection = {
    id: 'pages',
    title: 'Pages',
    more: 0,
    items: pages.map(({ item: { id, within, params } }) => ({
      key: `page-${id}`,
      icon: PAGE_META[id].icon,
      label: PAGE_META[id].label,
      note: isHere(id) ? 'You’re here' : id === 'logSession' ? `${MOD}+L` : within,
      to: isHere(id) ? null : id === 'logSession' ? { log: {} } : { page: id, params: params ? { ...params } : {} },
    })),
  };
  if (!query) return [pageSection];

  // "log maya" and "log session for maya" ask for the session, not the student's page.
  const logFor = /^log\s+(?:session\s+)?(?:for\s+)?(\S.*)$/i.exec(query)?.[1];
  const found = matching(people, (p) => best(fit(p.label, query), logFor ? fit(p.label, logFor) : null));
  const loggable = found.filter(({ item }) => item.canLog);
  const students = found.slice(0, logFor ? 4 : 6);
  const log = loggable.slice(0, logFor ? 6 : 4);
  const live = log.length > 0 && liveDrafts(data).length > 0;

  const studentSection: JumpSection = {
    id: 'students',
    title: 'Students',
    more: found.length - students.length,
    items: students.map(({ item: p }): JumpItem => ({
      key: `open-${p.id}`,
      icon: UserRound,
      label: p.label,
      note: p.note,
      to: p.evaluation
        ? // The page opens an eval when its params change, so asking again for the one it was opened with needs new ones.
          { page: 'initialEvals', params: at.params.evalId === p.id && !at.params.again ? { evalId: p.id, again: '1' } : { evalId: p.id } }
        : { page: 'caseload', params: { studentId: p.id } },
    })),
  };
  const logSection: JumpSection = {
    id: 'log',
    title: 'Log a session',
    more: loggable.length - log.length,
    items: log.map(({ item: p }) => {
      const req: OpenRequest = { studentIds: [p.id] };
      return {
        key: `log-${p.id}`,
        icon: NotebookPen,
        label: `Log session for ${p.label}`,
        note: live && matchingDraft(data, req) ? 'Resumes today’s draft' : '',
        to: { log: req },
      };
    }),
  };
  const peopleSections = logFor ? [logSection, studentSection] : [studentSection, logSection];
  const pagesFirst = pages.length > 0 && (!found.length || pages[0].rank < found[0].rank);
  return (pagesFirst ? [pageSection, ...peopleSections] : [...peopleSections, pageSection]).filter((s) => s.items.length);
}

const OpenCtx = createContext<(() => void) | null>(null);

/** Owns the shortcut and the dialog. Mount inside NavCtx, DataProvider and LogSessionProvider, around the sidebar and page. */
export function QuickJumpProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => {
    if (!document.querySelector(BLOCKING)) setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Only this computer's own modifier: Ctrl+K in a Mac text field deletes to the end of the line.
      const mod = IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || e.altKey || e.shiftKey || e.isComposing || e.defaultPrevented || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      if (!e.repeat) show();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [show]);

  return (
    <OpenCtx.Provider value={show}>
      {children}
      {open && <QuickJumpDialog onClose={close} />}
    </OpenCtx.Provider>
  );
}

/** The sidebar's way in, which also teaches the shortcut. */
export function QuickJumpButton() {
  const show = useContext(OpenCtx);
  if (!show) throw new Error('QuickJumpButton outside QuickJumpProvider');
  const label = `Quick jump (${MOD}+K)`;
  return (
    <button
      type="button"
      className="qj-open"
      aria-label={label}
      title={label}
      aria-haspopup="dialog"
      aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}
      onClick={show}
    >
      <Search size={17} strokeWidth={2.2} aria-hidden />
      <span className="sb-label">Quick jump</span>
      <kbd className="qj-key sb-label" aria-hidden>{MOD}+K</kbd>
    </button>
  );
}

export function QuickJumpDialog({ onClose }: { onClose: () => void }) {
  const nav = useNav();
  const logSession = useLogSession();
  const { data } = useStore();
  const uid = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [{ query, index }, setState] = useState({ query: '', index: 0 });

  const people = useMemo(() => jumpPeople(data, todayISO()), [data]);
  const sections = useMemo(
    () => jumpSections(data, people, {
      page: nav.page, params: nav.activeView ? { ...nav.params, view: nav.activeView } : nav.params,
    }, query),
    [data, people, nav.page, nav.params, nav.activeView, query],
  );
  const items = sections.flatMap((s) => s.items);
  const active = Math.min(index, items.length - 1);
  const optionId = (i: number) => `${uid}-option-${i}`;

  useLayoutEffect(() => {
    if (active <= 0) listRef.current?.scrollTo(0, 0);
    else document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
  }, [active, query]);

  const choose = (item: JumpItem) => {
    // Close first: focus goes back to where it was, so the page being left remembers that spot rather than this dialog.
    flushSync(onClose);
    if (!item.to) return;
    if ('log' in item.to) logSession(item.to.log);
    else nav.go(item.to.page, item.to.params, 'link');
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      if (items.length) setState((s) => ({ ...s, index: (active + step + items.length) % items.length }));
    } else if (e.key === 'Enter') {
      // Handled here in full: by the time it reached the page, the dialog that holds page shortcuts back would be gone.
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat && items[active]) choose(items[active]);
    }
  };

  let position = 0;
  return (
    <Modal className="qj-overlay" label="Quick jump" onDismiss={onClose}>
      <div className="qj">
        <div className="qj-field">
          <Search size={18} strokeWidth={2.2} aria-hidden />
          <input
            data-initial-focus
            type="search"
            role="combobox"
            aria-label="Find a student or page"
            aria-autocomplete="list"
            aria-expanded={items.length > 0}
            aria-controls={`${uid}-list`}
            aria-activedescendant={items.length ? optionId(active) : undefined}
            placeholder="Find a student or page"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setState({ query: e.target.value, index: 0 })}
            onKeyDown={onKeyDown}
          />
        </div>
        <div ref={listRef} id={`${uid}-list`} className="qj-list" role="listbox" aria-label="Results" tabIndex={-1} onMouseDown={(e) => e.preventDefault()}>
          {sections.map((section) => (
            <div key={section.id} role="group" aria-labelledby={`${uid}-${section.id}`} className="qj-section">
              <div id={`${uid}-${section.id}`} className="qj-title">
                {section.title}
              </div>
              {section.items.map((item) => {
                const i = position++;
                return (
                  <div
                    key={item.key}
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === active}
                    className="qj-item"
                    // Moving, not entering: rows scrolled under a resting pointer must not take the selection.
                    onMouseMove={() => i !== active && setState((s) => ({ ...s, index: i }))}
                    onClick={() => choose(item)}
                  >
                    <item.icon size={18} strokeWidth={2.2} aria-hidden />
                    <span className="qj-label">{item.label}</span>
                    {item.note && <span className="qj-note">{item.note}</span>}
                    <CornerDownLeft className="qj-enter" size={15} strokeWidth={2.4} aria-hidden />
                  </div>
                );
              })}
              {section.more > 0 && <div className="qj-more">{section.more} more. Keep typing to narrow it down.</div>}
            </div>
          ))}
        </div>
        <div className={items.length ? 'qj-count' : 'qj-none'} role="status">
          {items.length ? (
            query.trim() && `${items.length} ${items.length === 1 ? 'result' : 'results'}`
          ) : (
            <>
              <strong>No student or page matches “{query.trim()}”.</strong> Check the spelling, or try just part of the name.
            </>
          )}
        </div>
        <div className="qj-foot">
          <span><kbd className="qj-key"><ArrowUp size={12} strokeWidth={2.6} aria-label="Up" /></kbd><kbd className="qj-key"><ArrowDown size={12} strokeWidth={2.6} aria-label="Down" /></kbd> Choose</span>
          <span><kbd className="qj-key">Enter</kbd> Open</span>
          <span><kbd className="qj-key">Esc</kbd> Close</span>
        </div>
      </div>
    </Modal>
  );
}
