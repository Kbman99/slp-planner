// Run by quickJump.test.mjs: the Electron side, used both as the main process and as the window's preload.
// Set SLP_JUMP_SHOTS to a folder to keep pictures of each state.
const path = require('node:path');
const fs = require('node:fs');
const dir = process.env.SLP_JUMP_TEST_DIR;

if (process.type === 'renderer') {
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
  const none = async () => {};
  window.__saves = 0;
  window.__counts = [];
  window.desktop = {
    load: async () => data,
    apply: async () => void window.__saves++,
    replaceAll: async () => void window.__saves++,
    appVersion: async () => '0.0.0',
    isDev: async () => false,
    backupStatus: none,
    lock: { status: async () => ({ enabled: false, unlocked: true }) },
    updates: { state: async () => ({ status: 'idle' }), check: none, install: none, onState: () => () => {} },
    telemetry: { consent: async () => ({ value: false, changed: false }), setConsent: none, track: (key) => void window.__counts.push(key), pending: async () => ({ counts: {}, sessionSteps: [] }) },
    report: { diagnostics: async () => ({}), names() {}, lastCrash: async () => '', send: none },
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
      show: false, width: 1280, height: 860, skipTaskbar: true, opacity: 0,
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
    const until = async (expr) => {
      for (let i = 0; i < 200; i++) {
        if (await js(`return Boolean(${expr})`)) return;
        await sleep(25);
      }
      throw new Error(`Timed out waiting for ${expr}\n${errors.join('\n')}\n${await js('return document.body.innerText.slice(0, 800)')}`);
    };
    const eq = async (expr, expected, message) => assert.deepEqual(await js(`return ${expr}`), expected, message ?? expr);
    const key = async (keyCode, modifiers = []) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      if (keyCode === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r', modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
      await sleep(80);
    };
    const type = async (text) => {
      await wc.insertText(text);
      await sleep(80);
    };
    const click = (text, within = 'document') =>
      js(`const b = [...${within}.querySelectorAll('button')].filter((b) => b.checkVisibility()).find((b) => b.innerText.trim() === ${JSON.stringify(text)}); if (!b) throw new Error('No button ' + ${JSON.stringify(text)}); b.focus(); b.click();`);
    const shot = async (name) => {
      if (!process.env.SLP_JUMP_SHOTS) return;
      await sleep(350);
      fs.writeFileSync(path.join(process.env.SLP_JUMP_SHOTS, `${name}.png`), (await wc.capturePage()).toPNG());
    };
    const MOD = process.platform === 'darwin' ? 'meta' : 'control';
    const JUMP = `document.querySelector('.qj-overlay[open]')`;
    const FIELD = `document.querySelector('.qj-field input')`;
    const PICKED = `document.querySelector('.qj-item[aria-selected="true"] .qj-label')?.innerText`;
    const TITLE = `document.querySelector('.page h1')?.innerText`;
    const step = (name) => console.log(`- ${name}`);
    const open = async () => {
      await key('K', [MOD]);
      await until(JUMP);
    };
    const go = async (text) => {
      await open();
      await type(text);
      await key('Enter');
      await until(`!${JUMP}`);
    };

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    wc.focus();
    await until(`document.querySelector('.main .page')`);
    await shot('sidebar');

    step('opens from the keys and the sidebar, one at a time, and gives focus back');
    const opener = `document.querySelector('.qj-open')`;
    await js(`${opener}.focus(); ${opener}.click()`);
    await until(JUMP);
    await eq(`document.activeElement === ${FIELD}`, true);
    await eq(`${JUMP}.matches(':modal')`, true);
    await shot('pages');
    for (const k of ['K', 'L', 'F']) await key(k, [MOD]);
    await eq(`document.querySelectorAll('dialog[open]').length`, 1);
    await eq(`document.querySelectorAll('.qj').length`, 1);
    await key('Escape');
    await until(`!${JUMP}`);
    await eq(`document.activeElement === ${opener}`, true);

    step('arrows move and wrap, and the selected row stays in view');
    await open();
    await eq(PICKED, 'Dashboard');
    await key('Up');
    await eq(PICKED, 'Customize');
    const inView = `(() => { const r = document.querySelector('.qj-item[aria-selected="true"]').getBoundingClientRect(); const l = document.querySelector('.qj-list').getBoundingClientRect(); return r.top >= l.top && r.bottom <= l.bottom; })()`;
    await eq(inView, true);
    await key('Down');
    await eq(PICKED, 'Dashboard');
    await eq(`document.querySelector('.qj-list').scrollTop`, 0);
    await eq(`document.getElementById(${FIELD}.getAttribute('aria-activedescendant')).innerText.startsWith('Dashboard')`, true);
    await type('zzz');
    await shot('none');
    await eq(`document.querySelector('.qj-none').innerText.includes('No student or page matches “zzz”.')`, true);
    await key('Enter');
    await eq(`Boolean(${JUMP})`, true, 'Enter with nothing to choose does nothing');
    await key('Escape');

    step('a page, then a student');
    await go('billing');
    await until(`${TITLE}?.includes('Billing')`);
    await open();
    await type('garcia');
    await shot('students');
    await key('Down');
    await key('Enter');
    await until(`document.querySelector('.snap-bar')`);
    await eq(`${TITLE}.includes('Emma Garcia')`, true);
    await key('Escape');

    step('logging a session keeps the page it was started from');
    await go('goals');
    await until(`${TITLE} === 'Goals'`);
    await go('log leo');
    await until(`document.querySelector('.main').innerText.includes('Draft saves automatically')`);
    await eq(`document.querySelector('.main').innerText.includes('Leo Park')`, true);
    await shot('logger');
    step('from inside the logger, keys stay in the dialog and the first page is still the way back');
    await open();
    await type('leo');
    await key('Enter', [MOD]);
    await eq(`document.querySelectorAll('dialog[open]').length`, 1, 'Ctrl+Enter did not finalize behind it');
    await key('Escape');
    await until(`!${JUMP}`);
    await eq(`document.querySelector('.main').innerText.includes('Draft saves automatically')`, true, 'Esc closed only the dialog');
    await go('log session for emma');
    await until(`document.querySelector('.main').innerText.includes('Emma Garcia')`);
    await key('Escape');
    await until(`${TITLE} === 'Goals'`);

    step('an initial eval opens, and opens again once closed');
    const DRAWER = `document.querySelector('dialog.form-drawer[open], dialog.ls-panel[open]')`;
    for (let i = 0; i < 3; i++) {
      await go('vance');
      await until(DRAWER);
      await key('K', [MOD]);
      await eq(`Boolean(${JUMP})`, false, 'not over an open form');
      await key('Escape');
      await until(`!${DRAWER}`);
    }

    step('not over the tour');
    await go('settings');
    await until(`${TITLE} === 'Settings'`);
    await js(`const s = document.createElement('section'); s.className = 'welcome-tour'; s.id = 'fake-tour'; document.body.append(s);`);
    await key('K', [MOD]);
    await eq(`Boolean(${JUMP})`, false);
    await js(`document.getElementById('fake-tour').remove()`);

    step('a click chooses; narrow and dark');
    win.setContentSize(760, 600);
    await js(`document.documentElement.classList.add('dark'); document.querySelector('.app').dataset.theme = 'dark'`);
    await eq(`${opener}.offsetHeight < 40`, true, 'the sidebar button stays on one line');
    await open();
    await type('nadia');
    await shot('narrow-dark');
    await eq(`document.querySelector('.qj').scrollWidth <= document.querySelector('.qj').clientWidth`, true);
    await js(`[...document.querySelectorAll('.qj-item')].find((r) => r.innerText.includes('Nadia Quill')).click()`);
    await until(`!${JUMP} && document.querySelector('.snap-bar')`);

    step('nothing typed is counted or stored');
    const kept = await js(`return JSON.stringify([window.__counts, Object.entries(localStorage), Object.entries(sessionStorage)])`);
    assert.doesNotMatch(kept, /garcia|emma|nadia|vance|quick|jump|zzz/i);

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
