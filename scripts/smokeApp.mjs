// node scripts/smokeApp.mjs <packaged app executable>
// Starts the packaged app on an empty data folder with no network, checks that it finishes starting
// and stays up, then quits it. The build workflow runs this on the Mac app before uploading it.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const START_MS = 60_000;
const SETTLE_MS = 5_000;
const QUIT_MS = 30_000;

const dir = mkdtempSync(path.join(os.tmpdir(), 'slp-smoke-'));
const env = { ...process.env, SLP_DATA_DIR: dir, SLP_API_URL: 'http://127.0.0.1:9' };
delete env.ELECTRON_RUN_AS_NODE;
// Extra arguments let a Linux container pass --no-sandbox.
const [executable, ...extra] = process.argv.slice(2);
// The resolver rule makes every host lookup fail, including the update check.
const child = spawn(executable, ['--host-resolver-rules=MAP * ~NOTFOUND', ...extra], { env, stdio: 'inherit' });
let ended = null;
const exit = new Promise((resolve) => {
  child.on('error', (err) => resolve((ended = String(err))));
  child.on('exit', (code, signal) => resolve((ended = signal ?? code)));
});

try {
  // telemetry.start() writes this last, after the database opened and the window was created.
  // A failed start shows an error dialog and stays running, so being alive isn't enough.
  const started = path.join(dir, 'telemetry.json');
  for (const end = Date.now() + START_MS; !existsSync(started); await delay(250)) {
    if (ended !== null) throw new Error(`The app exited while starting (${ended}).`);
    if (Date.now() > end) throw new Error('The app did not finish starting.');
  }
  await Promise.race([exit, delay(SETTLE_MS)]);
  if (ended !== null) throw new Error(`The app exited right after starting (${ended}).`);
  const errors = path.join(dir, 'error-log.json');
  const log = existsSync(errors) ? readFileSync(errors, 'utf8') : '';
  if (log) console.log(log);
  if (log.includes('Window crashed')) throw new Error('The app window crashed.');

  child.kill('SIGTERM');
  await Promise.race([exit, delay(QUIT_MS, undefined, { ref: false })]);
  if (ended === null) throw new Error('The app did not quit.');
  if (ended !== 0 && ended !== 'SIGTERM') throw new Error(`The app did not quit cleanly (${ended}).`);
  console.log('The packaged app started and quit cleanly.');
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  if (ended === null) child.kill('SIGKILL');
  await Promise.race([exit, delay(5_000, undefined, { ref: false })]);
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
