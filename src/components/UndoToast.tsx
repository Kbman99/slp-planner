import { useEffect } from 'react';
import { X } from 'lucide-react';
import { useStore } from '../lib/store';
import { track } from '../lib/telemetry';

const SHOW_MS = 8000;

/** True when Ctrl/Cmd+Z should be left to the focused field's own undo. */
function inField(el: Element | null): boolean {
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement ||
    (el instanceof HTMLElement && el.isContentEditable)
  );
}

/** Bottom-center "Deleted … · Undo"  toast for the store's last labelled change. */
export function UndoToast() {
  const { undo, runUndo, dismissUndo } = useStore();
  const id = undo?.id;

  useEffect(() => {
    if (id === undefined) return;
    const timer = window.setTimeout(dismissUndo, SHOW_MS);
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
      if (inField(document.activeElement)) return;
      e.preventDefault();
      runUndo();
      track('feature', 'undo', 'keyboard');
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [id, runUndo, dismissUndo]);

  if (!undo) return null;
  return (
    <div key={undo.id} className="undo-toast" role="status" data-area="undo">
      <span className="undo-msg">{undo.label}</span>
      <button
        type="button"
        className="undo-btn"
        onClick={() => {
          runUndo();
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
