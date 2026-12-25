// Restoring, locking, exporting and closing in the real app, when saving or copying goes wrong. Invented students only.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { openLock } from '../electron/crypto.cjs';
import { open } from '../electron/db.cjs';
import { electronSkip, runElectron } from './electronRunner.mjs';
import { createTestLoader } from './viteLoader.mjs';

async function fixture(dir) {
  const loader = await createTestLoader();
  try {
    const { defaults } = await loader.loadLibs(['defaults']);
    const planner = (count) => {
      const data = defaults.emptyData();
      data.settings.tutorialSeen = true;
      data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
      for (let i = 0; i < count; i++) data.students.push({ ...defaults.newStudent(), id: `s${i}`, firstName: `Kid${i}`, lastName: 'Sample' });
      return data;
    };
    const db = open(path.join(dir, 'data', 'slp-planner.db'));
    db.replaceAll(defaults.emptyData());
    await writeFile(path.join(dir, 'upgrade.json'), JSON.stringify(planner(3)));
    db.close();
    await writeFile(path.join(dir, 'data', 'telemetry.json'), JSON.stringify({ consent: false, consentVersion: 99 }));
    await writeFile(path.join(dir, 'backup.json'), JSON.stringify(planner(1)));
  } finally {
    await loader.close();
  }
}

test('Edits and the current planner survive failed saves, wrong files, locking and closing', {
  timeout: 120_000,
  skip: electronSkip,
}, async (t) => {
  const { dir } = await runElectron(t, 'dataSafety', {
    envVar: 'SLP_SAFETY_TEST_DIR',
    prefix: 'slp-data-safety-',
    setup: fixture,
    match: /quitting straight after typing saves first/,
  });

  const db = open(path.join(dir, 'data', 'slp-planner.db'));
  try {
    db.setCodec(openLock(db.lockState().record, 'synthetic password'));
    assert.equal(db.load().settings.userName, 'Last edit');
  } finally {
    db.close();
  }
});
