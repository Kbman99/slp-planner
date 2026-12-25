// Run by focusAndModalsR09R11.test.mjs: drives real Electron window for R09-04/05/06 and R11-03/06.
const fs = require('node:fs');
const path = require('node:path');

const dir = process.env.SLP_R09R11_TEST_DIR;

if (process.type === 'renderer') {
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
  const none = async () => {};
  window.desktop = {
    load: async () => {
      if (new URLSearchParams(location.search).has('seen')) {
        return { ...data, settings: { ...data.settings, tutorialSeen: true } };
      }
      return data;
    },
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
    report: { diagnostics: async () => ({}), names() {}, lastCrash: async () => '', send: none },
  };
} else {
  const assert = require('node:assert/strict');
  const { app, BrowserWindow, session } = require('electron');
  app.setPath('userData', path.join(dir, 'profile'));

  const run = async () => {
    const errors = [];
    session.defaultSession.webRequest.onBeforeRequest((d, done) => done({ cancel: /^(https?|wss?):/i.test(d.url) }));

    const win = new BrowserWindow({
      enableLargerThanScreen: true,
      show: false,
      width: 1280,
      height: 800,
      skipTaskbar: true,
      opacity: 0,
      webPreferences: {
        offscreen: true,
        preload: __filename,
        contextIsolation: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    });
    win.setIgnoreMouseEvents(true);
    win.setContentSize(1280, 800);
    const wc = win.webContents;
    wc.on('console-message', (e) => e.level === 'error' && errors.push(e.message));
    wc.on('page-title-updated', (e) => e.preventDefault());

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const js = (body) => wc.executeJavaScript(`(async () => { ${body} })()`);
    const eq = async (expr, expected, note) => assert.deepEqual(await js(`return (${expr})`), expected, note ?? expr);
    const until = async (expr, note = expr) => {
      const end = Date.now() + 8000;
      while (Date.now() < end) {
        if (await js(`return Boolean(${expr})`)) return;
        await sleep(30);
      }
      assert.fail(`timed out: ${note}`);
    };
    const key = async (keyCode, modifiers = []) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      if (keyCode === 'Enter' || keyCode === 'Space') wc.sendInputEvent({ type: 'char', keyCode, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
      await sleep(70);
    };
    const moveMouse = async (x, y, modifiers = []) => {
      wc.sendInputEvent({ type: 'mouseMove', x, y, modifiers });
      await sleep(25);
    };
    const step = (name) => console.log(`- ${name}`);

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    wc.focus();

    // --- R11-06: WelcomeIntro traps focus and marks background inert ---
    step('R11-06: WelcomeIntro traps Shift+Tab/Tab and Escape skips');
    await until(`document.querySelector('.welcome-curtain')`, 'welcome curtain mounted');
    await eq(`document.activeElement.classList.contains('welcome-curtain-cta')`, true, 'primary CTA focused on mount');
    await eq(`document.querySelector('.sidebar').inert`, true, 'sidebar inert behind curtain');
    await eq(`document.querySelector('.main').inert`, true, 'main inert behind curtain');

    // Shift+Tab from primary CTA -> Pip button
    await key('Tab', ['shift']);
    await eq(`document.activeElement.classList.contains('welcome-hero-stage')`, true, 'Shift+Tab reaches Pip button');

    // Shift+Tab past Pip button -> wraps to Skip for now (stays inside curtain)
    await key('Tab', ['shift']);
    await eq(`document.querySelector('.welcome-curtain').contains(document.activeElement)`, true, 'focus stays inside curtain');
    await eq(`document.activeElement.classList.contains('welcome-curtain-skip')`, true, 'Shift+Tab past first wraps to Skip');

    // Tab past Skip for now -> wraps back to Pip button
    await key('Tab');
    await eq(`document.activeElement.classList.contains('welcome-hero-stage')`, true, 'Tab past last wraps to Pip button');

    // Escape still skips and removes inert from background
    await key('Escape');
    await until(`!document.querySelector('.welcome-curtain')`, 'Escape dismisses welcome curtain');
    await eq(`document.querySelector('.sidebar').inert`, false, 'sidebar inert restored');
    await eq(`document.querySelector('.main').inert`, false, 'main inert restored');

    // --- R11-03: First Tab into collapsed sidebar keeps focus and outside click closes ---
    step('R11-03: First Tab into collapsed sidebar keeps focus and outside click closes');
    await wc.loadFile(path.join(dir, 'dist', 'index.html'), { search: 'seen=1' });
    wc.focus();
    await until(`document.querySelector('.sidebar.sb-dock') && document.querySelector('.main .page')`, 'fresh launch ready');
    await moveMouse(700, 300);
    await eq(`document.querySelector('.sidebar.sb-dock').dataset.expanded`, 'false');
    await key('Tab');
    await until(`document.querySelector('.sidebar.sb-dock').dataset.expanded === 'true'`, 'first Tab expands sidebar');
    await eq(`document.querySelector('.sidebar.sb-dock').contains(document.activeElement)`, true, 'focus stays inside sidebar');
    await eq(`document.activeElement.classList.contains('sb-btn')`, true, 'focus lands on Dashboard button');
    wc.sendInputEvent({ type: 'mouseDown', x: 700, y: 300, button: 'left', clickCount: 1 });
    await sleep(30);
    wc.sendInputEvent({ type: 'mouseUp', x: 700, y: 300, button: 'left', clickCount: 1 });
    await until(`document.querySelector('.sidebar.sb-dock').dataset.expanded === 'false'`, 'outside click closes focus-expanded sidebar');

    // --- R09-06: FormDrawer drag selection out onto backdrop must NOT trigger Cancel ---
    step('R09-06: FormDrawer drag selection onto backdrop does not cancel; backdrop click still cancels');
    await js(`document.querySelector('.sidebar [aria-label="Caseload"]').click()`);
    await until(`document.querySelector('.page h1')?.innerText.includes('Caseload')`, 'Caseload page');
    await js(`[...document.querySelectorAll('.page button')].find((b) => /Add student/i.test(b.innerText)).click()`);
    await until(`document.querySelector('dialog.form-drawer[open]')`, 'Add student FormDrawer open');

    // Focus first text input and type a name
    const inputBox = await js(`
      const inp = document.querySelector('dialog.form-drawer[open] input[type="text"], dialog.form-drawer[open] input:not([type])');
      inp.focus();
      const r = inp.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `);
    await wc.insertText('Maya');
    await sleep(40);
    // Drag from inside input out to dimmed backdrop at x=40, y=inputBox.y (left of drawer)
    wc.sendInputEvent({ type: 'mouseDown', x: inputBox.x, y: inputBox.y, button: 'left', clickCount: 1 });
    await sleep(25);
    await moveMouse(40, inputBox.y, ['leftButtonDown']);
    await sleep(25);
    wc.sendInputEvent({ type: 'mouseUp', x: 40, y: inputBox.y, button: 'left', clickCount: 1 });
    await sleep(100);
    await eq(`document.querySelectorAll('dialog[open]').length`, 1, 'drawer stays open and no discard prompt after drag-out');
    await eq(`Boolean(document.querySelector('dialog.form-drawer[open]'))`, true, 'FormDrawer still open');

    // Clear the input back to clean and click directly on the backdrop -> drawer closes
    await js(`
      const inp = document.querySelector('dialog.form-drawer[open] input[type="text"], dialog.form-drawer[open] input:not([type])');
      inp.focus();
      inp.select();
    `);
    await key('Backspace');
    await sleep(40);
    wc.sendInputEvent({ type: 'mouseDown', x: 40, y: inputBox.y, button: 'left', clickCount: 1 });
    await sleep(25);
    wc.sendInputEvent({ type: 'mouseUp', x: 40, y: inputBox.y, button: 'left', clickCount: 1 });
    await until(`!document.querySelector('dialog.form-drawer[open]')`, 'direct backdrop click still closes clean FormDrawer');
    // Park cursor away from the 68px sidebar rail so hover-expand doesn't capture Escape later.
    await moveMouse(700, 300);

    // --- R09-04 & R09-05: AvailabilityBrushes category name restore + hue popover focus restore ---
    step('R09-04 & R09-05: AvailabilityBrushes blank name restores saved text and hue popover restores focus');
    await js(`document.querySelector('.sb-brand-toggle')?.click()`);
    await until(`document.querySelector('button[aria-label="Expand Calendar pages"]')`, 'Calendar disclosure');
    await js(`document.querySelector('button[aria-label="Expand Calendar pages"]').click()`);
    await until(`document.querySelector('#sb-sub-calendar')`, 'Calendar submenu');
    await js(`[...document.querySelectorAll('#sb-sub-calendar button')].find((b) => b.innerText.trim() === 'Availability').click()`);
    await until(`document.querySelector('.av-brushes')`, 'Availability brushes');
    await until(`document.querySelector('.sidebar.sb-dock').dataset.expanded === 'false'`, 'sidebar overlay closed before brush checks');

    await js(`[...document.querySelectorAll('.av-brushes button')].find((b) => /Edit categories/i.test(b.innerText)).click()`);
    await until(`document.querySelector('.av-cat-list')`, 'Category editor list');

    // R09-04: Clear first category name and Tab away -> saved name restored
    const origName = await js(`return document.querySelector('.av-cat-name').value`);
    assert.ok(origName.length > 0, 'category has initial name');
    await js(`
      const inp = document.querySelector('.av-cat-name');
      inp.focus();
      inp.select();
    `);
    await key('Backspace');
    await eq(`document.querySelector('.av-cat-name').value`, '', 'input is temporarily empty before blur');
    await key('Tab');
    await eq(`document.querySelector('.av-cat-name').value`, origName, 'blank commit restores saved category name');

    // Whitespace-only commit also restores saved name
    await js(`
      const inp = document.querySelector('.av-cat-name');
      inp.focus();
      inp.select();
    `);
    await wc.insertText('   ');
    await key('Tab');
    await eq(`document.querySelector('.av-cat-name').value`, origName, 'whitespace-only commit restores saved category name');

    // Valid rename still saves
    await js(`
      const inp = document.querySelector('.av-cat-name');
      inp.focus();
      inp.select();
    `);
    await wc.insertText('Reading block');
    await key('Tab');
    await eq(`document.querySelector('.av-cat-name').value`, 'Reading block', 'valid rename persists');

    // R09-05: Open color popover with keyboard, press Escape -> focus returns to .av-hue-btn
    await js(`document.querySelector('.av-hue-btn').focus()`);
    await key('Enter');
    await until(`document.querySelector('.av-hue-pop')`, 'hue popover opened');
    await eq(`document.querySelector('.av-hue-pop').contains(document.activeElement)`, true, 'focus moved into hue popover');
    await key('Escape');
    await until(`!document.querySelector('.av-hue-pop')`, 'Escape closes hue popover');
    await eq(`document.activeElement === document.querySelector('.av-hue-btn')`, true, 'Escape restores focus to .av-hue-btn');

    // R09-05: Open color popover again, choose a color via keyboard -> focus returns to .av-hue-btn
    await key('Enter');
    await until(`document.querySelector('.av-hue-pop')`, 'hue popover reopened');
    await js(`document.querySelector('.av-hue-pop .av-hue[aria-pressed="false"]').focus()`);
    await key('Enter');
    await until(`!document.querySelector('.av-hue-pop')`, 'picking color closes hue popover');
    await eq(`document.activeElement === document.querySelector('.av-hue-btn')`, true, 'picking color restores focus to .av-hue-btn');

    // Outside click closes popover without stealing focus back to .av-hue-btn
    await key('Enter');
    await until(`document.querySelector('.av-hue-pop')`, 'hue popover opened for outside click');
    const nameRect = await js(`
      const r = document.querySelector('.av-cat-name').getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `);
    wc.sendInputEvent({ type: 'mouseDown', x: nameRect.x, y: nameRect.y, button: 'left', clickCount: 1 });
    await sleep(30);
    wc.sendInputEvent({ type: 'mouseUp', x: nameRect.x, y: nameRect.y, button: 'left', clickCount: 1 });
    await until(`!document.querySelector('.av-hue-pop')`, 'outside click closes hue popover');
    await eq(`document.activeElement === document.querySelector('.av-cat-name')`, true, 'outside click does not steal focus back to .av-hue-btn');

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
