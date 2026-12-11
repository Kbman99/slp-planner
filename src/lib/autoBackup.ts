export const RETRY_MS = 10 * 60 * 1000;

export interface BackupDesktop {
  backupStatus(folder: string): Promise<{ ok: boolean; hasToday?: boolean }>;
  writeBackup(folder: string, json: string): Promise<unknown>;
}

export interface BackupState {
  desktop: BackupDesktop | undefined;
  folder: string | undefined;
  loadFailed: boolean;
  /** Serialised lazily so a retry always writes what is current. */
  getJson: () => string;
  day: string;
}

export interface BackupRunnerDeps {
  getState: () => BackupState;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

/** Once-a-day backup with a timed retry when the folder is unavailable or a write fails. */
export function createBackupRunner(deps: BackupRunnerDeps) {
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  let doneKey = '';
  let lastTry = 0;
  let busy = false;
  let timer: unknown = null;
  let generation = 0;

  function cancel() {
    if (timer !== null) clearTimer(timer);
    timer = null;
  }

  function schedule() {
    cancel();
    timer = setTimer(() => {
      timer = null;
      run(true);
    }, RETRY_MS);
  }

  function run(force: boolean) {
    const s = deps.getState();
    if (!s.desktop || s.loadFailed || !s.folder || doneKey === `${s.folder}|${s.day}` || busy) return;
    if (!force && lastTry && now() - lastTry < RETRY_MS) return;
    const { desktop, folder, day } = s;
    const gen = generation;
    busy = true;
    lastTry = now();
    desktop
      .backupStatus(folder)
      .then(async (st) => {
        if (!st.ok) return false;
        // Re-read: the data may have changed (or failed to load) while we waited.
        const cur = deps.getState();
        if (gen !== generation || cur.loadFailed || cur.folder !== folder) return false;
        if (!st.hasToday) await desktop.writeBackup(folder, cur.getJson());
        return true;
      })
      .catch(() => false)
      .then((ok) => {
        if (gen !== generation) return;
        if (ok) {
          doneKey = `${folder}|${day}`;
          lastTry = 0;
          cancel();
        } else {
          schedule();
        }
      })
      .finally(() => {
        if (gen === generation) busy = false;
      });
  }

  return {
    /** Data/state changed: try (throttled). */
    poke: () => run(false),
    /** A different folder was chosen: drop pending work and try right away. */
    folderChanged() {
      generation++;
      busy = false;
      lastTry = 0;
      cancel();
      run(false);
    },
    dispose() {
      generation++;
      cancel();
    },
  };
}
