import { useEffect, useRef } from 'react';
import { useStore } from '../lib/store';
import { todayISO } from '../lib/dates';

const RETRY_MS = 10 * 60 * 1000;

/**
 * Writes one JSON backup per day into settings.backupFolder (desktop only).
 * Runs on startup and after changes; a missing folder (e.g. Google Drive not running) is retried every 10 minutes.
 */
export function AutoBackup() {
  const { data, loadFailed } = useStore();
  const doneDay = useRef('');
  const lastTry = useRef(0);
  const busy = useRef(false);
  const folder = data.settings.backupFolder;

  // A newly chosen folder is tried right away.
  useEffect(() => {
    lastTry.current = 0;
  }, [folder]);

  useEffect(() => {
    const desktop = window.desktop;
    const day = todayISO();
    // When the saved data couldn't be opened, what is on screen is an empty stand-in: never back that up.
    if (!desktop || loadFailed || !folder || doneDay.current === `${folder}|${day}` || busy.current) return;
    if (Date.now() - lastTry.current < RETRY_MS && lastTry.current) return;
    busy.current = true;
    lastTry.current = Date.now();
    desktop
      .backupStatus(folder)
      .then(async (st) => {
        if (!st.ok) return;
        if (!st.hasToday) await desktop.writeBackup(folder, JSON.stringify(data));
        doneDay.current = `${folder}|${day}`;
        lastTry.current = 0;
      })
      .catch(() => undefined)
      .finally(() => {
        busy.current = false;
      });
  }, [data, folder, loadFailed]);

  return null;
}
