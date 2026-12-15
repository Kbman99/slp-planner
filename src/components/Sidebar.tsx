import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Bug, ChevronRight, Lock, MessageCircleHeart, NotebookPen, Pin, Settings, X } from 'lucide-react';
import { useNav, type PageId } from '../lib/nav';
import {
  NAV_SECTIONS,
  PAGE_META,
  SETTINGS_SECTION,
  defaultTabParams,
  isChildActive,
  isSectionActive,
  sectionOf,
  tabsFor,
  type NavChild,
  type NavSection,
} from '../lib/navModel';
import { useAppLock } from './AppLock';
import { useReports } from './Feedback';
import { useSessionDrafts } from './LogSession';
import { Mascot } from './Mascot';
import { QuickJumpButton } from './QuickJump';
import './Sidebar.css';

export const PINNED_STORAGE_KEY = 'slp-sidebar-pinned';
/** Minimum viewport width (px) required to reserve 252px for a pinned sidebar without cramping 1000x640 or high zoom. */
export const PIN_MIN_VIEWPORT_WIDTH = 1100;
export const HOVER_OPEN_DELAY_MS = 110;
export const HOVER_CLOSE_DELAY_MS = 160;

const BLOCKING_OVERLAY = 'dialog[open], [aria-modal="true"], .welcome-tour';

