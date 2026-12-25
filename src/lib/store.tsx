import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppData, CollectionKey, Settings } from './types';
import { emptyData, needsMigration, normalizeData } from './defaults';
import { toStoredData, toStoredRow } from './availabilityStorage';
import { applyUndo } from './undo';
import { logProblem } from './problems';
import { createSaver } from './saver';
import { track, trackError } from './telemetry';
import { Splash } from '../components/Splash';

/** Changes sent to the SQLite layer (electron/db.cjs). `data` fields are JSON text. */
/**
 * Backups in the backup folder after an app lock change:
 * `skipped` couldn't be opened with the password, `failedFiles` hit an I/O error,
 * `legacyUnencrypted` are unowned pre-v1.7 dated files left untouched, and `failed` means the folder was unreachable.
 */
export interface LockBackupResult {
  backups?: {
    resealed: number;
    skipped: number;
    failedFiles?: number;
    legacyUnencrypted?: number;
    failed?: boolean;
  };
}

export interface SaveOps {
  upserts: { c: CollectionKey; id: string; pos: number; data: string }[];
  deletes: { c: CollectionKey; id: string }[];
  kv: { key: 'settings' | 'progressReports'; data: string }[];
}

/** Why the whole dataset is being replaced; names the copy kept of what was there before. */
export type ReplaceReason = 'restore' | 'import' | 'erase' | 'upgrade';

/** Bridge exposed by electron/preload.cjs; absent when running in a plain browser (dev). */
export interface DesktopBridge {
  load(): Promise<Partial<AppData> | null>;
  /** backupError: the day's first local copy couldn't be made. The edits were saved all the same. */
  apply(ops: SaveOps): Promise<{ backupError: string | null } | void>;
  /** Copies the current data first, and replaces nothing when it can't. `recovery` is that copy's file name. */
  replaceAll(all: AppData, reason: ReplaceReason): Promise<{ recovery: string | null } | void>;
  /** Have `save` run before the window closes; it resolves false when edits still aren't saved. */
  onBeforeClose?(save: () => Promise<boolean>): () => void;
  saveFile(defaultName: string, text: string): Promise<boolean>;
  /** Save what the window would print as a PDF. */
  savePdf(defaultName: string): Promise<boolean>;
  /** The same PDF without saving it, for the print preview. */
  previewPdf(): Promise<Uint8Array>;
  openFile(extensions: string[]): Promise<{ name: string; bytes: ArrayBuffer } | null>;
  openDataFolder(): Promise<void>;
  openLink(url: string): Promise<void>;
  chooseBackupFolder(): Promise<string | null>;
  backupStatus(folder: string): Promise<BackupStatus>;
  writeBackup(folder: string, text: string): Promise<{ name: string; time: number }>;
  openBackupFolder(folder: string): Promise<void>;
  /** Download a link-shared Google Sheet as .xlsx. */
  downloadSheet(url: string): Promise<{ name: string; bytes: ArrayBuffer }>;
  appVersion(): Promise<string>;
  /** true when running from source (npm run app), not an installed build */
  isDev(): Promise<boolean>;
  lock: {
    status(): Promise<{ enabled: boolean; unlocked: boolean; cleanupPending?: boolean }>;
    unlock(password: string): Promise<boolean>;
    lock(): Promise<void>;
    /** `folder`: the backup folder, whose backups are encrypted with the new password too. */
    enable(password: string, folder?: string): Promise<LockBackupResult | void>;
    /** False for a wrong current password. */
    change(oldPassword: string, newPassword: string, folder?: string): Promise<LockBackupResult | false>;
    disable(password: string): Promise<boolean>;
    /** Plain JSON of an encrypted backup file, or null for a wrong password. */
    openBackup(sealedText: string, password: string): Promise<string | null>;
  };
  updates: {
    state(): Promise<UpdateState>;
    check(): Promise<void>;
    install(): Promise<void>;
    /** Subscribe to state changes; returns an unsubscribe function. */
    onState(cb: (s: UpdateState) => void): () => void;
  };
  telemetry: {
    /** value: null until answered (or until re-asked after what is collected changed: then changed is true). */
    consent(): Promise<{ value: boolean | null; changed: boolean }>;
    /** Applies the choice immediately. The result indicates whether it was saved to disk. */
    setConsent(value: boolean): Promise<boolean>;
    track(key: string): void;
    /** Counts not sent yet, by day. */
    pending(): Promise<PendingUsage>;
  };
  report: {
    diagnostics(): Promise<Record<string, unknown>>;
    /** What to strip from the error log: the planner's names, IDs and contacts (kept in memory only). */
    names(terms: string[]): void;
    /** Why the window crashed just before this one opened; '' when it didn't. */
    lastCrash(): Promise<string>;
    send(report: ReportPayload): Promise<{ id: string }>;
  };
}

