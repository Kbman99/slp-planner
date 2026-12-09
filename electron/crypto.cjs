// Password-based encryption for the app lock: scrypt key derivation + AES-256-GCM.
// Encrypted text looks like "e1:<base64 iv|tag|ciphertext>".

const crypto = require('node:crypto');

const PREFIX = 'e1:';
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const CHECK_TEXT = 'slp-planner-lock-check';

function deriveKey(password, salt) {
  return crypto.scryptSync(String(password).normalize('NFKC'), salt, 32, SCRYPT);
}

function makeCodec(key) {
  return {
    isEncrypted: (text) => typeof text === 'string' && text.startsWith(PREFIX),
    encrypt(text) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
    },
    decrypt(text) {
      const raw = Buffer.from(text.slice(PREFIX.length), 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
}

/** New lock record for a password: { v, salt, check } (check proves a later password is right). */
function createLock(password) {
  const salt = crypto.randomBytes(16);
  const codec = makeCodec(deriveKey(password, salt));
  return { record: { v: 1, salt: salt.toString('base64'), check: codec.encrypt(CHECK_TEXT) }, codec };
}

/** Codec for the password, or null when it's wrong. */
function openLock(record, password) {
  const codec = makeCodec(deriveKey(password, Buffer.from(record.salt, 'base64')));
  try {
    return codec.decrypt(record.check) === CHECK_TEXT ? codec : null;
  } catch {
    return null;
  }
}

/** Encrypted backup file: carries its own salt so it can be restored on any computer with the password. */
function sealBackup(record, codec, text) {
  return JSON.stringify({ slpPlanner: 'encrypted-backup', v: 1, salt: record.salt, check: record.check, data: codec.encrypt(text) });
}

/** Plain JSON text of an encrypted backup, or null when the password is wrong. */
function openBackup(sealedText, password) {
  const env = JSON.parse(sealedText);
  const codec = openLock(env, password);
  return codec ? codec.decrypt(env.data) : null;
}

module.exports = { createLock, openLock, sealBackup, openBackup };
