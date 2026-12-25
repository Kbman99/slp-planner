import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, X } from 'lucide-react';
import { LockCard } from './LockCard';
import { Mascot } from './Mascot';
import { useNav, type NavParams, type PageId } from '../lib/nav';
import { useStore } from '../lib/store';

type Side = 'bottom' | 'top' | 'right' | 'left' | 'none';

interface TourStep {
  id: string;
  page: PageId;
  anchor: string;
  pad: number;
  title: string;
  text: string;
  next: string;
  pip?: boolean;
}

const STEPS: TourStep[] = [
  {
    id: 'welcome',
    page: 'dashboard',
    anchor: '[data-tour-anchor="setup-guide"]',
    pad: 6,
    title: 'Welcome to SLP Planner',
    text: 'This checklist tracks four quick steps to get set up. Start with one student, or import your existing spreadsheet right here.',
    next: 'Next: Caseload',
    pip: true,
  },
  {
    id: 'caseload',
    page: 'caseload',
    anchor: '[data-tour-anchor="add-student"], .main .table-toolbar > button.btn-primary',
    pad: 5,
    title: 'Add your first student',
    text: 'Enter a student’s name and session frequency under Services so the planner knows how often they’re due. Add the rest of your caseload anytime.',
    next: 'Next: Calendar',
  },
  {
    id: 'calendar',
    page: 'tracker',
    anchor: '[data-tour-anchor="school-calendar"]',
    pad: 6,
    title: 'Match your school calendar',
    text: 'Set your first Monday, last day, and session days per week here. Mark school breaks or indirect weeks below so weekly counts stay accurate.',
    next: 'Next: Sessions',
  },
  {
    id: 'sessions',
    page: 'sessionLogs',
    anchor: '[data-tour-anchor="log-session"]',
    pad: 5,
    title: 'Log sessions in seconds',
    text: 'Use Calendar to plan sessions, meetings and evaluations. In Sessions, log one student or a group, resume drafts and check who still needs a visit.',
    next: 'Start setting up',
  },
];

export function WelcomeTour() {
  const { page, params, go } = useNav();
  const { data, setSettings, loadFailed } = useStore();
  const [afterLock, setAfterLock] = useState<(() => void) | null>(null);
  const [closedFor, setClosedFor] = useState<NavParams | null>(null);
  const { tutorialSeen, gettingStarted } = data.settings;
  const automatic =
    !loadFailed && page === 'dashboard' && !tutorialSeen && !gettingStarted && !data.students.length && !data.sessionLogs.length;

  const remember = () => {
    if (!tutorialSeen) {
      setSettings((s) => ({
        ...s,
        tutorialSeen: true,
        lockOfferSeen: window.desktop?.lock ? true : s.lockOfferSeen,
        gettingStarted: automatic ? { calendarReviewed: false, hidden: false } : s.gettingStarted,
      }));
    }
  };

  if (closedFor === params) return null;

  const showIntro = params.tour === 'intro' || (!params.tour && automatic);
  if (afterLock) return <LockCard onContinue={afterLock} />;
  if (showIntro) {
    const proceed = (action: () => void) => {
      const finish = () => {
        setAfterLock(null);
        remember();
        action();
      };
      if (automatic && window.desktop?.lock && !data.settings.lockOfferSeen) setAfterLock(() => finish);
      else finish();
    };
    return (
      <WelcomeIntro
        onStartTour={() => proceed(() => go('dashboard', { tour: 'welcome' }))}
        onImport={() => proceed(() => go('settings', { setup: 'import' }))}
        onSkip={() => proceed(() => {
          setClosedFor(params);
          if (params.tour === 'intro') go('dashboard');
        })}
      />
    );
  }

  const index = params.tour ? STEPS.findIndex((step) => step.id === params.tour && step.page === page) : -1;
  const step = STEPS[index];
  if (!step) return null;

  const visit = (position: number) => {
    remember();
    const next = STEPS[position];
    if (next) {
      go(next.page, { tour: next.id });
    } else {
      go('dashboard');
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLElement>('[data-tour-anchor="setup-guide"] .setup-guide-actions > button.btn-primary')
            ?.focus(),
        ),
      );
    }
  };

  const close = () => {
    remember();
    setClosedFor(params);
  };

  return <TourPopup key={step.id} step={step} index={index} visit={visit} close={close} />;
}