/** Usage data not sent yet: daily counts by day, and session steps as [event, seconds since the session started]. */
export interface PendingUsage {
  counts: Record<string, Record<string, number>>;
  sessionSteps: { session: string; day: string; events: [string, number][] }[];
}

export interface ReportPayload {
  kind: 'bug' | 'feedback';
  /** Page the report was sent from (a fixed page id). */
  page?: string;
  title?: string;
  message: string;
  expected?: string;
  steps?: string;
  category?: 'idea' | 'confusing' | 'problem' | 'praise' | 'other';
  rating?: number;
  contact?: string;
  diagnostics?: Record<string, unknown>;
}

export interface UpdateState {
  status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'error';
  version: string;
  error: string;
  /** false in dev builds and the Windows portable exe */
  supported?: boolean;
  manualMac?: boolean;
}

export interface BackupStatus {
  /** false when the folder doesn't exist (e.g. the Drive app isn't running) */
  ok: boolean;
  hasToday: boolean;
  latest: { name: string; time: number } | null;
}

declare global {
  interface Window {
    desktop?: DesktopBridge;
  }
}

const COLLECTIONS: CollectionKey[] = [
  'students',
  'iepMeetings',
  'caseloadEvals',
  'initialEvals',
  'dismissals',
  'caregiverContacts',
  'staff',
  'staffContacts',
  'goals',
  'sessionLogs',
  'ageCalc',
  'availabilityCategories',
  'availability',
  'plannedSessions',
  'sessionDrafts',
];

const LS_KEY = 'slp-planner-data';
const SAVE_DELAY_MS = 300;

/** Row-level diff between the last saved state and the current one (records are immutable, so compare by reference). */
function diff(prev: AppData, next: AppData): SaveOps {
  const ops: SaveOps = { upserts: [], deletes: [], kv: [] };
  for (const c of COLLECTIONS) {
    const a = prev[c] as { id: string }[];
    const b = next[c] as { id: string }[];
    if (a === b) continue;
    const before = new Map(a.map((r, i) => [r.id, { r, i }]));
    b.forEach((r, i) => {
      const old = before.get(r.id);
      // Availability is saved with a 15-minute grid older releases can read (availabilityStorage.ts).
      if (!old || old.r !== r || old.i !== i) ops.upserts.push({ c, id: r.id, pos: i, data: JSON.stringify(c === 'availability' ? toStoredRow(r as AppData['availability'][number]) : r) });
      before.delete(r.id);
    });
    for (const id of before.keys()) ops.deletes.push({ c, id });
  }
  if (prev.settings !== next.settings) ops.kv.push({ key: 'settings', data: JSON.stringify(next.settings) });
  if (prev.progressReports !== next.progressReports)
    ops.kv.push({ key: 'progressReports', data: JSON.stringify(next.progressReports) });
  return ops;
}

export function openLink(url: string) {
  if (!url) return;
  const href = /^(https?:|mailto:|tel:)/i.test(url) ? url : `https://${url}`;
  if (window.desktop) void window.desktop.openLink(href);
  else window.open(href, '_blank', 'noopener');
}

/** Some fields only hand over their text when left; do that before anything that takes the page away. */
export function commitFocusedField() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

type Rec<K extends CollectionKey> = AppData[K][number];

