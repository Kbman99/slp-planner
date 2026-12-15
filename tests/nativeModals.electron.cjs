// Run by nativeModals.test.mjs: the Electron side, used both as the main process and as the window's preload.
const path = require('node:path');
const fs = require('node:fs');
const dir = process.env.SLP_MODAL_TEST_DIR;

if (process.type === 'renderer') {
  const { ipcRenderer } = require('electron');
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
  const none = async () => {};
  const t = (window.__t = {
    consent: new URLSearchParams(location.search).has('ask') ? null : false,
    answers: [],
    sent: [],
    failSend: false,
    /** While true, each PDF waits for its own finish() or fail(). */
    holdPdf: false,
    pdfs: [],
    urls: new Set(),
    prints: 0,
  });
  window.print = () => t.prints++;
  const { createObjectURL, revokeObjectURL } = URL;
  URL.createObjectURL = (b) => {
    const url = createObjectURL.call(URL, b);
    t.urls.add(url);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    t.urls.delete(url);
    revokeObjectURL.call(URL, url);
  };
  window.desktop = {
    load: async () => data,
    apply: none,
    replaceAll: none,
    saveFile: async () => false,
    savePdf: async () => {
      throw new Error('EBUSY: synthetic');
    },
    previewPdf: async () => {
      if (t.holdPdf) await new Promise((finish, fail) => t.pdfs.push({ finish, fail: () => fail(new Error('synthetic')) }));
      return ipcRenderer.invoke('pdf');
    },
    appVersion: async () => '0.0.0',
    isDev: async () => false,
    backupStatus: none,
    lock: { status: async () => ({ enabled: false, unlocked: true }) },
    updates: { state: async () => ({ status: 'idle' }), check: none, install: none, onState: () => () => {} },
    telemetry: {
      consent: async () => ({ value: t.consent, changed: false }),
      setConsent: async (yes) => {
        t.answers.push(yes);
        return true;
      },
      track() {},
      pending: async () => ({ counts: {}, sessionSteps: [] }),
    },
    report: {
      diagnostics: async () => ({}),
      names() {},
      lastCrash: async () => '',
      send: async (report) => {
        await new Promise((r) => setTimeout(r, 50));
        if (t.failSend) throw new Error('Synthetic failure');
        t.sent.push(report);
        return { id: 'TEST-1' };
      },
    },
  };
} else {
  const assert = require('node:assert/strict');
  const { app, BrowserWindow, ipcMain, session } = require('electron');
  app.setPath('userData', path.join(dir, 'profile'));
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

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
      webPreferences: { preload: __filename, contextIsolation: false, sandbox: false, plugins: true, backgroundThrottling: false },
    });
    // Windows and macOS clamp a new window to the screen (CI runners have small ones); resizing afterwards isn't clamped.
    win.setSize(1280, 860);
    // Shown but see-through, and without taking focus: a hidden window draws no frames, and dialogs close on a frame.
    win.setIgnoreMouseEvents(true);
    win.showInactive();
    const wc = win.webContents;
    const errors = [];
    wc.on('console-message', (e) => e.level === 'error' && errors.push(e.message));
    ipcMain.handle('pdf', () => wc.printToPDF({ pageSize: 'Letter', printBackground: true }));

    const js = (code) => wc.executeJavaScript(`(async () => { ${code} })()`);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (expr, what = expr) => {
      for (let i = 0; i < 200; i++) {
        if (await js(`return Boolean(${expr})`)) return;
        await sleep(25);
      }
      const at = await js('return document.body.innerText.slice(0, 600)');
      throw new Error(`Timed out waiting for ${what}\n${errors.join('\n')}\n${at}`);
    };
    const eq = async (expr, expected, message) => assert.deepEqual(await js(`return ${expr}`), expected, message ?? expr);
    const key = async (keyCode, modifiers = []) => {
      wc.focus();
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
      await sleep(80);
    };
    const OPEN = `[...document.querySelectorAll('dialog[open]')].map((d) => d.dataset.area || d.querySelector('.dlg')?.dataset.area || d.ariaLabel)`;
    /** Which of those is painted at the center of the window. */
    const TOP = `(() => { const d = document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('dialog'); return d?.dataset.area || d?.querySelector('.dlg')?.dataset.area || d?.ariaLabel || ''; })()`;
    const FOCUS = `(document.activeElement.getAttribute('aria-label') || document.activeElement.innerText || document.activeElement.tagName).trim()`;
    const clickText = (text, within = 'document') =>
      js(`const b = [...${within}.querySelectorAll('button')].find((b) => b.innerText.trim() === ${JSON.stringify(text)}); if (!b) throw new Error('No button ' + ${JSON.stringify(text)}); b.focus(); b.click();`);
    const TITLE = `document.querySelector('.snap-bar') && document.querySelector('.page h1')?.innerText`;
    const step = (name) => console.log(`- ${name}`);

    const start = async (search = '') => {
      await wc.loadFile(path.join(dir, 'dist', 'index.html'), { search });
      wc.focus();
      await until(`document.querySelector('.main .page')`);
    };
    const toStudent = async () => {
      await clickText('Caseload', `document.querySelector('.sidebar, nav')`).catch(() => clickText('Caseload'));
      await until(`document.querySelector('.main .ro-name, .main .name-link, .main table button')`);
      await js(`(document.querySelector('.main .ro-name, .main .name-link') ?? document.querySelector('.main table button')).click()`);
      await until(TITLE, 'a student page');
      // The synthetic row click does not transfer keyboard focus from the sidebar.
      await js(`document.querySelector('.snap-back').focus()`);
    };

    step('the usage question has to be answered');
    await start('?ask=1');
    await until(`document.querySelector('dialog[open]')`);
    await eq(TOP, 'Share anonymous usage data?');
    await eq('document.activeElement.tagName', 'DIALOG', 'no answer starts focused, so a stray Enter chooses nothing');
    for (let i = 0; i < 3; i++) await key('Escape');
    await js(`document.activeElement.blur()`);
    for (let i = 0; i < 3; i++) await key('Escape');
    await js(`document.querySelector('dialog').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    await key('L', ['control']);
    await eq(OPEN, ['Share anonymous usage data?']);
    await eq('document.querySelector("dialog").matches(":modal")', true);
    await eq('document.activeElement.tagName', 'DIALOG');
    await eq('__t.answers', []);
    await clickText('No thanks');
    await until(`!document.querySelector('dialog')`);
    await eq('__t.answers', [false]);

    await start();
    await toStudent();
    const name = await js(`return ${TITLE}`);

    step('dismissal: focus, page shortcuts, Esc');
    const dismiss = `[...document.querySelectorAll('.page button')].find((b) => /^Dismiss/.test(b.innerText.trim()))`;
    await js(`const b = ${dismiss}; b.focus(); b.click();`);
    await until(`document.querySelector('dialog[open]')`);
    await eq(TOP, 'dismiss_dialog');
    await eq('document.activeElement.type', 'date');
    await js(`document.querySelector('dialog .btn-primary').focus()`);
    for (const k of ['Right', 'Left']) await key(k);
    for (const k of ['F', 'L', 'P']) await key(k, ['control']);
    await eq(OPEN, ['dismiss_dialog']);
    await eq(TITLE, name, 'arrow keys stayed in the dialog');
    await eq('__t.prints', 0);
    await key('Escape');
    await until(`!document.querySelector('[data-area="dismiss_dialog"]')`, 'Esc closed the dismissal dialog');
    await eq(OPEN, []);
    await eq(TITLE, name, 'Esc closed only the dialog');
    await until(`document.activeElement === ${dismiss}`, 'focus is back on the button');

    step('a report opens above the print preview');
    const printBtn = `document.querySelector('[aria-label="Print this page"]')`;
    await js(`${printBtn}.focus(); ${printBtn}.click(); ${printBtn}.click();`);
    await until(`document.querySelector('.pv-cover.is-done')`);
    await eq('__t.urls.size', 1);
    await eq(FOCUS, 'Print…');
    await sleep(400);
    await clickText('Save PDF');
    await until(`document.querySelector('.pv-foot')?.innerText.includes('Report this')`);
    await js(`const b = [...document.querySelectorAll('.pv-foot button')].find((b) => b.innerText === 'Report this'); b.focus(); b.click(); b.click();`);
    await until(`document.querySelectorAll('dialog[open]').length === 2`);
    await eq(TOP, 'report_dialog');
    await eq('document.activeElement.tagName', 'TEXTAREA');
    await key('Escape');
    await until(`!document.querySelector('[data-area="report_dialog"]')`, 'Esc closed the report');
    await eq(OPEN, ['print_preview'], 'Esc closed only the report');
    await eq(FOCUS, 'Report this');

    step('a failed report keeps what was typed and can be sent again');
    await clickText('Report this');
    await until(`document.querySelectorAll('dialog[open]').length === 2`);
    await js(`__t.failSend = true`);
    await wc.insertText('Synthetic note');
    const report = `document.querySelector('[data-area="report_dialog"]')`;
    await clickText('Send report', report);
    await until(`document.querySelector('.lock-error')`);
    await eq(`${report}.querySelector('textarea').value`, 'Synthetic note');
    await until(`${FOCUS} === 'Send report'`, 'focus back on Send');
    await js(`__t.failSend = false; document.activeElement.click()`);
    await until(`${report}?.innerText.includes('TEST-1')`);
    await until(`${FOCUS} === 'Close'`, 'focus on Close');
    await eq('__t.sent.length', 1);
    await key('Escape');
    await until(`!document.querySelector('[data-area="report_dialog"]')`, 'Esc closed the report');
    await eq(OPEN, ['print_preview']);
    await eq('__t.urls.size', 1);
    await key('Escape');
    await until(`!document.querySelector('dialog[open]')`, 'Esc closed the print preview');
    await eq(OPEN, []);
    await eq('__t.urls.size', 0, 'the pages were let go');
    await until(`document.activeElement === ${printBtn}`, 'focus back on Print');
    await eq(TITLE, name);

    step('a report that names a student waits until the name is taken out');
    await js(`document.querySelector('.sidebar, nav').querySelectorAll('.footer-btn').forEach((b) => /bug/i.test(b.innerText) && b.click())`);
    await until(report);
    await wc.insertText('Save failed');
    await js(`${report}.querySelector('textarea').focus()`);
    await wc.insertText(`It broke for ${name.split(' ')[0]} today`);
    const send = `[...${report}.querySelectorAll('button')].find((b) => b.innerText === 'Send bug report')`;
    await until(`${report}.querySelector('.report-pii')`);
    await eq(`${send}.disabled`, true);
    await clickText('Replace with “[private]”', report);
    await until(`!${send}.disabled`);
    await eq(`${report}.querySelector('textarea').value`, 'It broke for [private] today');
    await until(`${FOCUS} === 'Send bug report'`, 'focus on Send');
    await eq(`/not to your school or district.*90 days/s.test(${report}.innerText)`, true);
    await js(`${send}.click()`);
    await until(`${report}?.innerText.includes('TEST-1')`);
    await eq('__t.sent[1].message', 'It broke for [private] today');
    await eq(`'screenshot' in __t.sent[1]`, false);
    await key('Escape');
    await until(`!document.querySelector('dialog[open]')`, 'Esc closed the bug report');
    await eq(OPEN, []);

    step('print previews asked for together, abandoned, or failing');
    await js(`__t.holdPdf = true`);
    for (let i = 0; i < 3; i++) await key('P', ['control']);
    await eq('__t.pdfs.length', 1, 'one at a time');
    // Leave before it is ready: the result must not open anywhere or keep its pages.
    await key('Escape');
    await until(`!(${TITLE})`, 'leaving the student page');
    await js(`__t.pdfs[0].finish()`);
    await sleep(900);
    await eq(OPEN, []);
    await eq('__t.urls.size', 0);
    await toStudent();
    await key('P', ['control']);
    await eq('__t.pdfs.length', 2);
    await key('Escape');
    await until(`!(${TITLE})`, 'leaving the student page');
    await js(`__t.pdfs[1].fail()`);
    await sleep(100);
    await eq('__t.prints', 0, 'a failure after leaving does not print some other page');
    await toStudent();
    await key('P', ['control']);
    await js(`__t.pdfs[2].fail()`);
    await until("document.querySelector('[role=alertdialog]')?.innerText.includes('district-approved')");
    await eq('__t.prints', 0);
    await clickText('Print', "document.querySelector('[role=alertdialog]')");
    await until('__t.prints === 1', 'the fallback print window');
    await js(`__t.holdPdf = false`);
    await key('P', ['control']);
    await until(`document.querySelector('.print-preview[open]')`);
    await key('P', ['control']);
    await eq('__t.urls.size', 1);
    // The page goes away under an open preview.
    await js(`[...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Dashboard').click()`);
    await until(`!document.querySelector('dialog')`);
    await eq('__t.urls.size', 0);

    step('feedback from the sidebar');
    const feedback = `[...document.querySelectorAll('.footer-btn')].find((b) => /feedback/i.test(b.innerText))`;
    await js(`${feedback}.focus(); ${feedback}.click()`);
    await until(`document.querySelector('dialog[open]')`);
    await eq('document.activeElement.tagName', 'TEXTAREA');
    await js(`document.querySelector('dialog').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    await until(`!document.querySelector('dialog')`);
    await eq(`document.activeElement === ${feedback}`, true);

    step('undo does not fire behind a modal');
    await clickText('Contacts');
    await until(`document.querySelector('.page h1')?.textContent.includes('Caregiver Contact Log')`);
    await clickText('Expanded');
    const deleteContact = `document.querySelector('.clog-item button[title="Delete contact"]')`;
    await until(deleteContact);
    await js(`${deleteContact}.click()`);
    const undoButton = `document.querySelector('.undo-toast .undo-btn')`;
    await until(undoButton);
    await js(`${feedback}.focus(); ${feedback}.click()`);
    await until(`document.querySelector('dialog[open]')`);
    await js(`document.querySelector('dialog[open] button').focus()`);
    await key('Z', ['control']);
    await eq(`Boolean(${undoButton})`, true, 'Ctrl+Z leaves the background undo ready');
    await key('Escape');
    await until(`!document.querySelector('dialog')`);
    await key('Z', ['control']);
    await eq(`Boolean(${undoButton})`, false, 'Ctrl+Z still works when the modal is closed');

    assert.deepEqual(outbound, [], 'nothing tried to reach the web');
    const unexpected = errors.filter((m) => !/Print preview failed|PDF not saved from preview/.test(m));
    assert.deepEqual(unexpected, []);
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
