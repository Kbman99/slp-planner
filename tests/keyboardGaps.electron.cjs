// Run by keyboardGaps.test.mjs: the Electron side, used both as the main process and as the window's preload.
const path = require('node:path');
const fs = require('node:fs');
const dir = process.env.SLP_KEYBOARD_TEST_DIR;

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
  const CTRL = process.platform === 'darwin' ? 'meta' : 'control';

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
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (expr, what = expr) => {
      for (let i = 0; i < 200; i++) {
        if (await js(`return Boolean(${expr})`)) return;
        await sleep(25);
      }
      const at = await js('return document.body.innerText.slice(0, 900)');
      throw new Error(`Timed out waiting for ${what}\n${errors.join('\n')}\n${at}`);
    };
    const eq = async (expr, expected, message) => assert.deepEqual(await js(`return ${expr}`), expected, message ?? expr);
    const key = async (keyCode, modifiers = [], held = modifiers.includes('isAutoRepeat')) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      // Electron sends no character for a key on its own; Enter and Space press buttons and boxes through it.
      if (keyCode === 'Enter' || keyCode === 'Space') wc.sendInputEvent({ type: 'char', keyCode, modifiers });
      if (!held) wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
      await sleep(80);
    };
    const button = (pattern, within = '.page') =>
      `[...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((b) => ${pattern}.test(b.innerText.trim()))`;
    const click = async (pattern, within) => {
      await until(button(pattern, within));
      await js(`const b = ${button(pattern, within)}; b.focus(); b.click();`);
      await sleep(50);
    };
    const title = (text) => until(`document.querySelector('.page h1')?.innerText.includes(${JSON.stringify(text)})`, `the page ${text}`);
    const sidebar = async (name) => {
      if (name === 'Progress Reports') {
        await js(`document.querySelector('.sidebar [aria-label="Expand sidebar"]')?.click()`);
        await js(`document.querySelector('.sidebar [aria-label="Expand Paperwork pages"]')?.click()`);
      }
      await click(`/^${name}$/`, '.sidebar');
    };
    const FOCUS = `(document.activeElement.getAttribute('aria-label') || document.activeElement.innerText || document.activeElement.tagName).trim().replace(/\\s+/g, ' ')`;
    const TAB = `document.querySelector('.snap-tab.active').innerText.replace(/\\s+.*/s, '')`;
    const DIALOGS = `document.querySelectorAll('dialog[open]').length`;
    const step = (name) => console.log(`- ${name}`);
    const shot = async (name) => {
      if (!process.env.SLP_KEYBOARD_SHOT) return;
      await sleep(400);
      fs.writeFileSync(path.join(process.env.SLP_KEYBOARD_SHOT, `${name}.png`), (await wc.capturePage()).toPNG());
    };

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    wc.focus();
    await until(`document.querySelector('.main .page')`);

    step('Caseload: Enter and Down go to the first row that is really listed');
    await sidebar('Caseload');
    // The shortcut only works once the page is up; a slow machine can take a moment.
    await until(`document.querySelector('.ro-search')`, 'the caseload search');
    await key('F', [CTRL]);
    await eq(FOCUS, 'Search caseload');
    await key('Enter');
    await title('Caseload');
    await js(`const s = document.querySelector('select[aria-label="Filter by grade"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '3'); s.dispatchEvent(new Event('change', { bubbles: true }));`);
    await key('Down');
    await eq(FOCUS, 'Bo Sample1', 'the grade filter counts');
    await eq(`[document.querySelector('.ro-search').value, document.querySelector('select[aria-label="Filter by grade"]').value]`, ['', '3']);
    await key('F', [CTRL]);
    await wc.insertText('sample');
    await key('Enter', ['shift']);
    await title('Caseload');
    await key('Enter');
    await title('Bo Sample1');
    await key('Escape');
    await title('Caseload');
    await eq(`document.querySelector('.ro-search').value`, 'sample', 'the search is still there');
    await eq(FOCUS, 'Bo Sample1');
    await key('F', [CTRL]);
    await wc.insertText('nobody');
    await key('Down');
    await key('Enter');
    await title('Caseload');
    await eq(FOCUS, 'Search caseload', 'no match, nowhere to go');
    await click('/^Clear filters$/');
    await key('F', [CTRL]);
    await wc.insertText('zed');
    await key('Enter');
    await title('Caseload');
    await key('Down');
    await eq(FOCUS, 'Dismissed (1)', 'the only match is in the closed section');
    await eq(`document.querySelector('.ro-section-btn').ariaExpanded`, 'false');
    await key('Enter');
    await key('F', [CTRL]);
    await key('Down');
    await eq(FOCUS, 'Zed Sample5');

    await click('/^Spreadsheet$/');
    await key('F', [CTRL]);
    await eq(`document.activeElement.matches('.table-toolbar input.search')`, true);
    await click('/^Roster$/');

    step('student page: arrows move between focused tabs, and between students elsewhere');
    await sidebar('Goals');
    await sidebar('Caseload');
    await js(`document.querySelector('.ro-name-btn').click()`);
    await title('Ada Sample0');
    await key('Right');
    await title('Bo Sample1');
    await js(`document.querySelector('[role="tab"][tabindex="0"]').focus()`);
    await key('Right');
    await eq(`[${TAB}, document.activeElement.ariaSelected]`, ['Sessions', 'true']);
    await key('F', [CTRL]);
    await eq(FOCUS, 'Search notes or goals');
    await shot('student-sessions');
    await key('Right');
    await eq(TAB, 'Sessions', 'arrows stay in the search box');
    await js(`document.querySelector('[role="tab"][tabindex="0"]').focus()`);
    await key('End');
    await eq(TAB, 'Paperwork');
    await key('Right');
    await eq(TAB, 'Overview', 'wraps');
    await key('Left');
    await eq(TAB, 'Paperwork');
    await key('F', [CTRL]);
    await eq(`document.activeElement.role`, 'tab', 'no search box here');
    await key('Home');
    await eq(TAB, 'Overview');
    await eq(`document.querySelectorAll('[role="tab"][tabindex="0"]').length`, 1);
    await title('Bo Sample1');
    await js(`document.activeElement.blur()`);
    await key('Left');
    await title('Ada Sample0');
    await js(`document.querySelector('[role="tab"][tabindex="0"]').focus()`);
    await key('Escape');
    await title('Caseload');

    step('Progress Reports: focus moves to the same box of a row still listed');
    await sidebar('Progress Reports');
    await key('F', [CTRL]);
    await eq(`document.activeElement.matches('.pr-search-wrap input.search')`, true);
    await click('/^All quarters$/');
    await key('F', [CTRL]);
    await eq(`document.activeElement.matches('.table-toolbar input.search')`, true);
    await click('/^Checklist$/');
    const box = (name, what) => `document.querySelector('[aria-label$="${what} for ${name}"]')`;
    const rows = `[...document.querySelectorAll('.pr-student-name')].map((x) => x.innerText.split(' ')[0])`;
    await click('/^To write/');
    const all = await js(`return ${rows}`);
    assert.deepEqual(all, ['Ada', 'Bo', 'Cy', 'Di', 'Ed']);
    await js(`${box('Cy Sample2', 'written')}.focus()`);
    await key('Space');
    await eq(rows, ['Ada', 'Bo', 'Di', 'Ed']);
    await eq(`document.activeElement === ${box('Di Sample3', 'written')}`, true, 'the row below');
    await js(`${box('Ed Sample4', 'written')}.focus()`);
    await key('Space');
    await eq(`document.activeElement === ${box('Di Sample3', 'written')}`, true, 'the last row goes to the one above');
    await js(`${box('Bo Sample1', 'sent')}.focus()`);
    await key('Space');
    await eq(`document.activeElement === ${box('Bo Sample1', 'sent')}`, true, 'a row that stays keeps the focus');
    await key('Space');
    await click('/^To send/');
    await eq(rows, ['Cy', 'Ed']);
    await js(`${box('Cy Sample2', 'sent')}.focus()`);
    await key('Space');
    await eq(`document.activeElement === ${box('Ed Sample4', 'sent')}`, true);
    await key('Space');
    await eq(FOCUS, 'To send 0', 'nothing left: the filter');
    await key('Tab');
    await eq(FOCUS, 'Done 2');
    await key('Enter');
    await js(`${box('Cy Sample2', 'written')}.focus()`);
    await key('Space');
    await eq(`document.activeElement === ${box('Ed Sample4', 'written')}`, true, 'unchecking too');
    await shot('progress-reports');

    step('goal drawer: Ctrl+Enter saves once, and only when it can');
    await sidebar('Goals');
    await click('/^Add goal$/');
    await until(`document.querySelector('.form-drawer[open]')`);
    await eq(`document.querySelector('.form-drawer-keys').innerText`, process.platform === 'darwin' ? 'Cmd+Enter to save' : 'Ctrl+Enter to save');
    const field = (label) => `[...document.querySelectorAll('.form-drawer label')].find((l) => l.innerText.startsWith(${JSON.stringify(label)})).querySelector('input, select, textarea')`;
    const set = (label, v) =>
      js(`const i = ${field(label)}; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), 'value').set.call(i, ${JSON.stringify(v)});
        i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); i.focus();`);
    await set('Full goal', 'Invented goal text');
    await key('Enter', [CTRL]);
    await eq(DIALOGS, 1, 'no student yet');
    await js(`${button('/^Cancel$/', '.form-drawer')}.focus()`);
    await key('Enter', [CTRL]);
    await eq(DIALOGS, 1, 'and it does not press a focused Cancel');
    await set('Student', 's0');
    await set('Goal', 'Goal 2');
    await shot('goal-drawer');
    for (let i = 0; i < 3; i++) {
      await key('Escape');
      await eq(DIALOGS, 2, 'Esc asks first');
      await key('Enter', [CTRL]);
      await eq(DIALOGS, 1, 'Ctrl+Enter there answers the question, Keep editing, and saves nothing');
    }
    await key('Escape');
    await js(`document.querySelectorAll('dialog[open]')[1].querySelector('.dlg').focus(); document.activeElement.blur()`);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))`);
    await eq(DIALOGS, 2, 'the drawer leaves the key to the question on top');
    await click('/^Keep editing$/', 'dialog[open]');
    const typed = `${field('Full goal')}.value`;
    await js(`${field('Full goal')}.focus()`);
    await key('Enter');
    await eq(typed.replace('.value', '.value.length > 18'), true, 'Enter alone is a new line');
    await key('Enter', [CTRL, 'shift']);
    await eq(DIALOGS, 1);
    await key('Enter', [CTRL, 'isAutoRepeat']);
    await eq(DIALOGS, 1, 'a key already held down saves nothing');
    await key('Enter', [CTRL]);
    await eq(DIALOGS, 0);
    await eq(FOCUS, 'Add goal', 'focus goes back');
    const goals = async () => {
      await click('/^Table$/');
      const n = await js(`return document.querySelectorAll('.grid tbody tr').length`);
      await click('/^Progress$/');
      return n;
    };
    assert.equal(await goals(), 7, 'one goal added');
    await click('/^Add goal$/');
    await until(`document.querySelector('.form-drawer[open]')`);
    await set('Student', 's1');
    await set('Goal', 'Goal 2');
    await set('Nickname', 'Invented two');
    await js(`${button('/^Add objective$/', '.form-drawer')}.click()`);
    await until(`document.querySelector('[aria-label="Objective 1 target"]')`);
    await js(`document.querySelector('[aria-label="Objective 1 target"]').focus()`);
    await key('Enter', [CTRL], true);
    await key('Enter', [CTRL, 'isAutoRepeat']);
    wc.sendInputEvent({ type: 'keyUp', keyCode: CTRL === 'meta' ? 'Meta' : 'Control' });
    await key('Enter', ['isAutoRepeat']);
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await eq(DIALOGS, 0, 'a key still held does not open the form again');
    assert.equal(await goals(), 8, 'saved once from a field with its own Enter');

    step('Sessions: Ctrl+F finds the table search, and Edit is always visible');
    await sidebar('Sessions');
    const before = await js(`return ${FOCUS}`);
    await key('F', [CTRL]);
    await eq(FOCUS, before, 'This week has no search');
    await click('/^Table$/');
    await key('F', [CTRL]);
    await eq(`document.activeElement.matches('.page input.search')`, true);
    await wc.insertText('cy');
    await key('F', [CTRL]);
    await eq(`getSelection().toString()`, 'cy', 'selected, ready to replace');
    const edit = `document.querySelector('td.sl-edit .btn')`;
    await eq(`[getComputedStyle(${edit}).opacity, ${edit}.getAttribute('aria-label').replace(/ on .*/, '')]`, ['1', 'Edit session for Cy Sample2']);
    await js(`document.querySelector('.page input.search').select()`);
    await wc.insertText('sample');
    await shot('sessions-table');
    if (process.env.SLP_KEYBOARD_SHOT) {
      await js(`document.querySelector('.app').dataset.theme = 'dark'`);
      await shot('sessions-table-dark');
      await sidebar('Goals');
      await js(`document.querySelector('.goal-row-open').click()`);
      await shot('goal-drawer-edit-dark');
      await js(`document.querySelector('.app').dataset.theme = 'light'`);
      win.setContentSize(500, 700);
      await shot('goal-drawer-narrow');
    }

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
