import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { commitFocusedField, useStore, type DesktopBridge } from '../lib/store';
import { LockScreen } from './LockScreen';
import { Splash } from './Splash';
import { track } from '../lib/telemetry';

/** App lock: shows the password screen before any data is loaded, and re-locks after inactivity. */

/**
 * Locking drops everything in memory, so it waits for the last edits to be saved. While it can't:
 * - 'ask': the user pressed Lock and decides whether to keep working or lose those edits.
 * - 'covered': nobody is there to ask, so the password screen covers the planner and the edits stay in memory
 *   behind it while saving is retried. The real lock follows as soon as they are saved.
 */
type Hold = 'ask' | 'covered' | null;

interface AppLock {
  enabled: boolean;
  cleanupPending: boolean;
  /** Save pending changes, lock, and return to the password screen. */
  lockNow(reason?: 'manual' | 'auto'): Promise<void>;
  /** Re-read whether the lock is on (after turning it on/off in Settings). */
  refresh(): Promise<void>;
  hold: Hold;
  endHold(): void;
}

const Ctx = createContext<AppLock>({
  enabled: false,
  cleanupPending: false,
  lockNow: async () => {},
  refresh: async () => {},
  hold: null,
  endHold: () => {},
});
export const useAppLock = () => useContext(Ctx);

/** Renders children only once the data is unlocked (or the lock is off / no desktop bridge). */
export function LockGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Awaited<ReturnType<DesktopBridge['lock']['status']>> | null>(
    window.desktop ? null : { enabled: false, unlocked: true },
  );
  const refresh = useCallback(async () => {
    if (window.desktop) setState(await window.desktop.lock.status());
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!state) return <Splash />;
  if (!state.unlocked) return <LockScreen onUnlocked={() => setState({ ...state, unlocked: true })} />;
  return (
    <LockProvider enabled={state.enabled} cleanupPending={state.cleanupPending ?? false} refresh={refresh}>
      {children}
    </LockProvider>
  );
}

/** Forget the key, then reload, which drops every decrypted record from memory and shows the password screen. */
async function lockAndReload() {
  await window.desktop?.lock.lock();
  window.location.reload();
}

function LockProvider({ enabled, cleanupPending, refresh, children }: {
  enabled: boolean;
  cleanupPending: boolean;
  refresh: () => Promise<void>;
  children: ReactNode;
}) {
  const [hold, setHold] = useState<Hold>(null);
  const holding = useRef<Hold>(null);
  const saving = useRef(false);
  const isCovered = useCallback(() => holding.current === 'covered', []);
  const changeHold = useCallback((next: Hold) => {
    holding.current = next;
    setHold(next);
  }, []);
  const endHold = useCallback(() => changeHold(null), [changeHold]);

  const lockNow = useCallback(
    async (reason: 'manual' | 'auto' = 'manual') => {
      if (isCovered()) return;
      if (reason === 'auto') {
        track('feature', 'lock', reason);
        commitFocusedField();
        // Cover first: a save that hangs mustn't leave records on screen. <Covered/> saves and locks.
        changeHold('covered');
        return;
      }
      if (saving.current) return;
      saving.current = true;
      try {
        track('feature', 'lock', reason);
        commitFocusedField();
        // The data store registers its flush through flushHook (see AutoLock).
        const saved = (await flushHook.current?.()) ?? true;
        if (isCovered()) return;
        if (saved) await lockAndReload();
        else changeHold('ask');
      } finally {
        saving.current = false;
      }
    },
    [changeHold, isCovered],
  );
  const api = useMemo<AppLock>(
    () => ({ enabled, cleanupPending, lockNow, refresh, hold, endHold }),
    [enabled, cleanupPending, lockNow, refresh, hold, endHold],
  );
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/** Set by <AutoLock/> (inside the data store) so locking saves pending edits first. */
const flushHook: { current: (() => Promise<boolean>) | null } = { current: null };

/** Tracks idle time and locks if elapsed time already exceeds `limitMs` (e.g. first input after OS wake). */
export function createIdleTracker(limitMs: number, onIdle: () => void, now: () => number = () => Date.now()) {
  let last = now();
  const expired = () => now() - last > limitMs;
  return {
    activity() {
      if (expired()) {
        onIdle();
        return;
      }
      last = now();
    },
    tick() {
      if (expired()) onIdle();
    },
  };
}

/**
 * Locks after settings.autoLockMinutes without mouse/keyboard activity, and shows what a lock is waiting for.
 * Mount inside DataProvider.
 */
export function AutoLock() {
  const { data, flushNow } = useStore();
  const { enabled, lockNow, hold } = useAppLock();
  const minutes = data.settings.autoLockMinutes;

  useEffect(() => {
    flushHook.current = flushNow;
    return () => {
      flushHook.current = null;
    };
  }, [flushNow]);

  useEffect(() => {
    if (!enabled || !minutes || hold === 'covered') return;
    const tracker = createIdleTracker(minutes * 60_000, () => void lockNow('auto'));
    const bump = () => tracker.activity();
    const check = () => tracker.tick();
    const events = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const e of events) window.addEventListener(e, bump, { passive: true });
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    const timer = window.setInterval(check, 15_000);
    return () => {
      for (const e of events) window.removeEventListener(e, bump);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      window.clearInterval(timer);
    };
  }, [enabled, minutes, lockNow, hold]);

  return hold === 'covered' ? <Covered /> : hold === 'ask' ? <AskBeforeLock /> : null;
}

