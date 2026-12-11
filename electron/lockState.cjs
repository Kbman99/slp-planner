const fs = require('node:fs');
const { removeLocalCopies } = require('./localBackups.cjs');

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
  if (!db.lockState()?.cleanupPending) return;
  db.vacuum();
  removeLocalCopies(backupDir);
  fs.rmSync(legacyFile, { force: true });
  db.finishLockCleanup();
  db.backupDaily(backupDir);
}

module.exports = { readLockRecord, finishLockMaintenance };
