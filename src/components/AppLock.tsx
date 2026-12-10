import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useStore, type DesktopBridge } from '../lib/store';
import { LockScreen } from './LockScreen';
import { Splash } from './Splash';
import { track } from '../lib/telemetry';

/** App lock: shows the password screen before any data is loaded, and re-locks after inactivity. */

interface AppLock {
  enabled: boolean;
  cleanupPending: boolean;
  /** Save pending changes, lock, and return to the password screen. */
  lockNow(reason?: 'manual' | 'auto'): Promise<void>;
  /** Re-read whether the lock is on (after turning it on/off in Settings). */
  refresh(): Promise<void>;
}

const Ctx = createContext<AppLock>({ enabled: false, cleanupPending: false, lockNow: async () => {}, refresh: async () => {} });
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

function LockProvider({ enabled, cleanupPending, refresh, children }: {
  enabled: boolean;
  cleanupPending: boolean;
  refresh: () => Promise<void>;
  children: ReactNode;
}) {
  const lockNow = useCallback(async (reason: 'manual' | 'auto' = 'manual') => {
    track('feature', 'lock', reason);
    // The data store registers its flush through flushHook (see AutoLock).
    await flushHook.current?.();
    await window.desktop?.lock.lock();
    // Reloading drops every decrypted record from memory and shows the lock screen.
    window.location.reload();
  }, []);
  const api = useMemo<AppLock>(() => ({ enabled, cleanupPending, lockNow, refresh }), [enabled, cleanupPending, lockNow, refresh]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/** Set by <AutoLock/> (inside the data store) so locking saves pending edits first. */
const flushHook: { current: (() => Promise<void>) | null } = { current: null };

/** Locks after settings.autoLockMinutes without mouse/keyboard activity. Mount inside DataProvider. */
export function AutoLock() {
  const { data, flushNow } = useStore();
  const { enabled, lockNow } = useAppLock();
  const minutes = data.settings.autoLockMinutes;

  useEffect(() => {
    flushHook.current = flushNow;
    return () => {
      flushHook.current = null;
    };
  }, [flushNow]);

  useEffect(() => {
    if (!enabled || !minutes) return;
    let last = Date.now();
    const bump = () => {
      last = Date.now();
    };
    const events = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const e of events) window.addEventListener(e, bump, { passive: true });
    const timer = window.setInterval(() => {
      if (Date.now() - last > minutes * 60_000) void lockNow('auto');
    }, 15_000);
    return () => {
      for (const e of events) window.removeEventListener(e, bump);
      window.clearInterval(timer);
    };
  }, [enabled, minutes, lockNow]);

  return null;
}
