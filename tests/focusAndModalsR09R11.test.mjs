// Live Electron behavioral tests for R09-04/05/06 and R11-03/06:
// AvailabilityBrushes, FormDrawer, Sidebar, and WelcomeTour focus/selection/pointer/keyboard behavior.
import { test } from 'node:test';
import { electronSkip, runElectron } from './electronRunner.mjs';
import { createTestLoader } from './viteLoader.mjs';

test('AvailabilityBrushes, FormDrawer, Sidebar, and WelcomeTour live Electron focus/selection checks (R09-04/05/06, R11-03/06)', {
  timeout: 120_000,
  skip: electronSkip,
}, async (t) => {
  const loader = await createTestLoader();
  let data;
  try {
    const defaults = await loader.loadLib('defaults');
    // Fresh empty data so WelcomeIntro renders automatically on first launch (R11-06).
    data = defaults.emptyData();
    data.settings.lockOfferSeen = true;
  } finally {
    await loader.close();
  }

  await runElectron(t, 'focusAndModalsR09R11', { envVar: 'SLP_R09R11_TEST_DIR', prefix: 'slp-r09r11-', data });
});
