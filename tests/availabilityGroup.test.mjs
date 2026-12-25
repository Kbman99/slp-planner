// Drives Availability in an invisible Electron window with invented data: finding students, picking a group across
// filters, planning it, and closing the plan drawer with and without changes.
// Everything lives in a temp folder, the desktop bridge is a stand-in, and web requests are blocked.
import { test } from 'node:test';
import { loadTestData } from '../scripts/testData.mjs';
import { electronSkip, runElectron } from './electronRunner.mjs';

test('Availability finds students, keeps a picked group and guards unsaved plans', {
  timeout: 120_000,
  skip: electronSkip,
}, async (t) => {
  const data = await loadTestData();
  // Every weekday is open, whatever day the test runs.
  Object.assign(data.settings.tracker, { noSchoolWeeks: [], noSchoolDays: [], firstMonday: '2020-01-06', lastDay: '2099-12-31' });
  await runElectron(t, 'availabilityGroup', { envVar: 'SLP_AVAILABILITY_TEST_DIR', prefix: 'slp-availability-', data });
});