export interface Store {
  data: AppData;
  /**
   * Replace data via a pure function of the previous state. Records must be replaced, never mutated.
   * Pass `undoLabel` for destructive changes to offer an Undo toast.
   */
  setData(fn: (d: AppData) => AppData, undoLabel?: string): boolean;
  setSettings(fn: (s: Settings) => Settings): void;
  add<K extends CollectionKey>(key: K, rec: Rec<K>): void;
  patch<K extends CollectionKey>(key: K, id: string, patch: Partial<Rec<K>>): void;
  remove<K extends CollectionKey>(key: K, id: string, undoLabel?: string): void;
  /**
   * Replace the whole dataset (restore / import / erase). Resolves to the name of the copy made of the old data (null
   * when there was none). Rejects with nothing replaced; see replaceFailureMessage().
   */
  replaceAll(all: AppData, reason: ReplaceReason): Promise<string | null>;
  /** Write any pending changes now (e.g. before locking). False when some still aren't saved. */
  flushNow(): Promise<boolean>;
  /** The day's copy in the data folder couldn't be made. Edits still save, and it is retried with each one. */
  localBackupFailed: boolean;
  /** A save or load problem, worded for the SLP; null when all is well. */
  saveError: string | null;
  /** The technical error behind saveError, for a bug report. */
  lastError: unknown;
  /** True when the error is that saved data could not be opened (retrying a save won't help). */
  loadFailed: boolean;
  /** The most recent labelled change that can still be undone (`id` changes with every new one). */
  undo: { label: string; id: number } | null;
  /** Reverse the last labelled change on top of the current data, keeping unrelated edits made since. */
  runUndo(): void;
  dismissUndo(): void;
}

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside DataProvider');
  return s;
}

const SAVE_FAILED_MESSAGE =
  "Couldn't save your last change. Everything before it is safe. Check that the data folder is reachable, then try again.";
const LOAD_FAILED_MESSAGE =
  "Couldn't open your planner data. Nothing was deleted. Restore from a backup in Settings → Backup, or try restarting the app.";

