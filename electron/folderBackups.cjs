const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { writeFileAtomic } = require('./atomicFile.cjs');
const { localDate } = require('./dates.cjs');

const FOLDER_BACKUP_KEEP = 30;
const backupPrefix = (id) => `slp-planner-backup-${id}-`;
const backupName = (id, day) => `${backupPrefix(id)}${day}.json`;
const DATED_FILENAME = /^\d{4}-\d{2}-\d{2}\.json$/;
const LEGACY_BACKUP_FILENAME = /^slp-planner-backup-\d{4}-\d{2}-\d{2}\.json$/;

/** True for a backup written with the app lock on (see crypto.cjs sealBackup). */
function isSealed(text) {
  try {
    const raw = JSON.parse(text);
    return !!raw && typeof raw === 'object' && raw.slpPlanner === 'encrypted-backup';
  } catch {
    return false;
  }
}

function loadPlannerId(dataDir) {
  const file = path.join(dataDir, 'folder-backup-id');
  try {
    const id = fs.readFileSync(file, 'utf8');
    if (!/^[a-f0-9]{24}$/.test(id)) throw new Error('Invalid folder backup ID');
    return id;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const id = randomBytes(12).toString('hex');
  writeFileAtomic(file, id);
  return id;
}

function plannerBackups(entries, id) {
  const prefix = backupPrefix(id);
  return entries
    .filter((entry) => entry.isFile() && entry.name.startsWith(prefix) && DATED_FILENAME.test(entry.name.slice(prefix.length)))
    .map((entry) => entry.name)
    .sort();
}

function legacyBackups(entries) {
  return entries
    .filter((entry) => entry.isFile() && LEGACY_BACKUP_FILENAME.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function createFolderBackups(dataDir, seal) {
  // Electron holds the single-instance lock for this data directory before using this ID.
  let storedId;
  const plannerId = () => (storedId ??= loadPlannerId(dataDir));
  const list = (folder, id) => plannerBackups(fs.readdirSync(folder, { withFileTypes: true }), id);

  return {
    status(folder, day = localDate()) {
      if (!folder || !fs.existsSync(folder)) return { ok: false, hasToday: false, latest: null };
      const id = plannerId();
      const files = list(folder, id);
      const last = files.at(-1);
      return {
        ok: true,
        hasToday: files.includes(backupName(id, day)),
        latest: last ? { name: last, time: fs.statSync(path.join(folder, last)).mtimeMs } : null,
      };
    },

    write(folder, text, day = localDate()) {
      if (!folder || !fs.existsSync(folder)) throw new Error(`Backup folder not found: ${folder}`);
      const id = plannerId();
      const name = backupName(id, day);
      const sealed = seal(text);
      writeFileAtomic(path.join(folder, name), sealed);
      // With the lock on, older plain backups (e.g. the folder was offline when the lock was turned on) are encrypted too.
      // Skip scanning unowned legacy files here because routine writes discard reseal counts.
      if (isSealed(sealed)) this.reseal(folder, () => null, { checkLegacy: false });
      const files = list(folder, id);
      for (const old of files.slice(0, Math.max(0, files.length - FOLDER_BACKUP_KEEP))) {
        fs.rmSync(path.join(folder, old), { force: true });
      }
      return { name, time: Date.now() };
    },

    /**
     * Rewrite this planner's backups in `folder` with the current seal, after the app lock was turned on or its
     * password changed. `open(text)` returns an encrypted backup's plain text, or null when it can't (another
     * password): those files are left as they are and counted as `skipped`. Per-file I/O failures are counted in
     * `failedFiles`, and unowned pre-v1.7 dated backups (`slp-planner-backup-YYYY-MM-DD.json`) that appear unsealed
     * are counted in `legacyUnencrypted` without being modified or deleted. Returns `failed: true` when a configured
     * folder cannot be reached or read. Each rewritten file keeps its date.
     */
    reseal(folder, open = () => null, { checkLegacy = true } = {}) {
      const result = { resealed: 0, skipped: 0, failedFiles: 0, legacyUnencrypted: 0 };
      if (!folder) return result;
      let entries;
      try {
        entries = fs.readdirSync(folder, { withFileTypes: true });
      } catch {
        return { ...result, failed: true };
      }
      for (const name of plannerBackups(entries, plannerId())) {
        const file = path.join(folder, name);
        try {
          const text = fs.readFileSync(file, 'utf8');
          const plain = isSealed(text) ? open(text) : text;
          if (plain === null) {
            result.skipped++;
            continue;
          }
          const { atime, mtime } = fs.statSync(file);
          writeFileAtomic(file, seal(plain));
          try {
            fs.utimesSync(file, atime, mtime);
          } catch {
            // File is already sealed; timestamp preservation is best-effort.
          }
          result.resealed++;
        } catch {
          result.failedFiles++;
        }
      }
      if (checkLegacy) {
        for (const name of legacyBackups(entries)) {
          const file = path.join(folder, name);
          try {
            const text = fs.readFileSync(file, 'utf8');
            if (!isSealed(text)) result.legacyUnencrypted++;
          } catch {
            // Cannot verify encryption state; warn conservatively without modifying the file.
            result.legacyUnencrypted++;
          }
        }
      }
      return result;
    },
  };
}

module.exports = { createFolderBackups, isSealed };
