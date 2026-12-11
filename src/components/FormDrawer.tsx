import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function FormDrawer({ title, onCancel, onSubmit, submit, footerStart, wide, children }: {
  title: string;
  onCancel: () => void;
  onSubmit: (form: HTMLFormElement) => void;
  submit?: { label: string; disabled?: boolean };
  /** Secondary actions at the footer's left, e.g. Delete. */
  footerStart?: ReactNode;
  /** More room, for forms whose fields hold paragraphs. */
  wide?: boolean;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = panel.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => dialog.close();
  }, []);

  // Intercept Esc before Chromium's close watcher can bypass the discard confirmation.
  const handleEscape = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || !panel.current?.open) return;
    const open = document.querySelectorAll('dialog[open]');
    if (open[open.length - 1] !== panel.current) return;
    e.preventDefault();
    if (!e.repeat) onCancel();
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => handleEscape(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  return (
    <dialog
      ref={panel}
      className={`ls-panel form-drawer${wide ? ' form-drawer-wide' : ''}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onCancel();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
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
          <button data-initial-focus={!submit ? '' : undefined} type="button" className="btn" onClick={onCancel}>Cancel</button>
          {submit && <button type="submit" className="btn btn-primary" disabled={submit.disabled}>{submit.label}</button>}
        </footer>
      </form>
    </dialog>
  );
}
