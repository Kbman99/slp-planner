import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { track } from '../lib/telemetry';

/** In-app replacement for window.confirm / alert / prompt, styled like the rest of the app. */

export interface ConfirmOptions {
  title: string;
  /** Body text; newlines are kept. */
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button for destructive actions. */
  danger?: boolean;
}

export interface Dialogs {
  /** Resolves true when the user confirms. */
  confirm(opts: ConfirmOptions): Promise<boolean>;
  /** Information with a single OK button. */
  alert(opts: Omit<ConfirmOptions, 'cancelLabel' | 'danger'>): Promise<void>;
  /** Asks for a password; resolves null when cancelled. */
  password(opts: Omit<ConfirmOptions, 'danger'>): Promise<string | null>;
}

const Ctx = createContext<Dialogs | null>(null);

export function useDialogs(): Dialogs {
  const d = useContext(Ctx);
  if (!d) throw new Error('useDialogs outside DialogProvider');
  return d;
}

type Kind = 'confirm' | 'alert' | 'password';

interface Pending extends ConfirmOptions {
  kind: Kind;
  /** ok + typed text (password dialogs) */
  resolve: (ok: boolean, text: string) => void;
}

export function DialogProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<Pending[]>([]);
  const enqueue = useCallback((p: Pending) => setQueue((q) => [...q, p]), []);

  const [api] = useState<Dialogs>(() => ({
    confirm(opts) {
      const { promise, resolve } = Promise.withResolvers<boolean>();
      enqueue({ ...opts, kind: 'confirm', resolve: (ok) => resolve(ok) });
      return promise;
    },
    alert(opts) {
      const { promise, resolve } = Promise.withResolvers<void>();
      enqueue({ ...opts, kind: 'alert', resolve: () => resolve() });
      return promise;
    },
    password(opts) {
      const { promise, resolve } = Promise.withResolvers<string | null>();
      enqueue({ ...opts, kind: 'password', resolve: (ok, text) => resolve(ok ? text : null) });
      return promise;
    },
  }));

  const current = queue[0];
  const finish = (ok: boolean, text: string) => {
    if (current?.kind === 'confirm') track('confirm', current.danger ? 'danger' : 'normal', ok ? 'yes' : 'no');
    current?.resolve(ok, text);
    setQueue((q) => q.slice(1));
  };

  return (
    <Ctx.Provider value={api}>
      {children}
      {current && <ConfirmBox key={queue.length} p={current} onDone={finish} />}
    </Ctx.Provider>
  );
}

function ConfirmBox({ p, onDone }: { p: Pending; onDone: (ok: boolean, text: string) => void }) {
  const okRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  // A modal <dialog>, so the confirm sits above (and stays usable over) any open drawer, which is modal too.
  useLayoutEffect(() => {
    const dialog = box.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  // Destructive confirms start on Cancel, so Enter never deletes by accident.
  useEffect(
    () => (p.kind === 'password' ? inputRef.current : p.danger && p.kind === 'confirm' ? cancelRef.current : okRef.current)?.focus(),
    [p.kind, p.danger],
  );
  return (
    <dialog
      ref={box}
      className="dlg-overlay dlg-top"
      onMouseDown={(e) => e.target === e.currentTarget && onDone(false, '')}
      onCancel={(e) => {
        e.preventDefault();
        onDone(false, '');
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onDone(false, '');
        }
      }}
    >
      <form
        className="dlg"
        data-area="confirm_dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={p.title}
        onSubmit={(e) => {
          e.preventDefault();
          if (p.kind !== 'password' || text) onDone(true, text);
        }}
      >
        <h2>{p.title}</h2>
        {p.message && <div className="dlg-msg">{p.message}</div>}
        {p.kind === 'password' && (
          <input
            ref={inputRef}
            className="dlg-input"
            type="password"
            autoComplete="current-password"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        <div className="gf-actions">
          <span className="spacer" />
          {p.kind !== 'alert' && (
            <button ref={cancelRef} type="button" className="btn" onClick={() => onDone(false, '')}>
              {p.cancelLabel ?? 'Cancel'}
            </button>
          )}
          <button
            ref={okRef}
            type="submit"
            className={`btn ${p.danger ? 'btn-danger-solid' : 'btn-primary'}`}
            disabled={p.kind === 'password' && !text}
          >
            {p.confirmLabel ?? 'OK'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
