// Holds the app lock's record and key while the app runs, and what may be written while it is locked.

const { writeFileAtomic } = require('./atomicFile.cjs');
const lockCrypto = require('./crypto.cjs');

function createLockSession() {
  let record = null;
  let codec = null; // set while unlocked
  let locks = 0;

  const enabled = () => record !== null;
  const isLocked = () => enabled() && !codec;
  const assertUnlocked = () => {
    if (isLocked()) throw new Error('LOCKED');
  };

  return {
    enabled,
    isLocked,
    assertUnlocked,
    record: () => record,
    codec: () => codec,
    set(nextRecord, nextCodec) {
      record = nextRecord;
      codec = nextCodec;
    },
    unlock(nextCodec) {
      codec = nextCodec;
    },
    lock() {
      if (!enabled()) return;
      codec = null;
      locks++;
    },

    /** Backup files are encrypted with the lock password while the lock is on, and never written plain without its key. */
    seal(text) {
      assertUnlocked();
      return enabled() ? lockCrypto.sealBackup(record, codec, text) : text;
    },

    /**
     * Write planner data to a file the user picks. The app can lock itself while the file dialog is open; then
     * nothing is written and this throws LOCKED, even if it has been unlocked again by then.
     */
    async saveToPickedFile(pickFile, makeContent) {
      assertUnlocked();
      const started = locks;
      const check = () => {
        assertUnlocked();
        if (locks !== started) throw new Error('LOCKED');
      };
      const file = await pickFile();
      if (!file) return false;
      check();
      const content = await makeContent();
      check();
      writeFileAtomic(file, content);
      return true;
    },
  };
}

module.exports = { createLockSession };
