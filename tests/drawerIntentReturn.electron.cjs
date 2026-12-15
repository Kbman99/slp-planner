// Run by drawerIntentReturn.test.mjs: the Electron side, used both as the main process and as the window's preload.
const path = require('node:path');
const fs = require('node:fs');
const dir = process.env.SLP_INTENT_TEST_DIR;

if (process.type === 'renderer') {
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
  const none = async () => {};
  window.__applied = [];
  window.desktop = {
    load: async () => data,
    apply: async (ops) => { window.__applied.push(ops); },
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
  app.setPath('userData', path.join(dir, 'profile'));
  const reedBy = process.env.SLP_INTENT_REED;

  const run = async () => {
    const outbound = [];
    session.defaultSession.webRequest.onBeforeRequest((d, done) => {
      const web = /^(https?|wss?):/i.test(d.url);
      if (web) outbound.push(d.url);
      done({ cancel: web });
    });
    const win = new BrowserWindow({ enableLargerThanScreen: true,
      show: false,
      width: 1280,
      height: 860,
      skipTaskbar: true,
      opacity: 0,
      webPreferences: { preload: __filename, contextIsolation: false, sandbox: false, backgroundThrottling: false },
    });
    // Windows and macOS clamp a new window to the screen (CI runners have small ones); resizing afterwards isn't clamped.
    win.setSize(1280, 860);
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
    const settle = () => new Promise((r) => setTimeout(r, 400));
    const set = (selector, text) =>
      js(`const i = document.querySelector(${JSON.stringify(selector)});
        const proto = i.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement;
        Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(i, ${JSON.stringify(text)});
        i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));`);
    const clickSel = async (selector) => {
      await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
      await js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    };
    const button = (pattern, within) =>
      `[...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((b) => ${pattern}.test(b.innerText.trim()))`;
    const click = async (pattern, within = '.page') => {
      await until(button(pattern, within), `${pattern} in ${within}`);
      await js(`${button(pattern, within)}.click()`);
    };
    const title = (text) => until(`document.querySelector('.page h1')?.innerText.includes(${JSON.stringify(text)})`, `the page ${text}`);
    const drawerOpen = () => js(`return Boolean(document.querySelector('dialog.form-drawer[open]'))`);
    const drawerTitle = () => js(`return document.querySelector('dialog.form-drawer[open] h2')?.innerText ?? ''`);
    const sidebar = (label) => clickSel(`.sidebar [aria-label="${label}"]`);
    const step = (name) => console.log(`- ${name}`);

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
    assert.ok(everyone >= filtered, `${everyone} >= ${filtered}`);
    console.log(`  today rows: ${filtered} filtered, ${everyone} everyone`);

    assert.deepEqual(outbound, [], 'nothing tried to reach the web');
    assert.deepEqual(errors, []);
    console.log('all checks passed');
  };

  app.whenReady().then(run).then(
    () => app.exit(0),
    (e) => {
      console.log(e.stack);
      app.exit(1);
    },
  );
}
