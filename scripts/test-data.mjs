// node scripts/test-data.mjs          write .test-data/test-caseload.json (restore it in Settings)
// node scripts/test-data.mjs --open   open the app on fresh test data, in a folder of its own
// Add --edge to either for a timetable with clashes put in on purpose (its own file: edge-caseload.json).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTestData } from './testData.mjs';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, '.test-data');
process.chdir(root);

const edge = process.argv.includes('--edge');
const data = await loadTestData(undefined, { edge });
fs.mkdirSync(out, { recursive: true });
const json = path.join(out, edge ? 'edge-caseload.json' : 'test-caseload.json');
fs.writeFileSync(json, JSON.stringify(data, null, 2), 'utf8');
console.log(`${data.students.length} students, ${data.sessionLogs.length} session logs: ${json}`);

if (process.argv.includes('--open')) {
  // Only this folder is wiped and refilled; the real planner's data is somewhere else entirely.
  const folder = path.join(out, 'app');
  fs.rmSync(folder, { recursive: true, force: true });
  const db = require('../electron/db.cjs').open(path.join(folder, 'slp-planner.db'));
  db.replaceAll(data);
  db.close();
  // Already answered, so the usage question doesn't cover the app every time.
  fs.writeFileSync(path.join(folder, 'telemetry.json'), JSON.stringify({ consent: false, consentVersion: 99 }));
  const app = spawn(require('electron'), ['.'], { stdio: 'inherit', env: { ...process.env, SLP_DATA_DIR: folder } });
  app.on('exit', (code) => process.exit(code ?? 0));
}
