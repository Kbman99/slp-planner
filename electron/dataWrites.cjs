const { REASONS, backupDaily, writeRecoveryPoint } = require('./localBackups.cjs');

/**
 * Save edits. The daily copy comes first so it holds the day's starting point, but a problem making it never
 * stops the save: it is reported on its own and tried again with the next save.
 */
function applyEdits(db, backupDir, ops) {
  let backupError = null;
  try {
    backupDaily(db, backupDir);
  } catch (e) {
    backupError = String(e?.message ?? e);
  }
  db.apply(ops);
  return { backupError };
}

/**
 * Replace the whole planner, only after a copy of what is there now is safely written (a new planner has nothing to copy).
 * The replacement is one transaction, so on any error the current data is unchanged.
 */
function replaceEverything(db, backupDir, all, reason, seal) {
  if (!REASONS.includes(reason)) throw new Error(`Unknown replace reason ${reason}`);
  db.checkAll(all);
  let recovery = null;
  if (db.hasRecords()) {
    try {
      recovery = writeRecoveryPoint(db, backupDir, reason, seal);
    } catch (e) {
      throw new Error(`RECOVERY_COPY_FAILED: ${e?.message ?? e}`);
    }
  }
  db.replaceAll(all);
  return { recovery };
}

module.exports = { applyEdits, replaceEverything };
