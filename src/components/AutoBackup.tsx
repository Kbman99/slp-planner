import { useEffect, useRef } from 'react';
import { useStore } from '../lib/store';
import { todayISO } from '../lib/dates';
import { createBackupRunner, type BackupState } from '../lib/autoBackup';
import { backupText } from '../lib/backupFile';

/**
 * Writes one JSON backup per day into settings.backupFolder (desktop only).
 * Runs on startup and after changes; a missing folder (e.g. Google Drive not running) or a failed write is
 * retried every 10 minutes by a timer, even when the planner is idle.
 */
export function AutoBackup() {
  const { data, loadFailed } = useStore();
  const folder = data.settings.backupFolder;
  const latest = useRef<BackupState | undefined>(undefined);
  latest.current = {
    desktop: window.desktop,
    folder,
    loadFailed,
    getJson: () => backupText(data),
    day: todayISO(),
  };
  const runner = useRef<ReturnType<typeof createBackupRunner> | undefined>(undefined);
  if (!runner.current) {
    runner.current = createBackupRunner({
      // The day is re-read so a retry after midnight backs up the new day.
      getState: () => ({ ...latest.current!, day: todayISO() }),
    });
  }

  useEffect(() => () => runner.current?.dispose(), []);

  // A newly chosen folder is tried right away.
  useEffect(() => {
    runner.current?.folderChanged();
  }, [folder]);

  useEffect(() => {
    runner.current?.poke();
  }, [data, folder, loadFailed]);

  return null;
}
