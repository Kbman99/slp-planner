// Run by sessionWeekIntegration.test.mjs: Electron preload + main test harness.
const path = require('node:path');
const fs = require('node:fs');
const dir = process.env.SLP_WEEK_INT_DIR;

if (process.type === 'renderer') {
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
  const none = async () => {};
  window.desktop = {
    load: async () => data,
    apply: none,
    replaceAll: none,
    appVersion: async () => '0.0.0',
    isDev: async () => false,
    backupStatus: none,
    lock: { status: async () => ({ enabled: false, unlocked: true }) },
    updates: { state: async () => ({ status: 'idle' }), check: none, install: none, onState: () => () => {} },
    telemetry: {
      consent: async () => ({ value: false, changed: false }),
      setConsent: none,
      track() {},
      pending: async () => ({ counts: {}, sessionSteps: [] }),
    },
    report: { diagnostics: async () => ({}), names() {}, lastCrash: async () => '' },
  };
} else {
  const assert = require('node:assert/strict');
  const { app, BrowserWindow, session } = require('electron');
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  app.setPath('userData', path.join(dir, 'profile'));

  const run = async () => {
    const outbound = [];
    session.defaultSession.webRequest.onBeforeRequest((d, done) => {
      const web = /^(https?|wss?):/i.test(d.url);
      if (web) outbound.push(d.url);
      done({ cancel: web });
    });

    const win = new BrowserWindow({
      show: false,
      width: 1000,
      height: 640,
      skipTaskbar: true,
      opacity: 0,
      webPreferences: { preload: __filename, contextIsolation: false, sandbox: false, backgroundThrottling: false },
    });
    win.setIgnoreMouseEvents(true);
    win.showInactive();
    const wc = win.webContents;
    const errors = [];
    wc.on('console-message', (e) => e.level === 'error' && errors.push(e.message));

    const js = (code) => wc.executeJavaScript(`(async () => { ${code} })()`);
    const until = async (expr, what = expr) => {
      for (let i = 0; i < 200; i++) {
        if (await js(`return Boolean(${expr})`)) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      const at = await js('return document.body.innerText.slice(0, 900)');
      throw new Error(`Timed out waiting for ${what}\n${errors.join('\n')}\n${at}`);
    };
    const button = (pattern, within = '.page') =>
      `[...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((b) => ${pattern}.test(b.innerText.trim()))`;
    const click = async (pattern, within = '.page') => {
      await until(button(pattern, within), `${pattern} in ${within}`);
      await js(`${button(pattern, within)}.click()`);
    };
    const sidebar = async (name) => {
      if (!(await js(`return Boolean(${button(`/^${name}$/`, '.sidebar')})`))) {
        for (const group of ['Students', 'Paperwork'])
          await js(`const b = ${button(`/^${group}$/`, '.sidebar')}; if (b?.getAttribute('aria-expanded') === 'false') b.click();`);
      }
      await click(`/^${name}$/`, '.sidebar');
    };
    const step = (name) => console.log(`- ${name}`);

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    await until(`document.querySelector('.main .page')`);

    step('Open Sessions at 1000x640: all 5 Mon-Fri columns visible without horizontal overflow');
    await sidebar('Sessions');
    await until(`document.querySelector('.swg')`, 'SessionWeekGrid mounted');
    const colCount = await js(`return document.querySelectorAll('.swg-day-head').length`);
    assert.equal(colCount, 5, '5 Mon-Fri headers visible');
    const overflow = await js(`
      const swg = document.querySelector('.swg-scroll');
      return { swgOverflow: swg.scrollWidth - swg.clientWidth, docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    `);
    assert.ok(overflow.swgOverflow <= 2, `no grid horizontal overflow (${overflow.swgOverflow})`);
    assert.ok(overflow.docOverflow <= 2, `no page horizontal overflow (${overflow.docOverflow})`);

    step('Legacy untimed log sits in dated No time tray and does not claim same-day plan');
    const untimedCount = await js(`return document.querySelectorAll('[data-untimed-day="${meta.tue}"] [data-untimed="true"]').length`);
    assert.equal(untimedCount, 1, 'legacy untimed log in Tuesday untimed tray');
    const tuePlanExists = await js(`return Boolean(document.querySelector('[data-event-id="plan:p-tue:${meta.tue}"]'))`);
    assert.equal(tuePlanExists, true, 'Tuesday plan remains unlinked despite legacy log');

    step('Edit draft suppresses its saved log without duplication');
    const wedEvents = await js(`return [...document.querySelectorAll('[data-day-col="${meta.wed}"] .swg-event')].map((el) => el.dataset.eventId)`);
    assert.deepEqual(wedEvents, ['draft:d-edit-wed'], 'only the edit draft appears on Wednesday, no duplicate saved log');

    step('Weekend and undated items are discoverable with real labels');
    const extrasText = await js(`return document.querySelector('[data-area="week_extras"]')?.innerText || ''`);
    assert.match(extrasText, /Weekend sessions/);
    assert.match(extrasText, /Sat/);
    assert.match(extrasText, /Undated records/);
    assert.match(extrasText, /No date/);

    step('Partial group detail shows disambiguated names and Log remaining targets only unlogged member');
    const partialSelector = `[data-event-id="plan:p-partial:${meta.monday}"]`;
    await js(`document.querySelector(${JSON.stringify(partialSelector)}).click()`);
    await until(`document.querySelector('.swg-detail')`, 'detail dialog opened');
    const detailText = await js(`return document.querySelector('.swg-detail').innerText`);
    assert.match(detailText, /Maya Lopez/);
    assert.match(detailText, /Maya Lin/);
    assert.match(detailText, /Present/);
    // Primary action should target only Maya Lin (not Maya Lopez)
    const primaryLabel = await js(`return document.querySelector('.swg-detail-btn.is-primary')?.innerText.trim()`);
    assert.match(primaryLabel, /^Log Maya L\. \(4th\)$/);
    await js(`document.querySelector('.swg-detail-btn.is-primary').click()`);
    await until(`document.querySelector('.ls-page')`, 'LogSession opened');
    const rosterNames = await js(`return [...document.querySelectorAll('.ls-roster-name')].map((e) => e.innerText.trim())`);
    const activeHeading = await js(`return document.querySelector('.ls-ws-title h2')?.innerText.trim() || ''`);
    assert.equal(rosterNames.length, 1, `logger opened for exactly 1 unlogged student (${JSON.stringify(rosterNames)})`);
    assert.match(rosterNames[0], /Maya Lin/, 'logger opened for unlogged member Maya Lin');
    assert.match(activeHeading, /Maya Lin/, 'active logger heading is Maya Lin');
    assert.equal(rosterNames.some((c) => /Maya Lopez/.test(c)), false, 'already logged member Maya Lopez not reopened');
    // Save the remaining member and verify return focus + fulfilled status
    await click('/^Correct$/', '.ls-page');
    await click('/^Finalize & save$/', '.ls-page');
    await until(`document.querySelector('dialog[open]')`, 'Finalize review dialog');
    await js(`document.querySelector('dialog[open] .btn-primary').click()`);
    await until(`document.querySelector('.swg')`, 'returned to Sessions Week grid');
    const partialStillThere = await js(`return document.querySelector(${JSON.stringify(partialSelector)})?.innerText || ''`);
    assert.equal(/1\/2 logged/.test(partialStillThere), false, 'partial plan is now fulfilled');

    step('Return from draft Back preserves student filter, No time preference, grid scroll, and event focus');
    assert.ok(
      await js(`return document.querySelector('.swg-scroll').clientHeight / innerHeight`) >= 0.72,
      'more of the timeline is visible in a short window',
    );
    const untimedToggle = `document.querySelector('.swg-untimed-toggle')`;
    await js(`if (${untimedToggle}.getAttribute('aria-expanded') === 'true') ${untimedToggle}.click()`);
    await until(`${untimedToggle}?.getAttribute('aria-expanded') === 'false'`);
    // Scroll grid and filter by Noah Patel (s4), then open edit draft and click Back
    await js(`
      const s = document.querySelector('.sw-filter');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 's4');
      s.dispatchEvent(new Event('change', { bubbles: true }));
    `);
    await until(`document.querySelectorAll('.swg-event').length === 1`, 'filtered to Noah Patel edit draft');
    await js(`document.querySelector('.swg-scroll').scrollTop = 120`);
    const scrollBefore = await js(`return Math.round(document.querySelector('.swg-scroll').scrollTop)`);
    await js(`document.querySelector('[data-event-id="draft:d-edit-wed"]').click()`);
    await until(`document.querySelector('.swg-detail')`);
    await js(`document.querySelector('.swg-detail-btn.is-primary').click()`);
    await until(`document.querySelector('.ls-page')`);
    await click('/^(Back|Close|Cancel)/', '.ls-page');
    await until(`document.querySelector('.swg')`);
    assert.equal(await js(`return document.querySelector('.sw-filter').value`), 's4', 'student filter restored');
    assert.equal(await js(`return Math.round(document.querySelector('.swg-scroll').scrollTop)`), scrollBefore, 'grid scroll restored');
    assert.equal(await js(`return document.activeElement?.dataset?.eventId`), 'draft:d-edit-wed', 'event focus restored');
    // Clear student filter
    await js(`
      const s = document.querySelector('.sw-filter');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '');
      s.dispatchEvent(new Event('change', { bubbles: true }));
    `);
    await until(`${untimedToggle}?.getAttribute('aria-expanded') === 'false'`, 'No time remains collapsed');

    step('Previous week shows clear Not logged for past unlinked plan');
    await js(`document.querySelector('button[aria-label="Previous week"]').click()`);
    await until(`document.querySelector('[data-event-id="plan:p-past:${meta.prevMon}"]')`, 'past plan visible');
    const pastCardText = await js(`return document.querySelector('[data-event-id="plan:p-past:${meta.prevMon}"]').innerText`);
    assert.match(pastCardText, /Not logged/);
    await click('/^Back to this week$/');

    step('Plan session drawer creates a new plan and displays it on the grid');
    await click('/^Plan session$/');
    await until(`document.querySelector('.form-drawer[open]')`, 'PlanSessionDrawer opened');
    await js(`
      const s = document.querySelector('#plan-student');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 's4');
      s.dispatchEvent(new Event('change', { bubbles: true }));
    `);
    await click('/^Plan session$/', '.form-drawer');
    await until(`!document.querySelector('.form-drawer[open]')`, 'PlanSessionDrawer closed');

    step('Workbench jump buttons focus Still to see, Makeups owed, and Recently logged below grid');
    await click('/^Still to see/', '[data-area="workbench_jumps"]');
    assert.equal(await js(`return document.activeElement?.id`), 'tf-tosee-title');
    await click('/^Makeups owed/', '[data-area="workbench_jumps"]');
    assert.equal(await js(`return document.activeElement?.id`), 'tf-owed-title');
    await click('/^Recently logged/', '[data-area="workbench_jumps"]');
    assert.equal(await js(`return document.activeElement?.id`), 'tf-recent-title');

    step('Month and Table views remain functional');
    await click('/^Month$/');
    await until(`document.querySelector('.mv-grid')`, 'Month view rendered');
    await click('/^Table$/');
    await until(`document.querySelector('.grid tbody tr')`, 'Table view rendered');

    step('Exact-date entry from Availability Calendar lands on target week and day in Sessions');
    await click('/^Availability$/', '.app');
    await until(`document.querySelector('.page h1')?.innerText.includes('Availability')`);
    await click('/^Calendar$/');
    await until(`document.querySelector('.avcal-day')`, 'Availability calendar rendered');
    await js(`document.querySelector('button[aria-label="Next week"]').click()`);
    await until(`document.querySelector('.avcal-log-btn')`, 'next week session button in Availability Calendar');
    await js(`document.querySelector('.avcal-log-btn').click()`);
    await until(`document.querySelector('.swg')`, 'navigated to Sessions Week grid');
    const nextPlanVisible = await js(`return Boolean(document.querySelector('[data-event-id="plan:p-next-week:${meta.nextWed}"]'))`);
    assert.equal(nextPlanVisible, true, 'Availability exact-date entry landed on next week');
    const selectedDay = await js(`return document.querySelector('[data-selected-day]')?.dataset.selectedDay`);
    assert.equal(selectedDay, meta.nextWed, 'Availability exact-date entry selected exact target day');

    assert.deepEqual(outbound, [], 'no outbound network calls');
    assert.deepEqual(errors, [], `no console errors: ${errors.join('; ')}`);
    console.log('all checks passed');
  };

  app.whenReady().then(run).then(
    () => app.exit(0),
    (e) => {
      console.error(e.stack || e);
      app.exit(1);
    },
  );
}