/** A modal dialog that Escape can't close. */
function HoldDialog({ className, label, children }: { className: string; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.setAttribute('closedby', 'none');
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className={className} aria-label={label} onCancel={(e) => e.preventDefault()}>
      {children}
    </dialog>
  );
}

const RETRY_MS = 15_000;

/** The password screen over a planner that still holds unsaved edits. */
function Covered() {
  const { flushNow } = useStore();
  const { endHold } = useAppLock();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    let busy = false;
    const attempt = async () => {
      if (busy) return;
      busy = true;
      try {
        const saved = await flushNow();
        // The password may have been entered meanwhile; then the user is back at work and nothing locks.
        if (!live) return;
        if (saved) await lockAndReload();
        else setFailed(true);
      } catch {
        if (live) setFailed(true);
      } finally {
        busy = false;
      }
    };
    void attempt();
    const timer = window.setInterval(() => void attempt(), RETRY_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [flushNow]);

  return (
    <HoldDialog className="lock-cover" label="SLP Planner is locked">
      <LockScreen
        onUnlocked={endHold}
        note={
          failed
            ? "Your last changes couldn't be saved yet. They are kept while the planner keeps trying, so leave it open. Unlock to see them."
            : undefined
        }
      />
    </HoldDialog>
  );
}

function AskBeforeLock() {
  const { lockNow, endHold } = useAppLock();
  const [busy, setBusy] = useState(false);
  // The safe choice, not the first button.
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), []);
  return (
    <HoldDialog className="dlg-overlay" label="Your last changes aren't saved">
      <div className="dlg" data-area="confirm_dialog">
        <h2>Your last changes aren&apos;t saved</h2>
        <div className="dlg-msg" role="status">
          {busy
            ? 'Trying again…'
            : "They couldn't be written to this computer, so the planner hasn't locked. Locking now loses them. Everything saved before them is safe."}
        </div>
        <div className="gf-actions">
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void lockAndReload()}>
            Lock and lose them
          </button>
          <span className="spacer" />
          <button ref={keep} type="button" className="btn" disabled={busy} onClick={endHold}>
            Keep working
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void lockNow().finally(() => setBusy(false));
            }}
          >
            Try again
          </button>
        </div>
      </div>
    </HoldDialog>
  );
}
