import type { Dialogs } from './Dialog';

export const REPORT_NOTICE = 'Student details may appear here. Keep copies in district-approved places and dispose of them when done.';
export const CALENDAR_NOTICE = 'This file includes student names. Use only a district-approved calendar and delete the file after importing.';

const notices = {
  pdf: ['Save PDF?', 'Save PDF', REPORT_NOTICE],
  csv: ['Save spreadsheet?', 'Save spreadsheet', 'This file may include student names and other details. Store it only in district-approved places and delete it when done.'],
  print: ['Print this report?', 'Print', REPORT_NOTICE],
  backup: ['Save an unencrypted backup?', 'Export backup', 'This backup will be unencrypted. Store it only in a district-approved place. To encrypt future backups, turn on App lock in Settings.'],
};

/** Keep opt-outs on this device, separate from the planner and its portable backups. */
export async function confirmExport(confirm: Dialogs['confirm'], kind: keyof typeof notices) {
  const key = `slp.hideExportNotice.${kind}`;
  try {
    if (localStorage.getItem(key) === 'yes') return true;
  } catch { /* Show the notice when storage is unavailable. */ }

  const [title, confirmLabel, message] = notices[kind];
  let hide = false;
  const ok = await confirm({
    title,
    confirmLabel,
    message: (
      <>
        {message}
        <label style={{ marginTop: 12 }}>
          <input type="checkbox" onChange={(event) => { hide = event.target.checked; }} />
          Don’t show again
        </label>
      </>
    ),
  });
  if (ok && hide) {
    try { localStorage.setItem(key, 'yes'); } catch { /* The export can still proceed. */ }
  }
  return ok;
}
