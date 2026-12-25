// Run by drawerIntentReturn.test.mjs: the Electron side, used both as the main process and as the window's preload.
const path = require('node:path');
const dir = process.env.SLP_INTENT_TEST_DIR;

if (process.type === 'renderer') {
  window.__applied = [];
  window.desktop = require('./desktopStub.cjs')(dir, {
    apply: async (ops) => { window.__applied.push(ops); },
  });
} else {
  const assert = require('node:assert/strict');
  const openPage = require('./electronPage.cjs');
  const reedBy = process.env.SLP_INTENT_REED;

  openPage({ dir, preload: __filename }, async ({ wc, js, sleep, until, click, setInput: set, step }) => {
    const settle = () => sleep(400);
    const clickSel = async (selector) => {
      await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
      await js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    };
    const title = (text) => until(`document.querySelector('.page h1')?.innerText.includes(${JSON.stringify(text)})`, `the page ${text}`);
    const drawerOpen = () => js(`return Boolean(document.querySelector('dialog.form-drawer[open]'))`);
    const drawerTitle = () => js(`return document.querySelector('dialog.form-drawer[open] h2')?.innerText ?? ''`);
    const sidebar = (label) => clickSel(`.sidebar [aria-label="${label}"]`);

    /** Ctrl+L to the logger, then Esc back to the visit it was opened from. */
    const viaLogger = async (pageTitle) => {
      await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', ctrlKey: true, bubbles: true, cancelable: true }))`);
      await until(`document.querySelector('[title^="Leave (Esc)"]')`, 'the session logger');
      await js(`document.querySelector('[title^="Leave (Esc)"]').click()`);
      await title(pageTitle);
      await settle();
    };
    const schedule = async (value, pageTitle) => {
      await sidebar('Calendar');
      await until(`document.querySelector('select[aria-label="Add appointment"]')`, 'the Calendar Schedule menu');
      await set('select[aria-label="Add appointment"]', value);
      await title(pageTitle);
      await until(`document.querySelector('dialog.form-drawer[open]')`, `the new ${value} drawer`);
    };

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    await until(`document.querySelector('.main .page')`);

    for (const [value, pageTitle] of [['iep', 'Meetings'], ['initialEvals', 'Initial'], ['caseloadEvals', 'Caseload Evals']]) {
      step(`Calendar Schedule → ${value}: cancel, logger round trip, no second drawer; a fresh link still opens one`);
      await schedule(value, pageTitle);
      await clickSel('dialog.form-drawer[open] .ls-foot button.btn:not([type="submit"])');
      await until(`!document.querySelector('dialog.form-drawer[open]')`, 'the drawer to close');
      await viaLogger(pageTitle);
      assert.equal(await drawerOpen(), false, `${value}: returning from the logger reopened "${await drawerTitle()}"`);
      await schedule(value, pageTitle);
      await clickSel('dialog.form-drawer[open] .ls-foot button.btn:not([type="submit"])');
      await until(`!document.querySelector('dialog.form-drawer[open]')`);
    }

    step('REED deadline → re-eval drawer: save, logger round trip, no second re-eval drawer');
    await sidebar('Calendar');
    await clickSel('.tempo-date-button');
    await set('input[aria-label="Jump to date"]', reedBy);
    await click(/^Go to date$/, '.tempo-popup');
    await until(`document.querySelector('[data-return-id="reed-s1"]') || document.querySelector('.tempo-deadlines > button')`, 'the REED deadline');
    if (!(await js(`return Boolean(document.querySelector('[data-return-id="reed-s1"]'))`))) await clickSel('.tempo-deadlines > button');
    await clickSel('[data-return-id="reed-s1"]');
    await title('Caseload Evals');
    await until(`document.querySelector('dialog.form-drawer[open]')`, 'the new re-eval drawer');
    const before = await js(`return window.__applied.length`);
    await clickSel('dialog.form-drawer[open] button[type="submit"]');
    await until(`!document.querySelector('dialog.form-drawer[open]')`, 'the re-eval to save');
    await until(`window.__applied.length > ${before}`, 'the save to reach the bridge');
    await viaLogger('Caseload Evals');
    assert.equal(await drawerOpen(), false, `returning from the logger reopened "${await drawerTitle()}"`);

    step('Sessions: the week filter carries to Today, is said there, and can be cleared');
    await sidebar('Sessions');
    await title('Sessions');
    await click(/^This week$/);
    await until(`document.querySelector('select[aria-label="Filter week by student"]')`);
    await set('select[aria-label="Filter week by student"]', 's1');
    await click(/^Today$/);
    await until(`document.querySelector('.tempo-today')`);
    await settle();
    const rows = () => js(`return document.querySelectorAll('.tempo-today .tempo-row').length`);
    const filterNote = () => js(`return document.querySelector('.tempo-today-filter')?.innerText ?? ''`);
    assert.match(await filterNote(), /Showing Ava Sample only/, 'Today says it is filtered');
    const filtered = await rows();
    await click(/^Show everyone$/, '.tempo-today');
    await until(`!document.querySelector('.tempo-today-filter')`, 'the filter to clear');
    const everyone = await rows();
    assert.equal(filtered, 1, 'Today is filtered to Ava Sample only');
    assert.equal(everyone, 2, 'Show everyone restores both students');
    console.log(`  today rows: ${filtered} filtered, ${everyone} everyone`);
  });
}
