// Run by visitState.test.mjs: the Electron side, used both as the main process and as the window's preload.
const path = require('node:path');
const fs = require('node:fs');
const dir = process.env.SLP_VISIT_TEST_DIR;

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
      width: 1280,
      height: 860,
      skipTaskbar: true,
      opacity: 0,
      webPreferences: { preload: __filename, contextIsolation: false, sandbox: false, backgroundThrottling: false },
    });
    // Windows and macOS clamp a new window to the screen (CI runners have small ones); resizing afterwards isn't clamped.
    win.setSize(1280, 860);
    // Shown but see-through, and without taking focus: a hidden window draws no frames.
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
    const click = async (pattern, within) => {
      await until(button(pattern, within));
      await js(`${button(pattern, within)}.click()`);
    };
    const set = (selector, text) =>
      js(`const i = document.querySelector(${JSON.stringify(selector)});
        const proto = i.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement;
        Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(i, ${JSON.stringify(text)});
        i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));`);
    const press = (key) => js(`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }))`);
    const title = (text) => until(`document.querySelector('.page h1')?.innerText.includes(${JSON.stringify(text)})`, `the page ${text}`);
    const value = (selector) => js(`return document.querySelector(${JSON.stringify(selector)}).value`);
    const text = (selector) => js(`return document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, ' ').trim()`);
    const scrollOf = (selector) => js(`return Math.round(document.querySelector(${JSON.stringify(selector)}).scrollTop)`);
    /** What the focused control is marked with, and whether it can be seen. */
    const focused = () =>
      js(`const e = document.activeElement; const r = e.getBoundingClientRect();
        return [e.closest('[data-return-id]')?.dataset.returnId ?? e.tagName, r.top >= 0 && r.bottom <= innerHeight]`);
    /** Focus then click, as a pointer or the keyboard does. */
    const use = async (selector) => {
      await until(`document.querySelector(${JSON.stringify(selector)})`);
      await js(`const e = document.querySelector(${JSON.stringify(selector)}); e.focus({ preventScroll: true }); e.click();`);
    };
    const opener = (id) => `.main [data-return-id="${id}"]`;
    const sidebar = async (name) => {
      if (name === 'Progress Reports') {
        await js(`document.querySelector('.sidebar [aria-label="Expand sidebar"]')?.click()`);
        await js(`document.querySelector('.sidebar [aria-label="Expand Paperwork pages"]')?.click()`);
      }
      await click(`/^${name}$/`, '.sidebar');
    };
    const backLabel = () => text('.snap-back');
    const step = (name) => console.log(`- ${name}`);
    const shot = async (name) => {
      if (!process.env.SLP_VISIT_SHOT) return;
      await new Promise((r) => setTimeout(r, 400));
      fs.writeFileSync(path.join(process.env.SLP_VISIT_SHOT, `${name}.png`), (await wc.capturePage()).toPNG());
    };

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    await until(`document.querySelector('.main .page')`);

    step('Caseload: search, grade, scroll and focus come back');
    await sidebar('Caseload');
    await title('Caseload');
    await set('select[aria-label="Filter by grade"]', '3');
    await set('.ro-search', 'kid');
    await until(`document.querySelectorAll('.ro-name-btn').length === 30`);
    await js(`document.querySelector('.main').scrollTop = 900`);
    const at = await scrollOf('.main');
    assert.ok(at > 300, `the list scrolls (${at})`);
    await use(opener('s31'));
    await title('Kid31');
    assert.equal(await scrollOf('.main'), 0);
    await click('/^Caseload$/', '.snap-bar');
    await title('Caseload');
    assert.deepEqual([await value('select[aria-label="Filter by grade"]'), await value('.ro-search')], ['3', 'kid']);
    assert.equal(await scrollOf('.main'), at);
    assert.deepEqual(await focused(), ['s31', true]);

    step('previous and next follow the filtered roster');
    await use(opener('s31'));
    await title('Kid31');
    assert.equal(await text('.snap-browse > span'), '16 of 30 filtered');
    await shot('student-filtered');
    if (process.env.SLP_VISIT_SHOT) {
      win.setSize(820, 860);
      await shot('student-filtered-820');
      win.setSize(1280, 860);
    }
    await use('[aria-label="Next student"]');
    await title('Kid33');
    await press('ArrowRight');
    await title('Kid35');
    await press('ArrowLeft');
    await title('Kid33');
    await set('.snap-pick select', 's02');
    await title('Kid02');
    assert.equal(await text('.snap-browse > span'), '3 of 60', 'outside the filter, the whole caseload');
    await set('.snap-pick select', 's59');
    await title('Kid59');
    assert.equal(await text('.snap-browse > span'), '30 of 30 filtered');
    await press('Escape');
    await title('Caseload');
    assert.equal(await value('.ro-search'), 'kid');
    assert.deepEqual(await focused(), ['s59', true], 'the student last seen');

    step('opening Caseload from the sidebar starts fresh');
    await use(opener('s31'));
    await title('Kid31');
    await sidebar('Caseload');
    await title('Caseload');
    assert.equal(await value('.ro-search'), '');
    assert.equal(await scrollOf('.main'), 0);

    step('deleting the student returns to the filtered list without them, in step with what is left');
    await set('.ro-search', 'kid1');
    await until(`document.querySelectorAll('.ro-name-btn').length === 10`);
    await use(opener('s12'));
    await title('Kid12');
    await click('/^Edit info$/');
    await click('/^Delete/', 'dialog[open]');
    await click('/^Delete student$/', 'dialog.dlg-overlay[open]');
    await title('Caseload');
    assert.equal(await value('.ro-search'), 'kid1');
    await until(`document.querySelectorAll('.ro-name-btn').length === 9`);
    await use(opener('s11'));
    await title('Kid11');
    await use('[aria-label="Next student"]');
    await title('Kid13');

    step('cancelling a new student returns to the filtered list');
    await press('Escape');
    await title('Caseload');
    await click('/^Add student$/');
    await until(`document.querySelector('dialog[open]')`);
    await click('/^Cancel$/', 'dialog[open]');
    await title('Caseload');
    assert.equal(await value('.ro-search'), 'kid1');

    step('Caseload spreadsheet: search, sort, scroll, and its order for next');
    await click('/^Spreadsheet$/');
    await set('.page input.search', 'sample');
    await js(`[...document.querySelectorAll('.th-sort')].find((b) => b.innerText.startsWith('First name')).click()`);
    await js(`[...document.querySelectorAll('.th-sort')].find((b) => b.innerText.startsWith('First name')).click()`);
    await until(`document.querySelector('.grid tbody [data-return-id]').dataset.returnId === 's59'`, 'sorted by name, last first');
    await js(`document.querySelector('.table-scroll').scrollTop = 700`);
    const sheetAt = await scrollOf('.table-scroll');
    assert.ok(sheetAt > 300, String(sheetAt));
    await use(opener('s40'));
    await title('Kid40');
    await use('[aria-label="Next student"]');
    await title('Kid39');
    await click('/^Caseload$/', '.snap-bar');
    await title('Caseload');
    assert.equal(await value('.page input.search'), 'sample');
    assert.equal(await js(`return document.querySelector('.grid tbody [data-return-id]').dataset.returnId`), 's59');
    assert.equal(await scrollOf('.table-scroll'), sheetAt);
    assert.equal((await focused())[0], 's39');
    await click('/^Roster$/');
    await set('.ro-search', '');

    step('student page: the tab survives logging a session, and an explicit tab still wins');
    await use(opener('s20'));
    await title('Kid20');
    await click('/^Sessions/', '.snap-tabs');
    await use(opener('log-session'));
    await until(`document.querySelector('.ls-page')`);
    await click('/^(Back|Close|Cancel)/', '.ls-page');
    await title('Kid20');
    assert.match(await text('.snap-tab.active'), /^Sessions/);
    assert.deepEqual(await focused(), ['log-session', true]);
    await use('[aria-label="Next student"]');
    await title('Kid21');
    assert.match(await text('.snap-tab.active'), /^Sessions/);
    await sidebar('Caseload');
    await use(opener('s20'));
    await title('Kid20');
    assert.match(await text('.snap-tab.active'), /^Overview/, 'a new visit starts on Overview');

    step('Goals: Back says Goals and returns to the search');
    await sidebar('Goals');
    await title('Goals');
    await set('.goal-search input', 'kid3');
    await until(`document.querySelectorAll('.goal-student').length === 10`);
    await use(opener('s35'));
    await title('Kid35');
    assert.equal(await backLabel(), 'Goals');
    await use(opener('log-session'));
    await until(`document.querySelector('.ls-page')`);
    await click('/^(Back|Close|Cancel)/', '.ls-page');
    await title('Kid35');
    assert.equal(await backLabel(), 'Goals', 'still, after the logger');
    await use('.snap-back');
    await title('Goals');
    assert.equal(await value('.goal-search input'), 'kid3');
    assert.deepEqual(await focused(), ['s35', true]);

    step('Progress Reports: quarter, filter and search come back');
    await sidebar('Progress Reports');
    await title('Progress Reports');
    await js(`document.querySelectorAll('.pr-qtile-main')[2].click()`);
    await click('/^To write/');
    await set('.pr-search-wrap input', 'kid4');
    await until(`document.querySelectorAll('.pr-student-btn').length === 10`);
    await use(opener('s44'));
    await title('Kid44');
    assert.equal(await backLabel(), 'Progress Reports');
    await shot('student-from-reports');
    await use('.snap-back');
    await title('Progress Reports');
    assert.equal(await js(`return [...document.querySelectorAll('.pr-qtile-main')].findIndex((b) => b.getAttribute('aria-pressed') === 'true')`), 2);
    assert.match(await text('[aria-label="Filter reports"] .on'), /^To write/);
    assert.equal(await value('.pr-search-wrap input'), 'kid4');
    assert.deepEqual(await focused(), ['s44', true]);

    step('Sessions table: search, sort, page and scroll survive Edit');
    await sidebar('Sessions');
    await title('Sessions');
    await click('/^Table$/');
    await set('.page input.search', 'kid');
    await js(`[...document.querySelectorAll('.th-sort')].find((b) => b.innerText.startsWith('Student')).click()`);
    await js(`document.querySelector('[aria-label="Next page"]').click()`);
    await until(`document.querySelector('.table-pager-page').innerText === 'Page 2 of 4'`);
    const summary = await text('.table-pager-summary');
    await js(`document.querySelector('.table-scroll').scrollTop = 500`);
    const tableAt = await scrollOf('.table-scroll');
    const row = await js(`return document.querySelectorAll('.grid tbody [data-return-id]')[15].dataset.returnId`);
    const first = await js(`return document.querySelector('.grid tbody [data-return-id]').dataset.returnId`);
    const returned = async (message) => {
      await title('Sessions');
      assert.equal(await value('.page input.search'), 'kid', message);
      assert.equal(await text('.table-pager-page'), 'Page 2 of 4', message);
      assert.equal(await text('.table-pager-summary'), summary, message);
      assert.equal(await js(`return document.querySelector('.grid tbody [data-return-id]').dataset.returnId`), first, message);
      assert.equal(await scrollOf('.table-scroll'), tableAt, message);
      assert.deepEqual(await focused(), [row, true], message);
    };
    await use(opener(row));
    await until(`document.querySelector('.ls-page')`);
    await click('/^(Back|Close|Cancel)/', '.ls-page');
    await returned('after closing');
    await shot('sessions-table');
    await use(opener(row));
    await until(`document.querySelector('.ls-page textarea')`);
    await js(`const i = [...document.querySelectorAll('.ls-page textarea')].at(-1);
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(i, 'Invented note');
      i.dispatchEvent(new Event('input', { bubbles: true }));`);
    await click('/^(Save|Finalize|Finish|End)/', '.ls-page');
    await new Promise((r) => setTimeout(r, 300));
    if (await js(`return Boolean(document.querySelector('dialog[open]'))`)) await click('/^Save/', 'dialog[open]');
    await returned('after saving');

    step('another student filter starts on page 1, and the sidebar starts Sessions fresh');
    await set('.page select.filter', 's30');
    await until(`document.querySelectorAll('.grid tbody [data-return-id]').length === 3`);
    await set('.page select.filter', '');
    await until(`document.querySelector('.table-pager-page')?.innerText === 'Page 1 of 4'`);
    await sidebar('Goals');
    await sidebar('Sessions');
    await title('Sessions');
    assert.equal(await text('.seg .on'), 'Today', 'the sidebar starts fresh');

    step('a reload, as the app lock does, keeps nothing');
    wc.reload();
    await until(`document.querySelector('.main .page')`);
    await sidebar('Caseload');
    await title('Caseload');
    assert.equal(await value('.ro-search'), '');
    assert.equal(await js(`return JSON.stringify({ ...localStorage, ...sessionStorage }).toLowerCase().includes('kid')`), false);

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
