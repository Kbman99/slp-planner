// Run by iepAgendaSearch.test.mjs: the Electron side, used both as the main process and as the window's preload.
// Set SLP_IEP_SHOTS to a folder to keep pictures of each state.
const path = require('node:path');
const fs = require('node:fs');
const dir = process.env.SLP_IEP_TEST_DIR;

if (process.type === 'renderer') {
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
  const none = async () => {};
  window.__saves = 0;
  window.desktop = {
    load: async () => data,
    apply: async ops => {
      window.__saves++;
      const row = ops.upserts.find(r => r.c === 'students' && r.id === 'emma-b');
      if (row) window.__emma = JSON.parse(row.data);
    },
    replaceAll: async () => void window.__saves++,
    appVersion: async () => '0.0.0',
    isDev: async () => false,
    backupStatus: none,
    lock: { status: async () => ({ enabled: false, unlocked: true }) },
    openLink: async url => { window.__opened = url; },
    updates: { state: async () => ({ status: 'available', manualMac: true, supported: true, version: '2.0.0' }), check: none, install: none, onState: () => () => {} },
    telemetry: { consent: async () => ({ value: false, changed: false }), setConsent: none, track() {}, pending: async () => ({ counts: {}, sessionSteps: [] }) },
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
      if (!process.env.SLP_IEP_SHOTS) return;
      await sleep(350);
      fs.writeFileSync(path.join(process.env.SLP_IEP_SHOTS, `${name}.png`), (await wc.capturePage()).toPNG());
    };
    const ROWS = `[...document.querySelectorAll('.iep-agenda .iep-row strong')].map((e) => e.innerText)`;
    const SEARCH = `document.querySelector('.page input.search')`;
    const DRAWER = `document.querySelector('dialog.form-drawer[open]')`;
    const CONFIRM = `document.querySelector('[data-area="confirm_dialog"]')`;
    const TITLE = `document.querySelector('.page h1')?.innerText`;
    const EMMA = 'Emma Garcia (born 9/21/2018)';
    const toIep = async () => {
      await js(`document.querySelector('.sidebar [aria-label="Paperwork"]').click()`);
      await until(`document.querySelector('.iep-agenda')`);
    };
    const step = (name) => console.log(`- ${name}`);

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    wc.focus();
    await until(`document.querySelector('.main .page')`);
    step('the sidebar opens Meetings');
    await until(`document.querySelector('.dash')`);
    await toIep();
    await shot('agenda');

    step('both shortcuts reach the search, typing filters, Esc clears');
    for (const mod of ['control', 'meta']) {
      await js(`document.activeElement.blur()`);
      await key('F', [mod]);
      await eq(`document.activeElement === ${SEARCH}`, true, `${mod}+F`);
    }
    await type('garcia');
    await eq(ROWS, ['Emma Garcia (born 3/4/2018)', EMMA, 'Emma Garcia (initial eval)']);
    await shot('search');
    await key('Escape');
    await eq(`${SEARCH}.value`, '');
    await eq(`${ROWS}.length`, 4 + 1, 'all back, the completed one folded away');

    step('empty states');
    await type('zzz');
    await eq(`document.querySelector('.iep-search-status').innerText`, 'No students match “zzz”.');
    await key('Escape');
    await type('nadia');
    await shot('empty');
    await click('Add a meeting');
    await until(DRAWER);
    await eq(`${DRAWER}.querySelector('select').value`, 'nadia');
    await key('F', ['control']);
    await eq(`${DRAWER}.contains(document.activeElement)`, true, 'Ctrl+F leaves an open form alone');
    await key('Escape');
    await until(`!${DRAWER}`);

    step('Enter goes to the first match, then opens it; closing returns there');
    await key('F', ['control']);
    await type('born 9');
    await eq(ROWS, [EMMA]);
    await key('Enter');
    await eq(`document.activeElement.className`, 'iep-row');
    await eq(`Boolean(${DRAWER})`, false);
    await key('Enter');
    await until(DRAWER);
    await eq(`${DRAWER}.querySelector('select').value`, 'emma-b');
    await eq(`${DRAWER}.querySelector('select').selectedOptions[0].text`, EMMA, 'the form tells them apart too');
    await shot('form');
    const size = await js(`const r = ${DRAWER}.querySelector('.iep-form-links button').getBoundingClientRect(); return r.height;`);
    assert.ok(size >= 32, `link is ${size}px tall`);

    step('an edited meeting asks before leaving, and nothing is saved');
    await js(`const box = ${DRAWER}.querySelector('.iep-prep input'); box.click();`);
    await click('Open student page', DRAWER);
    await until(CONFIRM);
    await shot('guard');
    await eq('document.activeElement.innerText', 'Keep editing', 'a stray Enter keeps the edit');
    await key('Enter');
    await until(`!${CONFIRM}`);
    await eq(`${DRAWER}.querySelector('.iep-prep input').checked`, true, 'the edit is still there');
    await click('Open student page', DRAWER);
    await until(CONFIRM);
    await click('Leave', CONFIRM);
    await until(`!document.querySelector('dialog[open]') && document.querySelector('.snap-bar')`);
    await eq(`${TITLE}.includes('Emma Garcia')`, true);

    await eq('window.__saves', 0, 'searching, opening and leaving wrote nothing');
    step('new and recorded IEPs keep independent dates, services and eligibility');
    await click('Update IEP');
    await until(DRAWER);
    await js(`
      window.fields = () => [...document.querySelectorAll('.ih-editor input, .ih-editor select')];
      window.values = () => fields().map(el => el.type === 'checkbox' ? el.checked : el.value);
      window.fill = values => fields().forEach((el, i) => {
        if (el.type === 'checkbox') {
          if (el.checked !== values[i]) el.click();
        } else {
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, values[i]);
          el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
        }
      });
    `);
    const proposed = ['2025-05-01', '2026-04-30', '45', '3', 'Monthly', 'Group', 'AU', 'SI', true];
    const original = ['2024-05-01', '2025-04-30', '20', '1', 'Yearly', 'Individual', 'SLD', 'OHI', false];
    await js(`fill(${JSON.stringify(proposed)})`);
    await click('Record current IEP');
    await eq('values()', ['', '2027-05-01', '30', '2', 'Weekly', '', 'SI', '', false]);
    await js(`fill(${JSON.stringify(original)})`);
    await click('Back to new IEP');
    await eq('values()', proposed);
    await click('Record current IEP');
    await eq('values()', original);
    await click('Save current IEP');
    await until('window.__emma?.ieps?.[0]?.serviceMinutes === 20');
    await eq('window.__emma.serviceMinutes', 30);
    await eq('values()', proposed);
    await click('Save IEP');
    await until('window.__emma?.speechOnly && window.__emma.ieps.length === 2');
    await eq('[__emma.caseManager, __emma.caseManagerStaffId]', ['Taylor Lee', '']);
    await eq(`document.querySelector('.snap-overview-grid').innerText.includes('Taylor Lee (Speech only)')`, true);
    await click('Undo', "document.querySelector('.undo-toast')");
    await until('window.__emma.ieps.length === 1');
    await eq('[__emma.speechOnly, __emma.caseManager, __emma.caseManagerStaffId, __emma.serviceMinutes]',
      [false, 'Jordan West', 'west', 30]);
    await js('window.__saves = 0');

    step('an untouched form goes straight to the re-eval or the initial eval');
    const openRow = async (name) => {
      await toIep();
      await js(`[...document.querySelectorAll('.iep-row')].find((r) => r.querySelector('strong').innerText === ${JSON.stringify(name)}).click()`);
      await until(DRAWER);
    };
    await openRow('Leo Park');
    await click('Open re-eval', DRAWER);
    await until(`${DRAWER}?.innerText.includes("Leo Park's re-eval")`);
    await eq(`Boolean(${CONFIRM})`, false);
    await click('Cancel', DRAWER);
    await openRow('Emma Garcia (initial eval)');
    await click('Open initial eval', DRAWER);
    await until(`${DRAWER}?.querySelector('.ie-form')`);
    await click('Cancel', DRAWER);
    await sleep(700);
    await eq('window.__saves', 0, 'searching, opening and leaving wrote nothing');

    step('a filter never hides a meeting just saved');
    await toIep();
    await key('F', ['control']);
    await type('emma');
    await js(`[...document.querySelectorAll('.page-actions button')].find((b) => b.innerText.trim() === 'Add meeting').click()`);
    await until(DRAWER);
    await js(`const s = ${DRAWER}.querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'nadia'); s.dispatchEvent(new Event('change', { bubbles: true }));`);
    await click('Save meeting', DRAWER);
    await until(`!${DRAWER}`);
    await eq(`${SEARCH}.value`, '');
    await eq(`${ROWS}.includes('Nadia Quill')`, true);
    await until('window.__saves > 0');

    step('Ctrl+F follows the view');
    await click('Table');
    await until(`document.querySelector('.page table')`);
    await key('F', ['control']);
    await eq(`document.activeElement === ${SEARCH}`, true);

    step('a completed ARD updates Caseload with immediate Undo and a Goals handoff');
    await click('Agenda');
    await key('F', ['control']);
    await type('leo');
    await js(`document.querySelector('[data-area="completed-meetings"] .iep-row').click()`);
    await until(DRAWER);
    await click('Update Leo’s dates', DRAWER);
    await until(`!${DRAWER} && document.querySelector('.undo-toast')`);
    await click('Undo', "document.querySelector('.undo-toast')");
    await js(`document.querySelector('[data-area="completed-meetings"] .iep-row').click()`);
    await until(DRAWER);
    await eq(`[...${DRAWER}.querySelectorAll('button')].find((b) => b.textContent.includes('Update Leo')).disabled`, false);
    await click('Update IEP', DRAWER);
    await until(`document.querySelector('.ih-editor[open]')`);
    await click('Cancel', "document.querySelector('.ih-editor')");
    await until(`!document.querySelector('.ih-editor') && ${DRAWER}`);
    await click('Review goals', DRAWER);
    const onGoals = `document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim().startsWith('Goals')`;
    await until(onGoals);
    await click('Paperwork', "document.querySelector('[role=tablist]')");
    await until(`document.querySelector('.pw-item.pw-done .pw-summary')`);
    await js(`document.querySelector('.pw-item.pw-done .pw-summary').click()`);
    await click('Update Leo’s dates');
    await until(`document.querySelector('.undo-toast .undo-btn')`);
    await click('Review goals');
    await until(onGoals);

    step('save a dated IEP, inspect the frozen goals and undo both changes');
    await click('Overview', "document.querySelector('[role=tablist]')");
    await until(`document.querySelector('.ih-history')`);
    await click('Update IEP');
    await until(`document.querySelector('.ih-editor[open]')`);
    for (const [w, h] of [[1440, 900], [1000, 640]]) {
      win.setContentSize(w, h);
      await shot(`iep-${w}x${h}`);
      await eq(`${DRAWER}.querySelector('.ls-body').scrollWidth <= ${DRAWER}.querySelector('.ls-body').clientWidth`, true);
    }
    await js(`const input = ${DRAWER}.querySelector('input[aria-label="Service minutes"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '45');
      input.dispatchEvent(new Event('input', { bubbles: true }));`);
    await click('Save IEP', DRAWER);
    await until(`document.querySelector('.ih-past')`);
    await eq(`document.querySelector('.snap-overview-grid').innerText.includes('45 min')`, true);
    await js(`document.querySelectorAll('.ih-past, .ih-past details').forEach(d => d.open = true)`);
    await eq(`document.querySelector('.ih-past').innerText.includes('Use first and last.')`, true);
    await click('Undo', "document.querySelector('.undo-toast')");
    await until(`!document.querySelector('.ih-past')`);
    await eq(`document.querySelector('.snap-overview-grid').innerText.includes('30 min')`, true);

    if (process.env.SLP_IEP_SHOTS) {
      await toIep();
      await click('Agenda');
      await key('F', ['control']);
      await type('garcia');
      await js(`document.querySelector('.app').dataset.theme = 'dark'`);
      win.setSize(900, 700);
      await shot('dark-narrow');
    }
    step('unsigned Mac settings offer a manual download and backup steps');
    await js(`document.querySelector('.sidebar [aria-label="Settings"]').click()`);
    await until(`document.body.innerText.includes('New version available (2.0.0)')`);
    await eq(`document.body.innerText.includes('Open Anyway') && !document.body.innerText.includes('Restart to update')`, true);
    await click('Open download page');
    await eq('window.__opened', 'https://github.com/kbman99/slp-planner/releases/latest');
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
