import { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { useStore } from '../lib/store';
import { track } from '../lib/telemetry';
import { createDismissTimer } from './undoToastTimer';

const SHOW_MS = 8000;
/** How long the "Undone" confirmation stays after an undo. */
const UNDONE_MS = 2200;

/** True when Ctrl/Cmd+Z should be left to the focused field's own undo. */
function inField(el: Element | null): boolean {
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement ||
    (el instanceof HTMLElement && el.isContentEditable)
  );
}

/** Bottom-center "Deleted … · Undo" toast for the store's last labelled change, then a short "Undone" once used. */
export function UndoToast() {
  const { undo, runUndo, dismissUndo } = useStore();
  const id = undo?.id;
  /** Counts undos so each one restarts the confirmation; 0 = not showing. */
  const [undone, setUndone] = useState(0);
  /** Pauses the auto-dismiss while the pointer or focus is inside the toast. */
  const dismissTimer = useRef<ReturnType<typeof createDismissTimer> | null>(null);

  useEffect(() => {
    if (id === undefined) return;
    const timer = createDismissTimer(dismissUndo, SHOW_MS);
    dismissTimer.current = timer;
    timer.start();
    // The toast is re-keyed per undo, so it remounts with no hover/focus; honor a pointer still over it.
    const toast = document.querySelector('.undo-toast:not(.is-undone)');
    if (toast?.matches(':hover')) timer.setHovered(true);
    if (toast?.contains(document.activeElement)) timer.setFocused(true);
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
      if (inField(document.activeElement) || document.querySelector('dialog[open], [aria-modal="true"]')) return;
      e.preventDefault();
      runUndo();
      setUndone((n) => n + 1);
      track('feature', 'undo', 'keyboard');
    };
    window.addEventListener('keydown', onKey);
    return () => {
      timer.cancel();
      dismissTimer.current = null;
      window.removeEventListener('keydown', onKey);
    };
  }, [id, runUndo, dismissUndo]);

  useEffect(() => {
    if (!undone) return;
    const timer = window.setTimeout(() => setUndone(0), UNDONE_MS);
    return () => window.clearTimeout(timer);
  }, [undone]);

  if (!undo) {
    return undone ? (
      <div key={`undone-${undone}`} className="undo-toast is-undone" role="status" data-area="undo">
        <Check size={17} strokeWidth={2.8} className="undo-check" aria-hidden />
        <span className="undo-msg">Undone. It's back.</span>
      </div>
    ) : null;
  }
  return (
    <div key={undo.id} className="undo-toast" role="status" data-area="undo"
      onPointerEnter={() => dismissTimer.current?.setHovered(true)}
      onPointerLeave={() => dismissTimer.current?.setHovered(false)}
      onFocus={() => dismissTimer.current?.setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) dismissTimer.current?.setFocused(false);
      }}
    >
      <span className="undo-msg">{undo.label}</span>
      <button
        type="button"
        className="undo-btn"
        onClick={() => {
          runUndo();
          setUndone((n) => n + 1);
          track('feature', 'undo', 'button');
        }}
      >
        Undo
      </button>
      <button type="button" className="undo-x" aria-label="Dismiss" title="Dismiss" onClick={dismissUndo}>
        <X size={16} strokeWidth={2.2} aria-hidden />
      </button>
    </div>
  );
}
