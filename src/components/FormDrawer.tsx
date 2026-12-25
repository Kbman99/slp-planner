import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { ARIA_MOD, MOD } from './Page';

/** Saving puts focus back on the button that opened the form; a key still held down must not press it again. */
function ignoreHeldEnter() {
  const done = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && e.repeat) e.preventDefault();
    else done();
  };
  const onKeyUp = (e: KeyboardEvent) => e.key === 'Enter' && done();
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
}

export function FormDrawer({ title, onCancel, onSubmit, submit, submitShortcut, footerStart, wide, className, children }: {
  title: string;
  onCancel: () => void;
  onSubmit: (form: HTMLFormElement) => void;
  submit?: { label: string; disabled?: boolean };
  /** Ctrl+Enter (Cmd+Enter on a Mac) submits from any field, and the footer says so. For forms where Enter often means a new line. */
  submitShortcut?: boolean;
  /** Secondary actions at the footer's left, e.g. Delete. */
  footerStart?: ReactNode;
  /** More room, for forms whose fields hold paragraphs. */
  wide?: boolean;
  /** Optional extra class for drawer sizing/styling. */
  className?: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const backdropDown = useRef<boolean | null>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = panel.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => dialog.close();
  }, []);

  const handleKey = useEffectEvent((e: KeyboardEvent) => {
    const save = submitShortcut && e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
    if ((e.key !== 'Escape' && !save) || e.defaultPrevented || e.isComposing || !panel.current?.open) return;
    // A confirmation on top gets the key to itself.
    const open = document.querySelectorAll('dialog[open]');
    if (open[open.length - 1] !== panel.current) return;
    // For Esc, before Chromium's close watcher can bypass the discard confirmation. For Ctrl+Enter, so it never also
    // presses a focused Cancel or Delete.
    e.preventDefault();
    if (e.repeat) return;
    if (!save) onCancel();
    else if (submit && !submit.disabled) {
      ignoreHeldEnter();
      panel.current.querySelector('form')?.requestSubmit();
    }
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => handleKey(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  return (
    <dialog
      ref={panel}
      className={`ls-panel form-drawer${wide ? ' form-drawer-wide' : ''}${className ? ` ${className}` : ''}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onCancel();
      }}
      onMouseDown={(e) => {
        backdropDown.current = e.target === e.currentTarget;
      }}
      onMouseUp={(e) => {
        if (e.target !== e.currentTarget) backdropDown.current = false;
      }}
      onClick={(e) => {
        const allow = backdropDown.current !== false;
        backdropDown.current = null;
        if (allow && e.target === e.currentTarget) onCancel();
      }}
    >
      <header className="ls-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={onCancel}>
          <X size={18} strokeWidth={2.2} aria-hidden />
        </button>
      </header>
      <form onSubmit={(e) => {
        e.preventDefault();
        if (submit && !submit.disabled) onSubmit(e.currentTarget);
      }}>
        <div className="ls-body">{children}</div>
        <footer className="ls-foot">
          {footerStart}
          {footerStart && <span className="spacer" />}
          {submit && submitShortcut && <span className="muted ls-hint form-drawer-keys">{MOD}+Enter to save</span>}
          <button data-initial-focus={!submit ? '' : undefined} type="button" className="btn" onClick={onCancel}>Cancel</button>
          {submit && (
            <button type="submit" className="btn btn-primary" disabled={submit.disabled} aria-keyshortcuts={submitShortcut ? `${ARIA_MOD}+Enter` : undefined}>
              {submit.label}
            </button>
          )}
        </footer>
      </form>
    </dialog>
  );
}
