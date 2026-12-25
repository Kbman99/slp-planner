const fs = require('node:fs');
const { backupDaily, removeLocalCopies } = require('./localBackups.cjs');

function readLockRecord(db, legacyFile) {
  const state = db.lockState();
  if (state) return state.record;
  return fs.existsSync(legacyFile) ? JSON.parse(fs.readFileSync(legacyFile, 'utf8')) : null;
}

/**
 * Retry cleanup after a committed lock change, including on startup after an interruption. Every local copy made
 * before the change goes (daily ones and the ones from before a restore, import or erase) and one new daily copy is
 * made. Files the user exported, and those in their own backup folder, are never touched.
 */
function finishLockMaintenance(db, legacyFile, backupDir) {
  const state = db.lockState();
  if (!state?.cleanupPending) return;
  if (!state.oldCopiesRemoved) {
    db.vacuum();
    removeLocalCopies(backupDir);
    fs.rmSync(legacyFile, { force: true });
    // A retry can now keep any replacement that was published before an interruption.
    db.markOldLockCopiesRemoved();
  }
  backupDaily(db, backupDir);
  db.finishLockCleanup();
}

module.exports = { readLockRecord, finishLockMaintenance };
