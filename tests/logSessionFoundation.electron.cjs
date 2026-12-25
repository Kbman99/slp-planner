// Run by logSessionFoundation.test.mjs: drives the built app in an invisible Electron window with synthetic data.
const path = require('node:path');
const dir = process.env.SLP_LOG_FOUNDATION_DIR;

if (process.type === 'renderer') {
  const applied = [];
  window.__TEST_APPLIED__ = applied;
  window.desktop = require('./desktopStub.cjs')(dir, {
    apply: async (ops) => {
      applied.push(ops);
    },
  });
} else {
  const assert = require('node:assert/strict');
  const openPage = require('./electronPage.cjs');

  openPage({ dir, preload: __filename }, async ({ wc, js, until, button, click, setInput }) => {
    const value = (selector) => js(`return document.querySelector(${JSON.stringify(selector)})?.value ?? null`);
    const text = (selector) => js(`return document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, ' ').trim() ?? ''`);

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    await until(`document.querySelector('.main .page')`);

    // 1. Open Sessions -> Log session (ad-hoc): Start time must be empty (no now-time default)
    await click('/^Sessions$/', '.sidebar');
    await until(`document.querySelector('.page h1')?.innerText.includes('Sessions')`, 'Sessions page');
    await click('/^Log session$/', '.page');
    await until(`document.querySelector('.ls-details-bar')`, 'Log session details bar');
    assert.equal(await value('.ls-time-field input[type="time"]'), '', 'ad-hoc start time must be empty');

    // 2. Move empty logger date to 2026-12-10 and Load first 9:00 AM plan (20m)
    await setInput('.ls-details-bar input[type="date"]', '2026-12-10');
    await until(button('/9:00 AM.*\\(20m\\)/'), '20m planned chip');
    await click('/9:00 AM.*\\(20m\\)/');
    await until(`document.querySelector('.ls-source')?.innerText.includes('From the 9:00 AM plan')`, 'explicit plan source');
    assert.equal(await value('.ls-time-field input[type="time"]'), '09:00');
    assert.equal(await value('[data-gap="setting"] select'), 'Push-In');
    assert.equal(await value('.ls-minutes-input'), '20');

    // 3. Edit Start time to 09:15 and Date to 2026-12-11 -> original planned occurrence date stays 12/10
    await setInput('.ls-time-field input[type="time"]', '09:15');
    await setInput('.ls-details-bar input[type="date"]', '2026-12-11');
    await until(`document.querySelector('.ls-source')?.innerText.includes('Planned for 12/10 · 9:00 AM')`, 'moved occurrence source');

    // 4. Leave to auto-save draft, then resume draft and verify fields survived
    await click('/^Back$/', '.ls-page-head');
    await until(`document.querySelector('.page h1')?.innerText.includes('Sessions')`, 'back on Sessions');
    await new Promise((r) => setTimeout(r, 450));
    const savedDrafts = await js(`return window.__TEST_APPLIED__.flatMap((o) => o.upserts).filter((u) => u.c === 'sessionDrafts').map((u) => JSON.parse(u.data))`);
    assert.ok(savedDrafts.length > 0, 'draft should be persisted');
    const latestDraft = savedDrafts[savedDrafts.length - 1];
    assert.equal(latestDraft.draft.date, '2026-12-11');
    assert.equal(latestDraft.draft.startMinute, 555);
    assert.deepEqual(latestDraft.draft.plannedOccurrence, { planId: 'plan-am1', date: '2026-12-10', start: 540 });

    await click('/^Log session$/', '.page');
    await until(button('/Maya S\\. · 12\\/11 · 9:15 AM/'), 'resumable draft chip with time');
    await click('/Maya S\\. · 12\\/11 · 9:15 AM/');
    await until(`document.querySelector('.ls-source')?.innerText.includes('Planned for 12/10 · 9:00 AM')`, 'resumed occurrence source');
    assert.equal(await value('.ls-time-field input[type="time"]'), '09:15');

    // 5. Move date back to 2026-12-10, Finalize -> Save & next advances to second same-day 9:00 AM plan (plan-am2)
    await setInput('.ls-details-bar input[type="date"]', '2026-12-10');
    await until(`document.querySelector('.ls-source')?.innerText.includes('From the 9:00 AM plan')`, 'back on 12/10');
    await click('/^Finalize & save$/', '.ls-page-head');
    await until(`document.querySelector('.ls-finalize-modal')`, 'Finalize modal');
    assert.match(await text('.ls-finalize-head'), /9:15 AM/);
    await until(button('/Save & next: 9:00 AM · Maya S\\./', '.ls-finalize-modal'), 'Save & next for plan-am2');
    await click('/Save & next: 9:00 AM · Maya S\\./', '.ls-finalize-modal');

    // Now in plan-am2 (30m Individual at 9:00 AM)
    await until(`document.querySelector('.ls-minutes-input')?.value === '30'`, 'plan-am2 loaded');
    assert.equal(await value('.ls-time-field input[type="time"]'), '09:00');
    assert.equal(await value('[data-gap="setting"] select'), 'Individual');

    await click('/^Finalize & save$/', '.ls-page-head');
    await until(`document.querySelector('.ls-finalize-modal')`, 'Finalize modal 2');
    await click('/^Save session$/', '.ls-finalize-modal');
    await until(`document.querySelector('.page h1')?.innerText.includes('Sessions')`, 'returned to Sessions');
    await new Promise((r) => setTimeout(r, 450));

    const savedLogs = await js(`return window.__TEST_APPLIED__.flatMap((o) => o.upserts).filter((u) => u.c === 'sessionLogs').map((u) => JSON.parse(u.data))`);
    const am1Log = savedLogs.find((l) => l.plannedOccurrence?.planId === 'plan-am1');
    const am2Log = savedLogs.find((l) => l.plannedOccurrence?.planId === 'plan-am2');
    assert.ok(am1Log, 'plan-am1 log saved');
    assert.ok(am2Log, 'plan-am2 log saved');
    assert.equal(am1Log.startMinute, 555);
    assert.deepEqual(am1Log.plannedOccurrence, { planId: 'plan-am1', date: '2026-12-10', start: 540 });
    assert.equal(am2Log.startMinute, 540);
    assert.deepEqual(am2Log.plannedOccurrence, { planId: 'plan-am2', date: '2026-12-10', start: 540 });

    // 6. Typing in the student picker filters; it adds nobody until Enter (a native select added the first match per letter).
    await click('/^Log session$/', '.page');
    await until(`document.querySelector('.ls-start-picker input[role="combobox"]')`, 'student picker');
    const pressKey = (selector, key) =>
      js(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }))`);
    await setInput('.ls-start-picker input', 'ma');
    await until(`document.querySelector('.sp-option')`, 'filtered student list');
    assert.equal(await js(`return document.querySelectorAll('.ls-roster-name').length`), 0, 'typing adds no student');
    await pressKey('.ls-start-picker input', 'Escape');
    await until(`document.querySelector('.ls-start-picker input')?.value === ''`, 'Esc clears the picker');
    assert.ok(await js(`return !!document.querySelector('.ls-details-bar')`), 'Esc in the picker does not leave the logger');
    await setInput('.ls-start-picker input', 'maya');
    await until(`document.querySelector('.sp-option')`, 'filtered student list again');
    await pressKey('.ls-start-picker input', 'Enter');
    await until(`[...document.querySelectorAll('.ls-roster-name')].some((n) => /Maya/.test(n.innerText))`, 'Enter adds the match');
    assert.equal(await js(`return document.querySelectorAll('.ls-roster-name').length`), 1, 'exactly one student added');

    // 7. R10-03: Typing minutes and pressing Escape while still focused commits and persists the minutes in the draft.
    await js(`const m = document.querySelector('.ls-minutes-input'); m.focus();`);
    await setInput('.ls-minutes-input', '45');
    await pressKey('.ls-minutes-input', 'Escape');
    await until(`document.querySelector('.page h1')?.innerText.includes('Sessions')`, 'Esc closes logger to Sessions');
    await new Promise((r) => setTimeout(r, 450));
    const escDrafts = await js(`return window.__TEST_APPLIED__.flatMap((o) => o.upserts).filter((u) => u.c === 'sessionDrafts').map((u) => JSON.parse(u.data))`);
    const latestEscDraft = escDrafts[escDrafts.length - 1];
    assert.equal(latestEscDraft?.draft?.minutes, 45, 'Esc while focused in Minutes must persist 45 in the draft');
  });
}
