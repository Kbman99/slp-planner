// Drives the built app in an invisible Electron window with invented data, to check what only a browser can show: which
// dialog is on top, where focus goes, what Esc and page shortcuts reach, and when preview PDFs are let go.
// Everything lives in a temp folder, the desktop bridge is a stand-in, and web requests are blocked.
import { test } from 'node:test';
import { loadTestData } from '../scripts/testData.mjs';
import { electronSkip, runElectron } from './electronRunner.mjs';

test('reports, the usage question, dismissals and print previews behave as native modals', {
  timeout: 120_000,
  skip: electronSkip,
}, async (t) => {
  await runElectron(t, 'nativeModals', { envVar: 'SLP_MODAL_TEST_DIR', prefix: 'slp-native-modals-', data: await loadTestData() });
});