/** Read saved sidebar pin preference; defaults to false (compact 68px icon rail). */
export function readPinnedPreference(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const store = storage === undefined ? (typeof localStorage !== 'undefined' ? localStorage : null) : storage;
    return store?.getItem(PINNED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Persist sidebar pin preference locally. */
export function writePinnedPreference(pinned: boolean, storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const store = storage === undefined ? (typeof localStorage !== 'undefined' ? localStorage : null) : storage;
    store?.setItem(PINNED_STORAGE_KEY, pinned ? '1' : '0');
  } catch {
    // Ignore storage errors (private mode / restricted environments).
  }
}

/** Whether the current viewport width has room to reserve a pinned sidebar without crowding page content. */
export const canDockPinned = (viewportWidth: number): boolean => viewportWidth >= PIN_MIN_VIEWPORT_WIDTH;

export interface SidebarPresentationInput {
  pinned: boolean;
  viewportWidth: number;
  hoverOpen: boolean;
  focusOpen: boolean;
  manualOpen: boolean;
}

export interface SidebarPresentation {
  /** True only when pinned AND viewport is wide enough to reserve space. */
  effectivePinned: boolean;
  /** True whenever labels and accordion subpages are revealed (pinned or temporary overlay). */
  expanded: boolean;
  mode: 'collapsed' | 'overlay' | 'pinned';
}

/** Pure presentation state derived from pin preference, viewport width, and temporary expansion triggers. */
export function resolveSidebarState({
  pinned,
  viewportWidth,
  hoverOpen,
  focusOpen,
  manualOpen,
}: SidebarPresentationInput): SidebarPresentation {
  const effectivePinned = pinned && canDockPinned(viewportWidth);
  const expanded = effectivePinned || hoverOpen || focusOpen || manualOpen;
  const mode = effectivePinned ? 'pinned' : expanded ? 'overlay' : 'collapsed';
  return { effectivePinned, expanded, mode };
}

export interface HoverSuppressionInput {
  pointerType: string;
  buttons: number;
  pointerDownOutside: boolean;
  nativeDrag: boolean;
  hasDragPreview: boolean;
  hasBlockingOverlay: boolean;
}

/** Suppress hover-expansion for touch/pen, active pointer/native drags, or open modals/tour. */
export function shouldSuppressHoverExpand(input: HoverSuppressionInput): boolean {
  return (
    input.pointerType !== 'mouse' ||
    input.buttons !== 0 ||
    input.pointerDownOutside ||
    input.nativeDrag ||
    input.hasDragPreview ||
    input.hasBlockingOverlay
  );
}

/** Format today's weekday and month/day for the quiet Pip footer (no student-specific text). */
export function formatSidebarDate(now: Date): { weekday: string; monthDay: string; full: string } {
  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(now);
  const monthDay = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric' }).format(now);
  return { weekday, monthDay, full: `${weekday}, ${monthDay}` };
}

function hasBlockingOverlayInDom(): boolean {
  return typeof document !== 'undefined' && Boolean(document.querySelector(BLOCKING_OVERLAY));
}

function hasDragPreviewInDom(): boolean {
  return typeof document !== 'undefined' && Boolean(document.querySelector('.ssm-drag-preview'));
}

function matchesFocusVisible(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  try {
    return el.matches(':focus-visible');
  } catch {
    return false;
  }
}

function useTodayDateLabel() {
  const [label, setLabel] = useState(() => formatSidebarDate(new Date()));
  useEffect(() => {
    const sync = () => {
      const next = formatSidebarDate(new Date());
      setLabel((prev) => (prev.full === next.full ? prev : next));
    };
    const timer = window.setInterval(() => {
      if (!document.hidden) sync();
    }, 60_000);
    const onVisible = () => {
      if (!document.hidden) sync();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return label;
}

function SectionRow({
  section,
  expandedSidebar,
  accordionOpen,
  onOpenSection,
  onToggleAccordion,
  onNavigateChild,
}: {
  section: NavSection;
  expandedSidebar: boolean;
  accordionOpen: boolean;
  onOpenSection: () => void;
  onToggleAccordion: () => void;
  onNavigateChild: (child: NavChild) => void;
}) {
  const nav = useNav();
  const rowRef = useRef<HTMLDivElement>(null);
  const activeChildRef = useRef<HTMLButtonElement>(null);
  const active = isSectionActive(section, nav.page);
  const hasChildren = section.children.length > 0;
  const subId = `sb-sub-${section.id}`;
  const showChildren = expandedSidebar && hasChildren && accordionOpen;

  // Keep the active section or child scrolled into view when navigating from elsewhere (e.g. Dashboard links).
  useEffect(() => {
    if (showChildren && active && activeChildRef.current) {
      activeChildRef.current.scrollIntoView({ block: 'nearest' });
    } else if (active && rowRef.current) {
      rowRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [active, showChildren, nav.page, nav.params, nav.activeView]);

  return (
    <div ref={rowRef} className="sb-section">
      <div className={`sb-row${active ? ' is-active' : ''}`}>
        <button
          type="button"
          className={`nav-item sb-btn${active ? ' active' : ''}`}
          aria-label={section.label}
          title={section.label}
          aria-current={active ? (hasChildren ? 'true' : 'page') : undefined}
          onClick={onOpenSection}
        >
          <section.icon className="nav-icon" size={19} strokeWidth={2.1} aria-hidden />
          <span className="sb-label">{section.label}</span>
        </button>
        {active && hasChildren && expandedSidebar && !accordionOpen && (
          <span className="sb-active-dot" aria-hidden />
        )}
        {hasChildren && expandedSidebar && (
          <button
            type="button"
            className="sb-disclosure"
            aria-expanded={accordionOpen}
            aria-controls={subId}
            aria-label={`${accordionOpen ? 'Collapse' : 'Expand'} ${section.label} pages`}
            title={`${accordionOpen ? 'Collapse' : 'Expand'} ${section.label} pages`}
            onClick={onToggleAccordion}
          >
            <ChevronRight className="sb-chev" size={15} strokeWidth={2.4} aria-hidden />
          </button>
        )}
      </div>
      {showChildren && (
        <div id={subId} className="sb-subtree" role="group" aria-label={`${section.label} pages`}>
          {section.children.map((child) => {
            const childCurrent = isChildActive(child, nav.page, nav.activeView
              ? { ...nav.params, view: nav.activeView } : nav.params);
            return (
              <button
                key={child.id}
                ref={childCurrent ? activeChildRef : undefined}
                type="button"
                className={`sb-sub-btn${childCurrent ? ' current' : ''}`}
                aria-current={childCurrent ? 'page' : undefined}
                onClick={() => onNavigateChild(child)}
              >
                {child.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Resume unfinished session drafts; hides student names while the rail is collapsed. */
function DraftButton({
  labels,
  expanded,
  onResume,
}: {
  labels: string[];
  expanded: boolean;
  onResume: () => void;
}) {
  const single = labels.length === 1;
  const heading = single ? 'Resume draft' : 'Unfinished sessions';
  const collapsedName = single ? 'Resume draft' : `Unfinished sessions (${labels.length} drafts)`;
  return (
    <button
      type="button"
      className="nav-item nav-draft sb-draft-btn"
      aria-label={collapsedName}
      title={collapsedName}
      onClick={onResume}
    >
      <NotebookPen className="nav-icon" size={18} strokeWidth={2.2} aria-hidden />
      {!expanded && (
        <span className="sb-draft-badge" aria-hidden>
          {labels.length}
        </span>
      )}
      {expanded && (
        <span className="nav-draft-text">
          <span>{heading}</span>
          <span className="nav-draft-sub" title={labels.join('\n')}>
            {single ? labels[0] : `${labels.length} drafts`}
          </span>
        </span>
      )}
    </button>
  );
}

/**
 * Tempo sidebar: compact 68px icon rail by default, overlay expand to ~252px on hover/focus/tap,
 * pinnable with persistent local preference, and accordion subpages that keep the current page intact.
 */
export function Sidebar({ brand }: { brand: ReactNode }) {
  const nav = useNav();
  const drafts = useSessionDrafts();
  const navRef = useRef<HTMLElement>(null);

  const [pinned, setPinned] = useState<boolean>(() => readPinnedPreference());
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280,
  );
  const [hoverOpen, setHoverOpen] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);

  const activeSection = sectionOf(nav.page);
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(() =>
    activeSection && activeSection.children.length > 0 ? activeSection.id : null,
  );

  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const pointerDownOutsideRef = useRef(false);
  const nativeDragRef = useRef(false);
  const lastInputWasKeyboardRef = useRef(false);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const clearHoverTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const { effectivePinned, expanded: isExpanded, mode } = resolveSidebarState({
    pinned,
    viewportWidth,
    hoverOpen,
    focusOpen,
    manualOpen,
  });
  const narrowViewport = !canDockPinned(viewportWidth);

  const closeTemporary = useCallback(
    (restoreFocus: boolean) => {
      clearHoverTimers();
      setHoverOpen(false);
      setFocusOpen(false);
      setManualOpen(false);
      if (restoreFocus && typeof document !== 'undefined') {
        const activeEl = document.activeElement;
        if (activeEl instanceof HTMLElement && navRef.current?.contains(activeEl)) {
          const prev = returnFocusRef.current;
          if (prev && prev.isConnected && !navRef.current.contains(prev)) {
            prev.focus({ preventScroll: true });
          } else {
            activeEl.blur();
          }
        }
      }
    },
    [clearHoverTimers],
  );

  // Revealing the rail must leave the pointer over the same destination.
  // Only a deliberate section action or a docked panel should insert subrows.
  useEffect(() => {
    if (!isExpanded) setExpandedSectionId(null);
    else if (effectivePinned) {
      setExpandedSectionId(activeSection?.children.length ? activeSection.id : null);
    }
  }, [isExpanded, effectivePinned, activeSection]);

  // Track viewport width so pinning gracefully falls back to temporary overlay at 1000x640 or high zoom.
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Global keyboard, pointer, drag, and Escape coordination.
  useEffect(() => {
    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key === 'Tab' || e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
        lastInputWasKeyboardRef.current = true;
      }
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
      if (effectivePinned || !isExpanded) return;
      if (hasBlockingOverlayInDom()) return;
      e.preventDefault();
      e.stopPropagation();
      closeTemporary(true);
    };

    const onPointerDownCapture = (e: PointerEvent) => {
      lastInputWasKeyboardRef.current = false;
      const target = e.target instanceof Node ? e.target : null;
      const inside = Boolean(target && navRef.current?.contains(target));
      if (!inside) {
        pointerDownOutsideRef.current = true;
        if (manualOpen && !hasBlockingOverlayInDom()) {
          clearHoverTimers();
          setManualOpen(false);
          setHoverOpen(false);
        }
      }
    };

    const onPointerEnd = () => {
      pointerDownOutsideRef.current = false;
    };

    const onDragStart = () => {
      nativeDragRef.current = true;
      clearHoverTimers();
      setHoverOpen(false);
    };

    const onDragEnd = () => {
      nativeDragRef.current = false;
    };

    const onWindowBlur = () => {
      pointerDownOutsideRef.current = false;
      nativeDragRef.current = false;
    };

    const onDocFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (target instanceof HTMLElement && !navRef.current?.contains(target)) {
        returnFocusRef.current = target;
      }
    };

    document.addEventListener('keydown', onKeyDownCapture, true);
    document.addEventListener('pointerdown', onPointerDownCapture, true);
    document.addEventListener('focusin', onDocFocusIn, true);
    window.addEventListener('pointerup', onPointerEnd, true);
    window.addEventListener('pointercancel', onPointerEnd, true);
    window.addEventListener('dragstart', onDragStart, true);
    window.addEventListener('dragend', onDragEnd, true);
    window.addEventListener('drop', onDragEnd, true);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      document.removeEventListener('keydown', onKeyDownCapture, true);
      document.removeEventListener('pointerdown', onPointerDownCapture, true);
      document.removeEventListener('focusin', onDocFocusIn, true);
      window.removeEventListener('pointerup', onPointerEnd, true);
      window.removeEventListener('pointercancel', onPointerEnd, true);
      window.removeEventListener('dragstart', onDragStart, true);
      window.removeEventListener('dragend', onDragEnd, true);
      window.removeEventListener('drop', onDragEnd, true);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [clearHoverTimers, closeTemporary, effectivePinned, isExpanded, manualOpen]);

  useEffect(() => clearHoverTimers, [clearHoverTimers]);

  const scheduleHoverOpen = (e: ReactPointerEvent<HTMLElement>) => {
    if (effectivePinned) return;
    if (
      shouldSuppressHoverExpand({
        pointerType: e.pointerType,
        buttons: e.buttons,
        pointerDownOutside: pointerDownOutsideRef.current,
        nativeDrag: nativeDragRef.current,
        hasDragPreview: hasDragPreviewInDom(),
        hasBlockingOverlay: hasBlockingOverlayInDom(),
      })
    ) {
      return;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (!hoverOpen && openTimerRef.current === null) {
      openTimerRef.current = window.setTimeout(() => {
        openTimerRef.current = null;
        if (
          !pointerDownOutsideRef.current &&
          !nativeDragRef.current &&
          !hasDragPreviewInDom() &&
          !hasBlockingOverlayInDom()
        ) {
          setHoverOpen(true);
        }
      }, HOVER_OPEN_DELAY_MS);
    }
  };

  const onPointerLeave = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'mouse') return;
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (effectivePinned) return;
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setHoverOpen(false);
    }, HOVER_CLOSE_DELAY_MS);
  };

  const onFocusIn = (e: ReactFocusEvent<HTMLElement>) => {
    if (effectivePinned) return;
    if (lastInputWasKeyboardRef.current || matchesFocusVisible(e.target)) {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setFocusOpen(true);
    }
  };

  const onFocusOut = (e: ReactFocusEvent<HTMLElement>) => {
    const next = e.relatedTarget;
    if (next instanceof Node && navRef.current?.contains(next)) return;
    setFocusOpen(false);
  };

  const togglePin = () => {
    clearHoverTimers();
    const next = !pinned;
    setPinned(next);
    writePinnedPreference(next);
    if (!next) {
      setHoverOpen(false);
      setFocusOpen(false);
      setManualOpen(false);
    }
  };

  const openManual = () => {
    clearHoverTimers();
    setManualOpen(true);
  };

  const closeAfterAction = () => {
    if (manualOpen) {
      clearHoverTimers();
      setManualOpen(false);
      setHoverOpen(false);
    }
  };

  const openSection = (section: NavSection) => {
    nav.go(section.target.page, section.target.params ? { ...section.target.params } : {}, 'sidebar');
    setExpandedSectionId(isExpanded && section.children.length > 0 ? section.id : null);
    closeAfterAction();
  };

  const openChild = (sectionId: string, child: NavChild) => {
    nav.go(child.target.page, child.target.params ? { ...child.target.params } : {}, 'sidebar');
    setExpandedSectionId(sectionId);
    closeAfterAction();
  };

  const toggleAccordion = (sectionId: string) => {
    setExpandedSectionId((prev) => (prev === sectionId ? null : sectionId));
  };

  const dateLabel = useTodayDateLabel();

  return (
    <nav
      ref={navRef}
      className={`sidebar sb-dock${isExpanded ? ' is-expanded' : ''}${effectivePinned ? ' is-pinned' : ''}`}
      data-area="sidebar"
      data-expanded={isExpanded ? 'true' : 'false'}
      data-pinned={effectivePinned ? 'true' : 'false'}
      data-mode={mode}
      aria-label="Main"
      onPointerEnter={scheduleHoverOpen}
      onPointerLeave={onPointerLeave}
      onFocus={onFocusIn}
      onBlur={onFocusOut}
    >
      <div className="sb-panel">
        <header className="sb-head">
          <div className="sb-brand-slot">
            {brand}
            {!isExpanded && (
              <button
                type="button"
                className="sb-brand-toggle"
                aria-label="Expand sidebar"
                aria-expanded={false}
                title="Expand sidebar"
                onClick={openManual}
              />
            )}
          </div>
          {isExpanded &&
            (narrowViewport ? (
              <button
                type="button"
                className="sb-pin-btn"
                aria-label="Close sidebar"
                title="Close sidebar (Esc)"
                onClick={() => closeTemporary(true)}
              >
                <X size={16} strokeWidth={2.2} aria-hidden />
              </button>
            ) : (
              <button
                type="button"
                className={`sb-pin-btn${pinned ? ' is-pinned' : ''}`}
                aria-pressed={pinned}
                aria-label={pinned ? 'Unpin sidebar' : 'Pin sidebar'}
                title={pinned ? 'Unpin sidebar' : 'Pin sidebar'}
                onClick={togglePin}
              >
                <Pin size={16} strokeWidth={2.2} aria-hidden />
              </button>
            ))}
        </header>

        <div className="nav-scroll">
          <div className="sb-sections">
            {NAV_SECTIONS.map((section) => (
              <SectionRow
                key={section.id}
                section={section}
                expandedSidebar={isExpanded}
                accordionOpen={expandedSectionId === section.id}
                onOpenSection={() => openSection(section)}
                onToggleAccordion={() => toggleAccordion(section.id)}
                onNavigateChild={(child) => openChild(section.id, child)}
              />
            ))}
          </div>
        </div>

        <div className="sb-utilities">
          {drafts.labels.length > 0 && nav.page !== 'logSession' && (
            <DraftButton
              labels={drafts.labels}
              expanded={isExpanded}
              onResume={() => {
                closeAfterAction();
                drafts.resume();
              }}
            />
          )}
          <QuickJumpButton />
        </div>

        <SidebarFooter
          expandedSidebar={isExpanded}
          settingsOpen={expandedSectionId === SETTINGS_SECTION.id}
          onOpenSettings={() => openSection(SETTINGS_SECTION)}
          onToggleSettingsAccordion={() => toggleAccordion(SETTINGS_SECTION.id)}
          onNavigateChild={(child) => openChild(SETTINGS_SECTION.id, child)}
          onAction={closeAfterAction}
        />

        <div className="sb-pip-foot" title={dateLabel.full}>
          <span className="sb-pip-wrap" aria-hidden>
            <Mascot pose="calm" size={34} className="sb-pip-svg" />
          </span>
          <span className="sb-label sb-date-note">
            <strong>{dateLabel.weekday}</strong>
            <span>{dateLabel.monthDay}</span>
          </span>
        </div>
      </div>
    </nav>
  );
}

/** Settings (+ Customize disclosure), bug report, feedback, and the lock button when the app lock is on. */
function SidebarFooter({
  expandedSidebar,
  settingsOpen,
  onOpenSettings,
  onToggleSettingsAccordion,
  onNavigateChild,
  onAction,
}: {
  expandedSidebar: boolean;
  settingsOpen: boolean;
  onOpenSettings: () => void;
  onToggleSettingsAccordion: () => void;
  onNavigateChild: (child: NavChild) => void;
  onAction: () => void;
}) {
  const nav = useNav();
  const { enabled, lockNow } = useAppLock();
  const reports = useReports();
  const inSettings = isSectionActive(SETTINGS_SECTION, nav.page);
  const subId = `sb-sub-${SETTINGS_SECTION.id}`;
  const showSettingsChildren = expandedSidebar && settingsOpen;

  return (
    <div className="nav-footer" data-area="sidebar_footer">
      <div className="sb-foot-section">
        <div className={`sb-row sb-foot-row${inSettings ? ' is-active' : ''}`}>
          <button
            type="button"
            className={`footer-btn sb-foot-btn${inSettings ? ' active' : ''}`}
            aria-label="Settings"
            title="Settings"
            aria-current={inSettings ? 'true' : undefined}
            onClick={onOpenSettings}
          >
            <Settings size={17} strokeWidth={2.2} aria-hidden />
            <span className="sb-label">Settings</span>
          </button>
          {inSettings && expandedSidebar && !settingsOpen && <span className="sb-active-dot" aria-hidden />}
          {expandedSidebar && (
            <button
              type="button"
              className="sb-disclosure"
              aria-expanded={settingsOpen}
              aria-controls={subId}
              aria-label={`${settingsOpen ? 'Collapse' : 'Expand'} Settings pages`}
              title={`${settingsOpen ? 'Collapse' : 'Expand'} Settings pages`}
              onClick={onToggleSettingsAccordion}
            >
              <ChevronRight className="sb-chev" size={15} strokeWidth={2.4} aria-hidden />
            </button>
          )}
        </div>
        {showSettingsChildren && (
          <div id={subId} className="sb-subtree sb-foot-subtree" role="group" aria-label="Settings pages">
            {SETTINGS_SECTION.children.map((child) => {
              const childCurrent = isChildActive(child, nav.page, nav.params);
              return (
                <button
                  key={child.id}
                  type="button"
                  className={`sb-sub-btn${childCurrent ? ' current' : ''}`}
                  aria-current={childCurrent ? 'page' : undefined}
                  onClick={() => onNavigateChild(child)}
                >
                  {child.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <button
        type="button"
        className="footer-btn sb-foot-btn"
        aria-label="Report a bug"
        title="Report a bug"
        onClick={() => {
          onAction();
          reports.open('bug');
        }}
      >
        <Bug size={17} strokeWidth={2.2} aria-hidden />
        <span className="sb-label">Report a bug</span>
      </button>

      <button
        type="button"
        className="footer-btn sb-foot-btn"
        aria-label="Feedback"
        title="Feedback"
        onClick={() => {
          onAction();
          reports.open('feedback');
        }}
      >
        <MessageCircleHeart size={17} strokeWidth={2.2} aria-hidden />
        <span className="sb-label">Feedback</span>
      </button>

      {enabled && (
        <button
          type="button"
          className="footer-btn sb-foot-btn"
          aria-label="Lock now"
          title="Lock now"
          onClick={() => {
            onAction();
            void lockNow();
          }}
        >
          <Lock size={17} strokeWidth={2.2} aria-hidden />
          <span className="sb-label">Lock now</span>
        </button>
      )}
    </div>
  );
}

/**
 * Tabs across the top of pages that share a group (e.g. Calendar · Availability, Sessions · Session Tracker · Billing Log).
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
          onClick={() => id !== nav.page && nav.go(id, defaultTabParams(id), 'tab')}
        >
          {PAGE_META[id].label}
        </button>
      ))}
    </nav>
  );
}