export function DataProvider({ children }: { children: ReactNode }) {
  const [data, setDataState] = useState<AppData | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [lastError, setLastError] = useState<unknown>(null);
  const timer = useRef<number | undefined>(undefined);
  const [localBackupFailed, setLocalBackupFailed] = useState(false);
  const backupFailed = useRef(false);
  const [undo, setUndo] = useState<Store['undo']>(null);
  const undoRec = useRef<{ before: AppData; after: AppData } | null>(null);
  const undoSeq = useRef(0);

  const [saver] = useState(() =>
    createSaver<AppData>({
      write: async (prev, next) => {
        if (!window.desktop) return localStorage.setItem(LS_KEY, JSON.stringify(toStoredData(next)));
        const error = (await window.desktop.apply(diff(prev, next)))?.backupError ?? null;
        if (error && !backupFailed.current) logProblem('Daily copy not made', error);
        backupFailed.current = Boolean(error);
        setLocalBackupFailed(backupFailed.current);
      },
      onResult: (e) => {
        if (e === null) {
          setSaveError(null);
          return;
        }
        logProblem('Save failed', e);
        setLastError(e);
        setSaveError(SAVE_FAILED_MESSAGE);
        trackError('save_failed');
      },
    }),
  );

  useEffect(() => {
    const load = async (): Promise<AppData> => {
      if (window.desktop) {
        const raw = await window.desktop.load();
        if (raw) {
          const d = normalizeData(raw);
          // Older record shapes are converted on load; write them back once so the database holds the new shape.
          if (needsMigration(raw)) await window.desktop.replaceAll(toStoredData(d), 'upgrade');
          return d;
        }
        // First run: write the defaults so the database is never empty.
        const fresh = emptyData();
        await window.desktop.replaceAll(toStoredData(fresh), 'upgrade');
        return fresh;
      }
      const text = localStorage.getItem(LS_KEY);
      return text ? normalizeData(JSON.parse(text)) : emptyData();
    };
    load()
      .then((d) => {
        saver.opened(d);
        setDataState(d);
      })
      .catch((e) => {
        logProblem('Load failed', e);
        setLastError(e);
        setSaveError(LOAD_FAILED_MESSAGE);
        setLoadFailed(true);
        trackError('load_failed');
        const fallback = emptyData();
        saver.openFailed(fallback);
        setDataState(fallback);
      });
  }, [saver]);

  const flush = useCallback((): Promise<boolean> => {
    window.clearTimeout(timer.current);
    return saver.flush();
  }, [saver]);

  const flushSoon = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
  }, [flush]);

  useEffect(() => {
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, [flush]);

  // Closing the window waits for this, and asks the user before dropping anything that couldn't be saved.
  useEffect(
    () =>
      window.desktop?.onBeforeClose?.(() => {
        commitFocusedField();
        return flush();
      }),
    [flush],
  );

  const setData = useCallback(
    (fn: (d: AppData) => AppData, undoLabel?: string) => {
      // Include earlier edits in the same event, even before React renders them.
      const prev = saver.latest();
      if (!prev || saver.replacing()) return false;
      const next = fn(prev);
      if (next === prev) return false;
      if (!saver.edited(next)) return false;
      setDataState(next);
      flushSoon();
      if (undoLabel) {
        undoRec.current = { before: prev, after: next };
        setUndo({ label: undoLabel, id: ++undoSeq.current });
      }
      return true;
    },
    [saver, flushSoon],
  );

  const dismissUndo = useCallback(() => {
    undoRec.current = null;
    setUndo(null);
  }, []);

  const runUndo = useCallback(() => {
    const rec = undoRec.current;
    dismissUndo();
    if (!rec) return;
    setData((d) => applyUndo(d, rec.before, rec.after, COLLECTIONS));
  }, [setData, dismissUndo]);

  const replaceAll = useCallback(
    async (all: AppData, reason: ReplaceReason): Promise<string | null> => {
      // Let a field that is still being typed in land first; after this call edits are refused until it settles.
      commitFocusedField();
      window.clearTimeout(timer.current);
      try {
        const recovery = await saver.replace(all, async () => {
          if (window.desktop) return (await window.desktop.replaceAll(toStoredData(all), reason))?.recovery ?? null;
          localStorage.setItem(LS_KEY, JSON.stringify(toStoredData(all)));
          return null;
        });
        setDataState(saver.latest());
        setLoadFailed(false);
        dismissUndo();
        return recovery;
      } catch (e) {
        // Edits made before the call lost their timer above.
        if (saver.pending()) flushSoon();
        throw e;
      }
    },
    [saver, flushSoon, dismissUndo],
  );

  const store = useMemo<Store | null>(() => {
    if (!data) return null;
    return {
      data,
      setData,
      saveError,
      lastError,
      loadFailed,
      replaceAll,
      flushNow: flush,
      localBackupFailed,
      undo,
      runUndo,
      dismissUndo,
      setSettings: (fn) => setData((d) => ({ ...d, settings: fn(d.settings) })),
      add: (key, rec) => {
        setData((d) => ({ ...d, [key]: [...(d[key] as unknown[]), rec] }));
        track('feature', 'record_added', key);
      },
      patch: (key, id, p) =>
        setData((d) => ({
          ...d,
          [key]: (d[key] as { id: string }[]).map((r) => (r.id === id ? { ...r, ...p } : r)),
        })),
      remove: (key, id, undoLabel) =>
        setData((d) => ({ ...d, [key]: (d[key] as { id: string }[]).filter((r) => r.id !== id) }), undoLabel),
    };
  }, [data, setData, saveError, lastError, loadFailed, replaceAll, flush, localBackupFailed, undo, runUndo, dismissUndo]);

  const [splashDone, setSplashDone] = useState(false);
  useEffect(() => {
    if (!store || splashDone) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setSplashDone(true);
      return;
    }
    const t = window.setTimeout(() => setSplashDone(true), 240);
    return () => window.clearTimeout(t);
  }, [store, splashDone]);

  if (!store) return <Splash />;
  return (
    <Ctx.Provider value={store}>
      {children}
      {!splashDone && <Splash leaving />}
    </Ctx.Provider>
  );
}
