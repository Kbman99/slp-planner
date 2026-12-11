const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { writeFileAtomic } = require('./atomicFile.cjs');
const { localDate } = require('./dates.cjs');

const FOLDER_BACKUP_KEEP = 30;
const backupPrefix = (id) => `slp-planner-backup-${id}-`;
const backupName = (id, day) => `${backupPrefix(id)}${day}.json`;
const DATED_FILENAME = /^\d{4}-\d{2}-\d{2}\.json$/;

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
      writeFileAtomic(path.join(folder, name), seal(text));
      const files = list(folder, id);
      for (const old of files.slice(0, Math.max(0, files.length - FOLDER_BACKUP_KEEP))) {
        fs.rmSync(path.join(folder, old), { force: true });
      }
      return { name, time: Date.now() };
    },
  };
}

module.exports = { createFolderBackups };
