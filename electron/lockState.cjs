const fs = require('node:fs');
const path = require('node:path');

function readLockRecord(db, legacyFile) {
  const state = db.lockState();
  if (state) return state.record;
  return fs.existsSync(legacyFile) ? JSON.parse(fs.readFileSync(legacyFile, 'utf8')) : null;
}

/** Retry cleanup after a committed lock change, including on startup after an interruption. */
function finishLockMaintenance(db, legacyFile, backupDir) {
  if (!db.lockState()?.cleanupPending) return;
  db.vacuum();
  if (fs.existsSync(backupDir)) {
    for (const f of fs.readdirSync(backupDir)) {
      if (/^slp-.*\.db$/.test(f)) fs.rmSync(path.join(backupDir, f));
    }
  }
  fs.rmSync(legacyFile, { force: true });
  db.finishLockCleanup();
  db.backupDaily(backupDir);
}

module.exports = { readLockRecord, finishLockMaintenance };
