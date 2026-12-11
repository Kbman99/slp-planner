const fs = require('node:fs');

/** Flush a finished file to the disk, so the rename that follows can't publish one that is still partly in memory. */
function syncFile(file) {
  const fd = fs.openSync(file, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** `write` fills a temporary file beside `file`, which only takes the real name once it is complete. */
function replaceFileAtomic(file, write) {
  const tmp = `${file}.tmp`;
  fs.rmSync(tmp, { force: true });
  try {
    write(tmp);
    syncFile(tmp);
    fs.renameSync(tmp, file);
  } catch (e) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // The first error is the one worth reporting.
    }
    throw e;
  }
}

const writeFileAtomic = (file, content) => replaceFileAtomic(file, (tmp) => fs.writeFileSync(tmp, content));

module.exports = { replaceFileAtomic, writeFileAtomic };
