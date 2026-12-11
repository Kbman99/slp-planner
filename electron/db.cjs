// SQLite persistence (Node's built-in node:sqlite, bundled with Electron).
// Each collection is a table of JSON documents kept in display order; settings-like
// singletons (settings, progressReports) live in the `kv` table.

const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const localBackups = require('./localBackups.cjs');

const COLLECTIONS = [
  'students',
  'iepMeetings',
  'caseloadEvals',
  'initialEvals',
  'dismissals',
  'caregiverContacts',
  'staff',
  'staffContacts',
  'goals',
  'sessionLogs',
  'ageCalc',
  'availabilityCategories',
  'availability',
  'plannedSessions',
  'sessionDrafts',
];
const KV_KEYS = ['settings', 'progressReports'];
const LOCK_BACKUP_PENDING = 2;

function open(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, data TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS app_lock (id INTEGER PRIMARY KEY CHECK (id = 1), record TEXT NOT NULL, cleanup_pending INTEGER NOT NULL)');
  for (const c of COLLECTIONS) {
    db.exec(`CREATE TABLE IF NOT EXISTS "${c}" (id TEXT PRIMARY KEY, pos INTEGER NOT NULL, data TEXT NOT NULL)`);
  }
  const stmts = {};
  for (const c of COLLECTIONS) {
    stmts[c] = {
      all: db.prepare(`SELECT data FROM "${c}" ORDER BY pos`),
      upsert: db.prepare(
        `INSERT INTO "${c}" (id, pos, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET pos = excluded.pos, data = excluded.data`,
      ),
      del: db.prepare(`DELETE FROM "${c}" WHERE id = ?`),
      clear: db.prepare(`DELETE FROM "${c}"`),
    };
  }
  const kvGet = db.prepare('SELECT key, data FROM kv');
  const kvDelete = db.prepare('DELETE FROM kv WHERE key = ?');
  const kvPut = db.prepare(
    'INSERT INTO kv (key, data) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data',
  );

  function tx(fn) {
    db.exec('BEGIN');
    try {
      fn();
      db.exec('COMMIT');
    } catch (e) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw e;
    }
  }

  const checkCollection = (c) => {
    if (!COLLECTIONS.includes(c)) throw new Error(`Unknown collection ${c}`);
  };
  const checkKv = (k) => {
    if (!KV_KEYS.includes(k)) throw new Error(`Unknown key ${k}`);
  };

  // Optional at-rest encryption of the JSON documents (see crypto.cjs). Plain rows still read fine,
  // so turning encryption on/off is a load + replaceAll.
  let codec = null;
  const enc = (text) => (codec ? codec.encrypt(text) : text);
  const dec = (text) => {
    if (!codec || !codec.isEncrypted(text)) {
      if (text.startsWith('e1:')) throw new Error('LOCKED');
      return text;
    }
    return codec.decrypt(text);
  };

  function writeAll(all, encode) {
    for (const c of COLLECTIONS) {
      stmts[c].clear.run();
      (all[c] ?? []).forEach((rec, i) => stmts[c].upsert.run(rec.id, i, encode(JSON.stringify(rec))));
    }
    for (const k of KV_KEYS) {
      if (all[k] === undefined) kvDelete.run(k);
      else kvPut.run(k, encode(JSON.stringify(all[k])));
    }
  }

  return {
    /** Set the encryption codec ({ encrypt, decrypt, isEncrypted }) or null for plain text. */
    setCodec(c) {
      codec = c;
    },

    /** Whole dataset as a plain object, or null when the database is empty (first run). */
    load() {
      const out = {};
      let any = false;
      for (const { key, data } of kvGet.all()) {
        out[key] = JSON.parse(dec(data));
        any = true;
      }
      for (const c of COLLECTIONS) {
        out[c] = stmts[c].all.all().map((r) => JSON.parse(dec(r.data)));
        if (out[c].length) any = true;
      }
      return any ? out : null;
    },

    /** ops: { upserts: [{c, id, pos, data}], deletes: [{c, id}], kv: [{key, data}] } with data as JSON text. */
    apply(ops) {
      tx(() => {
        for (const d of ops.deletes) {
          checkCollection(d.c);
          stmts[d.c].del.run(d.id);
        }
        for (const u of ops.upserts) {
          checkCollection(u.c);
          stmts[u.c].upsert.run(u.id, u.pos, enc(u.data));
        }
        for (const k of ops.kv) {
          checkKv(k.key);
          kvPut.run(k.key, enc(k.data));
        }
      });
    },

    /** False until something has been saved (a new planner). Works while locked, and when records can't be read. */
    hasRecords: () =>
      ['kv', ...COLLECTIONS].some((t) => db.prepare(`SELECT EXISTS (SELECT 1 FROM "${t}") AS found`).get().found === 1),

    /** Refuse anything but a whole dataset, before replaceAll() clears the current one. */
    checkAll(all) {
      const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
      const ok =
        isObject(all) &&
        KV_KEYS.every((k) => isObject(all[k])) &&
        COLLECTIONS.every((c) => Array.isArray(all[c]) && all[c].every((r) => isObject(r) && typeof r.id === 'string' && r.id));
      if (!ok) throw new Error('INVALID_DATA: not a complete planner');
    },

    /** Replace everything (restore from a JSON backup / spreadsheet import). */
    replaceAll(all) {
      tx(() => writeAll(all, enc));
    },

    /** Undefined means this database still uses the legacy lock.json, if one exists. */
    lockState() {
      const row = db.prepare('SELECT record, cleanup_pending FROM app_lock WHERE id = 1').get();
      if (!row) return;
      return {
        record: JSON.parse(row.record),
        cleanupPending: Boolean(row.cleanup_pending),
        oldCopiesRemoved: row.cleanup_pending === LOCK_BACKUP_PENDING,
      };
    },

    /** Commit the verifier and all rewritten records together, using the new codec only after COMMIT. */
    rewriteLock(all, record, nextCodec) {
      tx(() => {
        writeAll(all, (text) => nextCodec ? nextCodec.encrypt(text) : text);
        db.prepare(`INSERT INTO app_lock (id, record, cleanup_pending) VALUES (1, ?, 1)
          ON CONFLICT(id) DO UPDATE SET record = excluded.record, cleanup_pending = 1`).run(JSON.stringify(record));
      });
      codec = nextCodec;
    },

    markOldLockCopiesRemoved() {
      db.prepare('UPDATE app_lock SET cleanup_pending = ? WHERE id = 1').run(LOCK_BACKUP_PENDING);
    },

    finishLockCleanup() {
      db.exec('UPDATE app_lock SET cleanup_pending = 0 WHERE id = 1');
    },

    /** First write of each day snapshots the database into backupDir (keeps the newest 30). */
    backupDaily(backupDir) {
      localBackups.backupDaily(this, backupDir);
    },

    /** Write a compact copy of the whole database, encrypted rows as they are, to a file that doesn't exist yet. */
    vacuumInto(file) {
      db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    },

    /** Rewrite the file so no old (e.g. unencrypted) page contents remain. */
    vacuum() {
      db.exec('VACUUM');
      // Empty the write-ahead log too, or it would keep copies of the old pages.
      if (db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy) throw new Error('App lock database cleanup is busy.');
    },

    close: () => db.close(),
  };
}

module.exports = { open, COLLECTIONS, KV_KEYS };
