// Run by snapshotAndStaffR08.test.mjs: Electron main + preload script verifying R08-01 through R08-12.
const path = require('node:path');
const fs = require('node:fs');
const dir = process.env.SLP_R08_TEST_DIR;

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
    const win = new BrowserWindow({
      enableLargerThanScreen: true,
      show: false,
      width: 1280,
      height: 860,
      skipTaskbar: true,
      opacity: 0,
      webPreferences: { preload: __filename, contextIsolation: false, sandbox: false, backgroundThrottling: false },
    });
    win.setSize(1280, 860);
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
    const key = async (keyCode, modifiers = []) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      if (keyCode === 'Enter' || keyCode === 'Space') wc.sendInputEvent({ type: 'char', keyCode, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
      await sleep(80);
    };
    const button = (pattern, within = '.page') =>
      `[...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((b) => ${pattern}.test(b.innerText.trim()))`;
    const click = async (pattern, within = '.page') => {
      await until(button(pattern, within), `button ${pattern} in ${within}`);
      await js(`const b = ${button(pattern, within)}; b.focus(); b.click();`);
      await sleep(60);
    };
    const title = (text) => until(`document.querySelector('.page h1')?.innerText.includes(${JSON.stringify(text)})`, `page ${text}`);
    const sidebar = async (name, group) => {
      await js(`document.querySelector('.sidebar [aria-label="Expand sidebar"]')?.click()`);
      if (group) {
        await js(`document.querySelector(${JSON.stringify(`.sidebar [aria-label="Expand ${group} pages"]`)})?.click()`);
        await sleep(30);
      }
      await click(`/^${name}$/`, '.sidebar');
    };
    const setSelect = async (selector, value) => {
      await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
      await js(`const s = document.querySelector(${JSON.stringify(selector)});
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)});
        s.dispatchEvent(new Event('change', { bubbles: true }));`);
      await sleep(60);
    };
    const step = (name) => console.log(`- ${name}`);

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    wc.focus();
    await until(`document.querySelector('.main .page')`);

    // --- R08-10 & R08-11: StaffLog empty Expanded view & accessible filter labels ---
    step('R08-10 & R08-11: StaffLog empty Expanded view and filter aria-labels');
    await sidebar('Staff log', 'Contacts');
    await title('Staff Contact Log');
    await eq(`document.querySelector('select[aria-label="Filter by staff member"]') !== null`, true, 'table staff filter aria-label');
    await eq(`document.querySelector('select[aria-label="Filter by contact type"]') !== null`, true, 'table type filter aria-label');
    await click('/^Expanded$/');
    await eq(`document.querySelector('select[aria-label="Filter by staff member"]') !== null`, true, 'feed staff filter aria-label');
    await eq(`document.querySelector('select[aria-label="Filter by contact type"]') !== null`, true, 'feed type filter aria-label');
    await eq(
      `document.querySelector('.clog-feed-wrap p.muted')?.innerText`,
      'No staff contacts yet. Use Log contact after you talk with a teacher.',
      'empty Expanded view does not blame filters',
    );
    await click('/^Rows$/');

    // --- R08-09: Logging a contact while filtered follows the chosen staff member ---
    step('R08-09: StaffLog follows newly logged contact when staff filter is active');
    await setSelect('select[aria-label="Filter by staff member"]', 'st-1');
    await click('/^Log contact$/');
    await until(`document.querySelector('.form-drawer[open]')`);
    await setSelect('.form-drawer select', 'st-2');
    await js(`const ta = document.querySelector('.form-drawer textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'Met with Mr. Chen');
      ta.dispatchEvent(new Event('input', { bubbles: true }));`);
    await click('/^Save contact$/', '.form-drawer');
    await until(`!document.querySelector('.form-drawer[open]')`);
    await eq(`document.querySelector('select[aria-label="Filter by staff member"]').value`, 'st-2', 'filter updated to logged staff');
    await eq(`document.querySelectorAll('.grid tbody tr').length`, 1, 'new contact is visible');
    await eq(`document.querySelector('.grid tbody tr td.k-longtext textarea')?.value`, 'Met with Mr. Chen');

    // Check R08-10 when contacts exist but filter excludes them
    await click('/^Expanded$/');
    await setSelect('select[aria-label="Filter by staff member"]', 'st-1');
    await eq(
      `document.querySelector('.clog-feed-wrap p.muted')?.innerText`,
      'No staff contacts match your filters.',
      'filtered Expanded view mentions filters when contacts exist',
    );
    await click('/^Rows$/');
    await setSelect('select[aria-label="Filter by staff member"]', '');

    // --- R08-11: StaffLog DataTable delete aria-label & confirm dialog ---
    step('R08-11: StaffLog delete button aria-label and confirm dialog');
    await eq(
      `document.querySelector('.grid tbody tr button.del')?.getAttribute('aria-label')`,
      "Delete Mr. Chen's staff contact",
    );
    await js(`document.querySelector('.grid tbody tr button.del').click()`);
    await until(`document.querySelector('dialog[open] h2')`);
    await eq(`document.querySelector('dialog[open] h2')?.innerText`, "Delete Mr. Chen's staff contact?");
    await click('/^Cancel$/', 'dialog[open]');
    await until(`!document.querySelector('dialog[open]')`);

    // --- R08-12 & R08-01: Delete Mr. Chen in StaffInfo, then check orphan contact in StaffLog ---
    step('R08-12: StaffInfo delete button aria-label and confirm dialog name the person');
    await click('/^Staff contact info$/');
    await title('Staff Contact Info');
    const chenDel = `[...document.querySelectorAll('.grid tbody tr')].find((r) => r.querySelector('input')?.value === 'Mr. Chen')?.querySelector('button.del')`;
    await until(chenDel, 'Mr. Chen delete button');
    await eq(`${chenDel}.getAttribute('aria-label')`, "Delete Mr. Chen's contact info");
    await js(`${chenDel}.click()`);
    await until(`document.querySelector('dialog[open] h2')`);
    await eq(`document.querySelector('dialog[open] h2')?.innerText`, "Delete Mr. Chen's contact info?");
    await click('/^Delete$/', 'dialog[open]');
    await until(`!document.querySelector('dialog[open]')`);

    step('R08-01: StaffLog shows Unknown staff instead of raw uid for deleted staff');
    await click('/^Staff contact log$/');
    await title('Staff Contact Log');
    await until(`document.querySelector('.grid tbody tr select')`);
    await eq(
      `(() => { const s = document.querySelector('.grid tbody tr td.k-select select'); return s.options[s.selectedIndex]?.textContent; })()`,
      'Unknown staff',
      'deleted staff shows Unknown staff, not raw id',
    );
    await eq(
      `document.querySelector('.grid tbody tr button.del')?.getAttribute('aria-label')`,
      "Delete Unknown staff's staff contact",
    );

    // --- R08-02, R08-04, R08-05, R08-07, R08-08 on Ada Alpha's Snapshot ---
    step('R08-02, R08-04, R08-05, R08-07, R08-08: Snapshot shortcuts, goal titles, and relative date wording');
    await sidebar('Caseload');
    await title('Caseload');
    await click('/Ada Alpha/');
    await title('Ada Alpha');

    // R08-08: Transfer IEP due today/tomorrow uses "today" / "in 1 day" (never "in 0 days" or "in 1 days")
    await eq(
      `(() => {
        const txt = [...document.querySelectorAll('.snap-overview-grid dt')].find((d) => d.innerText === 'Transfer IEP')?.nextElementSibling?.innerText ?? '';
        return /(today|in 1 day|in 2 days)$/.test(txt) && !/in [01] days/.test(txt);
      })()`,
      true,
      'Transfer IEP uses singular/today wording',
    );

    // R08-07: Last contact logged today reads "today", not "0 days ago"
    await js(`document.querySelector('.snap-profile-details summary').click()`);
    await sleep(40);
    await eq(
      `[...document.querySelectorAll('.snap-profile-grid dt')].find((d) => d.innerText === 'Last contact')?.nextElementSibling?.innerText.includes('today')`,
      true,
      'Last contact logged today says today',
    );
    await eq(
      `document.querySelector('.snap-profile-grid')?.innerText.includes('0 days ago')`,
      false,
      'no "0 days ago" in profile',
    );

    // R08-02: Modified arrow keys do NOT switch students; plain Right does
    await js(`document.activeElement?.blur()`);
    await key('Right', ['shift']);
    await title('Ada Alpha');
    await key('Right', ['control']);
    await title('Ada Alpha');
    await key('Right', ['alt']);
    await title('Ada Alpha');

    // R08-05: Goals tab Progress view uses goalTitle opening words, not "Untitled goal"
    await click('/^Goals/');
    await until(`document.querySelector('.snap-goal-nick')`);
    await eq(
      `document.querySelector('.snap-goal-nick')?.innerText`,
      'Produce initial /r/ in single words with eighty…',
      'Goal without nickname shows opening words of fullGoal',
    );

    // R08-04: Sessions tab uses goalTitle, not "Goal 1 · Goal 1"
    await click('/^Sessions/');
    await until(`document.querySelector('.snap-session-goal-line strong')`);
    await eq(
      `document.querySelector('.snap-session-goal-line strong')?.innerText`,
      'Goal 1 · Produce initial /r/ in single words with eighty…',
      'Sessions tab shows goalTitle instead of Goal 1 · Goal 1',
    );

    // Plain Right switches to Bo Beta
    await js(`document.activeElement?.blur()`);
    await key('Right');
    await title('Bo Beta');

    // --- R08-06: Reactivate dialog title for student with only a last name ---
    step('R08-06: Reactivate dialog uses computed name when firstName is blank');
    await js(`document.activeElement?.blur()`);
    await key('Right');
    await title('Vega');
    await click('/Reactivate/');
    await until(`document.querySelector('dialog[open] h2')`);
    await eq(`document.querySelector('dialog[open] h2')?.innerText`, 'Reactivate Vega?');
    await click('/^Cancel$/', 'dialog[open]');
    await until(`!document.querySelector('dialog[open]')`);

    // --- R08-03: Esc on Edit drawer opened from Initial Evals stays on student page ---
    step('R08-03: Esc on Edit drawer opened via params.edit=1 closes drawer without leaving student page');
    await sidebar('Initial Evals', 'Paperwork');
    await title('Initial Evals');
    await click('/Add to caseload/');
    await click('/Add IEP dates/');
    await title('Cora Gamma');
    await until(`document.querySelector('.form-drawer[open]')`, 'Edit student drawer');
    await js(`document.querySelector('.form-drawer footer button.btn')?.focus()`);
    await key('Escape');
    await until(`!document.querySelector('.form-drawer[open]')`, 'drawer closed');
    await sleep(100);
    await eq(`document.querySelector('.page h1')?.innerText.includes('Cora Gamma')`, true, 'stayed on Cora Gamma after Esc');

    assert.deepEqual(outbound, [], 'nothing tried to reach the web');
    assert.deepEqual(errors, [], 'no console errors');
    console.log('all r08 checks passed');
  };

  app.whenReady().then(run).then(
    () => app.exit(0),
    (e) => {
      console.log(e.stack);
      app.exit(1);
    },
  );
}
