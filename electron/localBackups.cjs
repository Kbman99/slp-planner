// The app's own copies in <data folder>/backups:
//   slp-<date>.db                          before the first change of each day
//   slp-before-<reason>-<date-time>.json   before everything is replaced (restore, import, erase)
// The .json ones open with Settings > Restore from backup. The newest 30 of each kind are kept.
// Turning the app lock on or off, or changing its password, replaces all of them with one new copy (lockState.cjs).

const fs = require('node:fs');
const path = require('node:path');
const { localDate } = require('./dates.cjs');
const { replaceFileAtomic, writeFileAtomic } = require('./atomicFile.cjs');

const KEEP = 30;
const DAILY = /^slp-(\d{4}-\d{2}-\d{2})\.db$/;
const RECOVERY = /^slp-before-[a-z]+-(\d{4}-\d{2}-\d{2}-\d{9}(?:-\d+)?)\.(?:json|db)$/;
/** Everything above, plus anything an interrupted copy left. Never matches slp-planner-backup-*.json, the user's own files. */
const LOCAL_COPY = /^slp-(?:.*\.db|before-.*\.json)(?:\.tmp)?$/;
const REASONS = ['restore', 'import', 'erase', 'upgrade'];

/** A whole SQLite file: the size its own header says it should be. */
function isCompleteDatabase(file) {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size < 100) return false;
  const head = Buffer.alloc(100);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, head, 0, 100, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (head.toString('latin1', 0, 16) !== 'SQLite format 3\0') return false;
  const pageSize = head.readUInt16BE(16) === 1 ? 65536 : head.readUInt16BE(16);
  return stat.size === pageSize * head.readUInt32BE(28);
}

function copyDatabase(db, target) {
  replaceFileAtomic(target, (tmp) => {
    db.vacuumInto(tmp);
    if (!isCompleteDatabase(tmp)) throw new Error('The database copy is incomplete.');
  });
}

/** Drop the oldest copies of one kind. The new copy is already safe, so a file that can't be removed is left for next time. */
function keepNewest(dir, pattern) {
  try {
    const old = fs
      .readdirSync(dir)
      .filter((f) => pattern.test(f))
      .sort((a, b) => (pattern.exec(a)[1] < pattern.exec(b)[1] ? -1 : 1));
    for (const f of old.slice(0, Math.max(0, old.length - KEEP))) fs.rmSync(path.join(dir, f));
  } catch {
    // Tried again with the next copy.
  }
}

/** Copy the database once a day. Today's file only counts when it is complete. */
function backupDaily(db, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `slp-${localDate()}.db`);
  if (isCompleteDatabase(target)) return;
  copyDatabase(db, target);
  keepNewest(dir, DAILY);
}

function stamp(now = new Date()) {
  const pad = (n, size = 2) => String(n).padStart(size, '0');
  return `${localDate(now)}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${pad(now.getMilliseconds(), 3)}`;
}

/** Copy the planner as it is right now into a file of its own, and return the file's name. Throws when it can't. */
function writeRecoveryPoint(db, dir, reason, seal) {
  fs.mkdirSync(dir, { recursive: true });
  const base = `slp-before-${reason}-${stamp()}`;
  let name = base;
  for (let n = 1; ['json', 'db'].some((ext) => fs.existsSync(path.join(dir, `${name}.${ext}`))); n++) name = `${base}-${n}`;
  let all;
  try {
    all = db.load();
  } catch {
    // Some records can't be read, which may be why a backup is being restored. Keep an exact copy instead.
  }
  if (all) {
    name += '.json';
    writeFileAtomic(path.join(dir, name), seal(JSON.stringify({ version: 1, ...all })));
  } else {
    name += '.db';
    copyDatabase(db, path.join(dir, name));
  }
  keepNewest(dir, RECOVERY);
  return name;
}

/** Remove every local copy: after a lock change they are unprotected, or still open with the old password. */
function removeLocalCopies(dir) {
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir)) if (LOCAL_COPY.test(f)) fs.rmSync(path.join(dir, f));
}

module.exports = { REASONS, backupDaily, writeRecoveryPoint, removeLocalCopies, isCompleteDatabase };