/** Full-screen first-launch welcome animation with Pip before entering the tour or Dashboard. */
function WelcomeIntro({
  onStartTour,
  onImport,
  onSkip,
}: {
  onStartTour: () => void;
  onImport: () => void;
  onSkip: () => void;
}) {
  const [exiting, setExiting] = useState(false);
  const [replay, setReplay] = useState(0);
  const curtainRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const stageRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const curtain = curtainRef.current;
    if (!curtain) return;
    const opener = document.activeElement;
    const parent = curtain.parentElement;
    const siblings: Array<{ el: HTMLElement; prev: boolean }> = [];
    if (parent) {
      for (const child of Array.from(parent.children)) {
        if (child === curtain || !(child instanceof HTMLElement) || child.tagName === 'DIALOG') continue;
        siblings.push({ el: child, prev: child.inert });
        child.inert = true;
      }
    }
    primaryRef.current?.focus({ preventScroll: true });

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (!(target instanceof Node) || curtain.contains(target)) return;
      if (target instanceof Element && target.closest('dialog[open]')) return;
      (primaryRef.current ?? focusablesIn(curtain)[0] ?? curtain).focus({ preventScroll: true });
    };
    document.addEventListener('focusin', onFocusIn, true);

    return () => {
      document.removeEventListener('focusin', onFocusIn, true);
      for (const { el, prev } of siblings) el.inert = prev;
      const at = document.activeElement;
      if (opener instanceof HTMLElement && opener.isConnected && (!at || at === document.body || curtain.contains(at))) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (replay > 0) stageRef.current?.focus({ preventScroll: true });
  }, [replay]);

  const leave = (action: () => void) => {
    if (exiting) return;
    setExiting(true);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.setTimeout(action, reduced ? 0 : 210);
  };

  return (
    <div
      ref={curtainRef}
      tabIndex={-1}
      className={`welcome-curtain${exiting ? ' is-exiting' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-curtain-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          leave(onSkip);
          return;
        }
        if (e.key === 'Tab' && curtainRef.current) {
          const items = focusablesIn(curtainRef.current);
          if (items.length === 0) return;
          const first = items[0];
          const last = items[items.length - 1];
          const active = document.activeElement;
          if (e.shiftKey) {
            if (active === first || active === curtainRef.current || !curtainRef.current.contains(active)) {
              e.preventDefault();
              last.focus();
            }
          } else if (active === last || active === curtainRef.current || !curtainRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }}
    >
      <div className="welcome-curtain-inner">
        <button
          key={replay}
          ref={stageRef}
          type="button"
          className="welcome-hero-stage"
          aria-label="Replay Pip’s welcome animation"
          title="Say hi to Pip"
          onClick={() => setReplay((n) => n + 1)}
        >
          <span className="welcome-hero-ring is-r3" aria-hidden />
          <span className="welcome-hero-ring is-r2" aria-hidden />
          <span className="welcome-hero-ring is-r1" aria-hidden />
          <svg className="welcome-hero-sparkles" viewBox="0 0 220 220" aria-hidden focusable="false">
            <path className="wh-sp is-1" d="M38 56Q40 64 48 66Q40 68 38 76Q36 68 28 66Q36 64 38 56Z" fill="var(--accent)" />
            <path className="wh-sp is-2" d="M184 44Q185.6 50.4 192 52Q185.6 53.6 184 60Q182.4 53.6 176 52Q182.4 50.4 184 44Z" fill="var(--brand-pink)" />
            <circle className="wh-sp is-3" cx="192" cy="148" r="4.5" fill="var(--accent)" />
            <circle className="wh-sp is-4" cx="30" cy="142" r="4" fill="var(--brand-pink)" />
            <path className="wh-sp is-5" d="M168 176Q169.4 181.6 175 183Q169.4 184.4 168 190Q166.6 184.4 161 183Q166.6 181.6 168 176Z" fill="var(--success)" />
          </svg>
          <span className="welcome-hero-pip-wrap" aria-hidden>
            <Mascot pose="hello" size={148} className="welcome-hero-pip" />
          </span>
        </button>

        <h1 id="welcome-curtain-title" className="welcome-curtain-title">
          Welcome to SLP Planner!
        </h1>
        <p className="welcome-curtain-sub">
          Your caseload, school calendar, and weekly sessions—in one calm place, saved right on your computer.
        </p>

        <div className="welcome-curtain-actions">
          <button
            ref={primaryRef}
            type="button"
            className="btn btn-primary welcome-curtain-cta"
            onClick={() => leave(onStartTour)}
          >
            Take a quick tour
            <ArrowRight size={17} strokeWidth={2.5} aria-hidden />
          </button>
          <button type="button" className="btn" onClick={() => leave(onImport)}>
            Import spreadsheet
          </button>
        </div>

        <button type="button" className="btn btn-subtle welcome-curtain-skip" onClick={() => leave(onSkip)}>
          Skip for now
        </button>
      </div>
    </div>
  );
}

function focusablesIn(el: HTMLElement): HTMLElement[] {
  return Array.from(
    el.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'),
  );
}

/**
 * Absorb the rest of a press whose pointerdown was already handled: its mouse events, pointerup and click.
 * Lives on the document rather than in the popup, which is gone before the press ends. It stops after the click,
 * when a press ends without one, or at the next press, and never touches keyboard or scripted clicks.
 */
export function absorbPress(down: Pick<PointerEvent, 'pointerId' | 'pointerType'>, doc: EventTarget = document) {
  const events = ['mousedown', 'mouseup', 'pointerup', 'pointercancel', 'click', 'auxclick'];
  const capture = { capture: true };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    for (const type of events) doc.removeEventListener(type, absorb, capture);
    doc.removeEventListener('pointerdown', stop, capture);
  };
  const absorb = (event: Event) => {
    // Clicks carry the pointer that made them; keyboard and scripted ones have another id (-1).
    const { pointerId } = event as PointerEvent;
    if (pointerId !== undefined && pointerId !== down.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'click' || event.type === 'auxclick' || event.type === 'pointercancel') stop();
    // A mouse click follows in the same turn; a tap's click can come a little later.
    else if (event.type === 'pointerup') timer = setTimeout(stop, down.pointerType === 'mouse' ? 0 : 400);
  };
  for (const type of events) doc.addEventListener(type, absorb, capture);
  doc.addEventListener('pointerdown', stop, capture);
}

function PipWelcomeStage() {
  const [replay, setReplay] = useState(0);
  return (
    <button
      key={replay}
      type="button"
      className="welcome-tour-stage"
      aria-label="Replay Pip’s hello wave"
      title="Say hi to Pip"
      onClick={() => setReplay((n) => n + 1)}
    >
      <span className="welcome-tour-ring is-outer" aria-hidden />
      <span className="welcome-tour-ring is-inner" aria-hidden />
      <span className="welcome-tour-pip-wrap" aria-hidden>
        <Mascot pose="hello" size={68} className="welcome-tour-pip" />
      </span>
    </button>
  );
}

function TourPopup({
  step,
  index,
  visit,
  close,
}: {
  step: TourStep;
  index: number;
  visit: (index: number) => void;
  close: () => void;
}) {
  const popup = useRef<HTMLElement>(null);
  const spot = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [side, setSide] = useState<Side>('bottom');

  const target = () => document.querySelector<HTMLElement>(step.anchor);

  const dismiss = (restoreFocus: boolean) => {
    close();
    if (restoreFocus) {
      const anchor = target();
      const element = anchor?.matches('button, input, select')
        ? anchor
        : anchor?.querySelector<HTMLElement>('button.btn-primary, button, input, select');
      requestAnimationFrame(() => element?.focus({ preventScroll: true }));
    }
  };

  useLayoutEffect(() => {
    const panel = popup.current!;
    const outline = spot.current!;
    const anchor = target();
    let didAdjustScroll = false;

    const place = () => {
      const { innerWidth: vw, innerHeight: vh } = window;
      const { offsetWidth: width, offsetHeight: height } = panel;
      const margin = 14;
      const pad = step.pad;
      const gap = 14;
      const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

      if (anchor && !didAdjustScroll) {
        didAdjustScroll = true;
        anchor.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        const main = anchor.closest('.main');
        const initial = anchor.getBoundingClientRect();
        const spotH = initial.height + pad * 2;
        const fitsBelow = initial.bottom + pad + gap + height + margin <= vh;
        const fitsAbove = initial.top - pad - gap - height >= margin;
        if (main && !fitsBelow && !fitsAbove && spotH + gap + height + margin * 2 <= vh) {
          const desiredSpotTop = Math.max(margin, Math.floor((vh - spotH - gap - height) / 2));
          const delta = Math.ceil(initial.top - pad - desiredSpotTop);
          if (delta > 0) main.scrollTop += delta;
        }
      }

      const rect = anchor?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0 || rect.bottom <= 0 || rect.top >= vh) {
        outline.hidden = true;
        setSide('none');
        panel.style.left = `${clamp(vw - width - margin, margin, Math.max(margin, vw - width - margin))}px`;
        panel.style.top = `${clamp(vh - height - margin, margin, Math.max(margin, vh - height - margin))}px`;
        return;
      }

      const rawRadius = anchor ? parseFloat(getComputedStyle(anchor).borderRadius) || 12 : 12;
      const spotLeft = rect.left - pad;
      const spotTop = rect.top - pad;
      const spotWidth = rect.width + pad * 2;
      const spotHeight = rect.height + pad * 2;

      outline.hidden = false;
      outline.style.left = `${spotLeft}px`;
      outline.style.top = `${spotTop}px`;
      outline.style.width = `${spotWidth}px`;
      outline.style.height = `${spotHeight}px`;
      outline.style.borderRadius = `${rawRadius + pad}px`;

      const mainRect = anchor?.closest('.main')?.getBoundingClientRect();
      const minLeft = mainRect ? Math.max(margin, mainRect.left + margin) : margin;
      const maxLeft = Math.max(minLeft, vw - width - margin);
      const maxTop = Math.max(margin, vh - height - margin);

      const bottomTop = spotTop + spotHeight + gap;
      const topTop = spotTop - gap - height;
      const rightLeft = spotLeft + spotWidth + gap;
      const leftLeft = spotLeft - gap - width;

      let chosen: Side = 'none';
      let left = minLeft;
      let top = margin;

      const alignX = () => {
        if (rect.width < width && rect.left - minLeft < 120) {
          return clamp(rect.left, minLeft, maxLeft);
        }
        return clamp(rect.left + rect.width / 2 - width / 2, minLeft, maxLeft);
      };

      if (bottomTop + height + margin <= vh) {
        chosen = 'bottom';
        left = alignX();
        top = bottomTop;
      } else if (topTop >= margin) {
        chosen = 'top';
        left = alignX();
        top = topTop;
      } else if (rightLeft + width + margin <= vw) {
        chosen = 'right';
        left = rightLeft;
        top = clamp(rect.top + rect.height / 2 - height / 2, margin, maxTop);
      } else if (leftLeft >= minLeft) {
        chosen = 'left';
        left = leftLeft;
        top = clamp(rect.top + rect.height / 2 - height / 2, margin, maxTop);
      } else {
        chosen = 'none';
        left = clamp(vw - width - margin, minLeft, maxLeft);
        top = clamp(vh - height - margin, margin, maxTop);
      }

      setSide(chosen);
      panel.style.left = `${Math.round(left)}px`;
      panel.style.top = `${Math.round(top)}px`;

      const caretPad = 24;
      const caretX = clamp(rect.left + rect.width / 2 - left, caretPad, Math.max(caretPad, width - caretPad));
      const caretY = clamp(rect.top + rect.height / 2 - top, caretPad, Math.max(caretPad, height - caretPad));
      panel.style.setProperty('--tour-caret-x', `${Math.round(caretX)}px`);
      panel.style.setProperty('--tour-caret-y', `${Math.round(caretY)}px`);
    };

    place();
    title.current?.focus({ preventScroll: true });

    const observer = new ResizeObserver(place);
    observer.observe(panel);
    if (anchor) observer.observe(anchor);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [step]);

  // Clicking the spotlighted control lets it work and exits the tour; clicking the dimmed scrim closes without firing the controls under it.
  useLayoutEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const node = event.target instanceof Node ? event.target : null;
      if (!node || popup.current?.contains(node)) return;
      const anchor = target();
      if (anchor?.contains(node)) {
        close();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      absorbPress(event);
      dismiss(true);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [close, step]);

  const isLast = index === STEPS.length - 1;

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss(true);
      return;
    }
    if (event.key === 'Tab' && popup.current) {
      const items = focusablesIn(popup.current);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === title.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
      return;
    }
    if (event.key === 'ArrowRight' && !isLast) {
      event.preventDefault();
      visit(index + 1);
    } else if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      visit(index - 1);
    }
  };

  return (
    <>
      <div ref={spot} className="welcome-tour-spot" aria-hidden />
      <section
        ref={popup}
        className="welcome-tour"
        data-side={side}
        role="dialog"
        aria-labelledby="welcome-tour-title"
        aria-describedby="welcome-tour-copy"
        onKeyDown={onKeyDown}
      >
        {side !== 'none' && <span className="welcome-tour-caret" aria-hidden />}
        <div className={`welcome-tour-head${step.pip ? ' has-stage' : ''}`}>
          {step.pip && <PipWelcomeStage />}
          <h2 id="welcome-tour-title" ref={title} tabIndex={-1}>
            {step.title}
          </h2>
          <button
            type="button"
            className="icon-btn welcome-tour-close"
            aria-label="Close tour"
            title="Close tour (Esc)"
            onClick={() => dismiss(true)}
          >
            <X size={16} strokeWidth={2.2} aria-hidden />
          </button>
        </div>

        <p id="welcome-tour-copy" className="welcome-tour-copy">
          {step.text}
        </p>

        <div className="welcome-tour-progress">
          <div className="welcome-tour-dots" role="group" aria-label="Tour steps">
            {STEPS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                className={`welcome-tour-dot${i === index ? ' is-current' : i < index ? ' is-done' : ''}`}
                aria-label={`Step ${i + 1}: ${s.title}`}
                aria-current={i === index ? 'step' : undefined}
                onClick={() => i !== index && visit(i)}
              />
            ))}
          </div>
          <span className="welcome-tour-count">
            <b>{index + 1}</b> of <b>{STEPS.length}</b>
          </span>
        </div>

        <div className="welcome-tour-actions">
          {!isLast && (
            <button type="button" className="btn btn-subtle" onClick={() => dismiss(true)}>
              Skip
            </button>
          )}
          <div className="welcome-tour-nav">
            {index > 0 && (
              <button type="button" className="btn" onClick={() => visit(index - 1)}>
                <ArrowLeft size={15} strokeWidth={2.3} aria-hidden />
                Back
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={() => visit(index + 1)}>
              {step.next}
              {isLast ? (
                <Check size={15} strokeWidth={2.6} aria-hidden />
              ) : (
                <ArrowRight size={15} strokeWidth={2.4} aria-hidden />
              )}
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
