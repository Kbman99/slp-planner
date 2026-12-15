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
      track(key) { (window.usage ??= []).push(key); },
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

    const win = new BrowserWindow({ enableLargerThanScreen: true,
      show: false,
      width: 1000,
      height: 640,
      skipTaskbar: true,
      opacity: 0,
      webPreferences: { preload: __filename, contextIsolation: false, sandbox: false, backgroundThrottling: false },
    });
    // Windows and macOS clamp a new window to the screen (CI runners have small ones); resizing afterwards isn't clamped.
    win.setSize(1000, 640);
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
      if (name === 'Progress Reports') {
        await js(`document.querySelector('.sidebar [aria-label="Expand sidebar"]')?.click()`);
        await js(`document.querySelector('.sidebar [aria-label="Expand Paperwork pages"]')?.click()`);
      }
      await click(`/^${name}$/`, '.sidebar');
    };
    const step = (name) => console.log(`- ${name}`);

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    await until(`document.querySelector('.main .page')`);

    step('Open Sessions at 1000x640: all 5 Mon-Fri columns visible without horizontal overflow');
    await sidebar('Sessions');
    await click('/^This week$/');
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

    await js(`document.querySelector('.sd-text').click()`);
    await until(`document.querySelector('dialog.peek-dialog[open]')?.innerText.includes('Current draft version')`);
    assert.doesNotMatch(await js(`return document.querySelector('.peek-dialog').innerText`), /Old saved version/);
    await js(`document.querySelector('.peek-dialog .swg-detail-close').click()`);
    await until(`!document.querySelector('dialog[open]')`);

    step('Partial group detail shows disambiguated names and Log remaining targets only unlogged member');
    const partialSelector = `[data-event-id="plan:p-partial:${meta.monday}"]`;
    await js(`document.querySelector(${JSON.stringify(partialSelector)}).click()`);
    await until(`document.querySelector('.swg-detail')`, 'detail dialog opened');
    const detailText = await js(`return document.querySelector('.swg-detail').innerText`);
    assert.match(detailText, /Maya Lopez/);
    assert.match(detailText, /Maya Lin/);
    assert.match(detailText, /Present/);
    for (const label of ['Speech goal', '8/10', 'Word', 'Initial', 'Group review', 'Individual review']) {
      assert.ok(detailText.includes(label), label);
    }
    await js(`document.querySelector('[aria-label="Next session"]').click()`);
    await until(`document.querySelector('.swg-detail')?.dataset.detailEventId === 'plan:p-tue:${meta.tue}'`);
    await js(`document.querySelector('.swg-detail').dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft', bubbles: true}))`);
    await until(`document.querySelector('.swg-detail')?.dataset.detailEventId === 'plan:p-partial:${meta.monday}'`);
    assert.deepEqual(await js(`return window.usage.filter(k => /^(feature:session_peek|task:log_session)/.test(k))`),
      ['feature:session_peek:open', 'feature:session_peek:open', 'feature:session_peek:next', 'feature:session_peek:prev']);
    // Primary action should target only Maya Lin (not Maya Lopez)
    const primaryLabel = await js(`return document.querySelector('.swg-detail-btn.is-primary')?.innerText.trim()`);
    assert.match(primaryLabel, /^Log Maya L\. \(4th\)$/);
    await js(`document.querySelector('.swg-detail-btn.is-primary').click()`);
    await until(`document.querySelector('.ls-page')`, 'LogSession opened');
    await until(`window.usage.includes('task:log_session:open')`);
    assert.deepEqual(await js(`return window.usage.filter(k => k.startsWith('task:log_session:'))`), ['task:log_session:open']);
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
    await js(`const s = document.querySelector('#plan-student'); s.focus(); s.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    await until(`document.querySelector('.sp-option[data-value="s4"]')`, 'student picker list');
    await js(`document.querySelector('.sp-option[data-value="s4"]').click()`);
    await click('/^Plan session$/', '.form-drawer');
    await until(`!document.querySelector('.form-drawer[open]')`, 'PlanSessionDrawer closed');

    step('Workbench jump buttons focus Still to see, Makeups owed, and Recently logged below grid');
    await click('/^Still to see/', '[data-area="workbench_jumps"]');
    assert.equal(await js(`return document.activeElement?.id`), 'tf-tosee-title');
    await click('/^Makeups owed/', '[data-area="workbench_jumps"]');
    assert.equal(await js(`return document.activeElement?.id`), 'tf-owed-title');
    await click('/^Recently logged/', '[data-area="workbench_jumps"]');
    assert.equal(await js(`return document.activeElement?.id`), 'tf-recent-title');

    await js(`document.querySelector('.tf-recent').click()`);
    await until(`document.querySelector('.peek-dialog[open]')?.innerText.includes('Makeup')`, 'recent weekend makeup peek');
    await js(`document.querySelector('.peek-dialog .swg-detail-close').click()`);
    await until(`!document.querySelector('dialog[open]')`);

    step('Month and Table views remain functional');
    await click('/^Month$/');
    await until(`document.querySelector('.mv-grid')`, 'Month view rendered');
    await click('/^Table$/');
    await until(`document.querySelector('.grid tbody tr')`, 'Table view rendered');

    const change = async (selector, value) => js(`
      const field = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    `);
    step('Week moves calendar tools into contextual controls and keeps the exact Sessions date');
    await sidebar('Calendar');
    await until(`document.querySelector('.tempo-date-button')`);
    await js(`document.querySelector('[aria-label="More calendar actions"]').click()`);
    await click('/^Export .ics$/', '.tempo-popup');
    await until(`document.querySelector('[data-area="calendar_dialog"] input[type=checkbox]')?.checked`, 'private export');
    await click('/^Cancel$/', 'dialog[open]');
    await js(`document.querySelector('.tempo-date-button').click()`);
    await until(`document.querySelector('.tempo-popup input')`);
    await change('.tempo-popup input', meta.nextWed);
    await click('/^Go to date$/', '.tempo-popup');
    await until(`document.querySelector('[data-day-iso="${meta.nextWed}"] button[aria-pressed=true]')`, 'jump selected Wednesday');
    await js(`document.querySelector('[aria-label="More calendar actions"]').click()`);
    await click('/^Jump to date$/', '.tempo-popup');
    await click('/^Sessions /', '.tempo-popup');
    await until(`document.querySelector('.swg')`, 'navigated to Sessions Week grid');
    const nextPlanVisible = await js(`return Boolean(document.querySelector('[data-event-id="plan:p-next-week:${meta.nextWed}"]'))`);
    assert.equal(nextPlanVisible, true, 'Calendar exact-date entry landed on next week');
    const selectedDay = await js(`return document.querySelector('[data-selected-day]')?.dataset.selectedDay`);
    assert.equal(selectedDay, meta.nextWed, 'Calendar exact-date entry selected exact target day');

    await js(`document.querySelector('[data-event-id="plan:p-next-week:${meta.nextWed}"]').click()`);
    await until(`document.querySelector('.form-drawer[open]')?.innerText.includes('Edit planned session')`);
    assert.equal(await js(`return !!document.querySelector('.ls-page')`), false);
    await click('/^Log session$/', '.form-drawer');
    await until(`document.querySelector('.ls-page')?.innerText.includes('Noah Patel')`);
    await click('/^Back/', '.ls-page');
    await until(`document.querySelector('.swg')`);

    step('Calendar separates deadlines and time-unset records from timed appointments');
    await sidebar('Calendar');
    await until(`document.querySelector('.tempo-lane') && document.querySelector('[data-event-id="calendar:iep-timed"]')`, 'combined week');
    step('Shared view navigation, date context, Find a time and Follow');
    const viewBounds = () => js(`return [...document.querySelectorAll('.tempo-views button')].map(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return [x, y, width, height];
    })`);
    const weekBounds = await viewBounds();
    const views = () => js(`return [...document.querySelectorAll('.tempo-views button')].map(b => b.innerText.trim())`);
    assert.deepEqual(await views(), ['Week', 'Month', 'Availability']);
    await js(`document.querySelector('[data-day-iso="${meta.thu}"] button').click()`);
    await click('/^Availability$/', '.tempo-views');
    await until(`document.querySelector('.tempo-views button:last-child[aria-pressed="true"]')`);
    assert.deepEqual(await views(), ['Week', 'Month', 'Availability']);
    assert.deepEqual(await viewBounds(), weekBounds, 'Availability keeps the Week switcher in place');
    await click('/^Month$/', '.tempo-views');
    await until(`document.querySelector('.tempo-month')`);
    assert.deepEqual(await views(), ['Week', 'Month', 'Availability']);
    assert.deepEqual(await viewBounds(), weekBounds, 'Month keeps the Week switcher in place');
    step('Month expands a date inline, preserves filters, and closes with Escape');
    const dayButton = iso => `document.querySelector('[data-month-day="${iso}"]')`;
    await js(`${dayButton(meta.monday)}.click()`);
    await until(`document.querySelector('.mt-details .mt-record[data-return-id="iep-timed"]')`, 'real meeting on Monday');
    assert.equal(await js(`return document.querySelectorAll('dialog[open],.mt-details').length`), 1);
    await js(`${dayButton(meta.tue)}.click()`);
    await until(`document.querySelector('.mt-details')?.innerText.includes('Time unset')`, 'untimed entry on Tuesday');
    assert.equal(await js(`return document.querySelectorAll('.mt-details').length`), 1);
    await change('select[aria-label="Calendar layers"]', 'due');
    await until(`!document.querySelector('.mt-session') && !document.querySelector('.mt-meeting')`);
    await js(`${dayButton(meta.fri)}.click()`);
    await until(`document.querySelector('.mt-details .mt-milestone')`, 'Friday deadline');
    await change('select[aria-label="Calendar layers"]', '');
    await js(`${dayButton(meta.thu)}.click()`);
    await until(`${dayButton(meta.thu)}.getAttribute('aria-expanded') === 'true'`);
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await until(`!document.querySelector('.mt-details') && document.activeElement === ${dayButton(meta.thu)}`, 'focus restored');
    await click('/^Week$/', '.tempo-views');
    await until(`document.querySelector('[data-day-iso="${meta.thu}"] button[aria-pressed="true"]')`, 'Thursday retained');
    await click('/^Find a time$/');
    await until(`document.querySelector('.cft-pick') === document.activeElement`);
    await js(`document.querySelector('.cft-close').click()`);
    await until(`document.activeElement.innerText.trim() === 'Find a time'`);
    await js(`document.querySelector('[data-event-id="plan:p-tue:${meta.tue}"]').click()`);
    await click('/^Follow /', '.swg-detail');
    await until(`document.querySelector('.tempo-follow .link-btn')`);
    await until(`document.querySelector('[data-followed="true"]') && document.querySelector('[data-followed="false"]')`, 'Follow keeps other events in view');
    await js(`document.querySelector('.tempo-follow .link-btn').click()`);
    await until(`document.activeElement.hasAttribute('data-event-id')`);
    await js(`document.querySelector('.follow-pill-stop').click()`);
    await until(`!document.querySelector('.tempo-follow') && !document.querySelector('.follow-pill')`);
    const lane = await js(`return document.querySelector('.tempo-lane').innerText`);
    // Deadlines in the lane carry their word label (Target / Legal / Your date), or Due / Overdue when there is no target.
    assert.match(lane, /\b(Target|Legal|Est\. legal|Your date|Due|Overdue)\b/);
    await js(`document.querySelector('.tempo-deadlines > button').click()`);
    await until(`document.querySelector('.tempo-deadline .tempo-record')`, 'weekly deadlines');
    assert.equal(await js(`return !!document.querySelector('.tempo-deadline [data-return-id="iep-timed"]')`), false);
    await js(`document.querySelector('.tempo-popup [aria-label="Close"]').click()`);
    assert.match(lane, /Time unset/);
    // Hidden Electron windows may not propagate native resizes to the renderer.
    wc.debugger.attach('1.3');
    for (const [width, height] of [[1000, 640], [1280, 800], [1500, 940]]) {
      await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await until(`window.innerWidth === ${width} && window.innerHeight === ${height}`, 'resize to ' + width);
      assert.equal(await js(`return ['.main', '.swg-scroll'].every(sel => {
        const node = document.querySelector(sel);
        return node.scrollWidth <= node.clientWidth + 1;
      })`), true, 'Calendar fits at ' + width);
    }
    await wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
    wc.debugger.detach();
    await click('/^Lens$/');
    await until(`document.querySelector('.sw-toolbar button[aria-pressed="true"]') && document.querySelector('[data-lens-hour][aria-pressed="true"]')`, 'Lens activated');
    await js(`document.querySelector('[data-lens-hour="540"]').click()`);
    await until(`document.querySelectorAll('[data-lens-start-min="540"] [data-day-col] .swg-lens-zone').length === 5`, 'same lens across all days');
    await js(`document.querySelector('[data-event-id="calendar:iep-timed"]').click()`);
    await until(`document.querySelector('.swg-detail')?.innerText.includes('Open meeting')`, 'record action');
    await until(`document.querySelector('.swg-detail .tempo-reasons')?.innerText.includes('Overlaps')`, 'conflict explanation');
    await click('/^Open meeting$/', '.swg-detail');
    await until(`document.querySelector('.tempo-back') && document.querySelector('dialog[open]')`, 'source drawer');
    await click('/^Cancel$/', 'dialog[open]');
    await click('/^Back to calendar$/', '.main');
    await until(`document.querySelector('[data-event-id="calendar:iep-timed"]')`, 'calendar restored');
    await until(`document.querySelector('[data-lens-start-min="540"]')`, 'saved Lens after record visit');
    await click('/^Full week$/');
    await until(`!document.querySelector('[data-lens-start-min]') && !localStorage.getItem('tempo.lens')`, 'uniform hours restored');
    await click('/^Month$/');
    await until(`document.querySelector('.tempo-month')`, 'combined month');
    await click('/^Open week$/');
    await until(`document.querySelector('.swg')`, 'week from month');

    step('Add a timed meeting from a selected day, then return to its exact calendar slot');
    await js(`document.querySelector('[data-day-iso="${meta.thu}"] button').click()`);
    await until(`document.querySelector('[data-day-iso="${meta.thu}"] button[aria-pressed="true"]')`);
    await change('select[aria-label="Add appointment"]', 'iep');
    await until(`document.querySelector('.iep-meeting-drawer input[type="time"]')`);
    assert.equal(await js(`return document.querySelector('.iep-meeting-drawer input[type="date"]').value`), meta.thu);
    await change('.iep-meeting-drawer select[required]', 's1');
    await change('.iep-meeting-drawer input[type="time"]', '11:15');
    await until(`document.querySelector('.iep-meeting-drawer input[type="number"]').value === '60'`);
    await change('.iep-meeting-drawer input[type="number"]', '37');
    await js(`document.querySelector('.iep-meeting-drawer button[type="submit"]').click()`);
    await until(`!document.querySelector('dialog[open]')`, 'saved meeting');
    await click('/^Back to calendar$/', '.main');
    await until(`document.querySelector('[data-day-col="${meta.thu}"] [data-calendar-kind="meeting"][data-start-min="675"]')`, 'new meeting on correct day and time');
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
