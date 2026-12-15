// Run by availabilityGroup.test.mjs: the Electron side, used both as the main process and as the window's preload.
// Set SLP_AVAILABILITY_SHOTS to a folder to also save pictures of each state.
const path = require('node:path');
const fs = require('node:fs');
const dir = process.env.SLP_AVAILABILITY_TEST_DIR;
const shots = process.env.SLP_AVAILABILITY_SHOTS;

if (process.type === 'renderer') {
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
  data.settings.theme = new URLSearchParams(location.search).get('theme') ?? 'light';
  const none = async () => {};
  window.desktop = {
    load: async () => data,
    apply: none,
    replaceAll: none,
    saveFile: async () => false,
    appVersion: async () => '0.0.0',
    isDev: async () => false,
    backupStatus: none,
    lock: { status: async () => ({ enabled: false, unlocked: true }) },
    updates: { state: async () => ({ status: 'idle' }), check: none, install: none, onState: () => () => {} },
    telemetry: { consent: async () => ({ value: false, changed: false }), setConsent: none, track() {}, pending: async () => ({ counts: {}, sessionSteps: [] }) },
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
      show: false, width: 1366, height: 768, useContentSize: true, skipTaskbar: true, opacity: 0,
      webPreferences: { preload: __filename, contextIsolation: false, sandbox: false, backgroundThrottling: false },
    });
    // Windows and macOS clamp a new window to the screen (CI runners have small ones); resizing afterwards isn't clamped.
    win.setContentSize(1366, 768);
    win.setIgnoreMouseEvents(true);
    win.showInactive();
    const wc = win.webContents;
    const errors = [];
    wc.on('console-message', (e) => e.level === 'error' && errors.push(e.message));

    const js = (code) => wc.executeJavaScript(`(async () => { ${code} })()`);
    const get = (expr) => js(`return ${expr}`);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (expr) => {
      for (let i = 0; i < 200; i++) {
        if (await get(`Boolean(${expr})`)) return;
        await sleep(25);
      }
      throw new Error(`Timed out waiting for ${expr}\n${errors.join('\n')}\n${await get('document.body.innerText.slice(0, 600)')}`);
    };
    const eq = async (expr, expected, message) => assert.deepEqual(await get(expr), expected, message ?? expr);
    const key = async (keyCode, modifiers = []) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      if (keyCode === 'Space') wc.sendInputEvent({ type: 'char', keyCode, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
      await sleep(80);
    };
    const step = (name) => console.log(`- ${name}`);
    const shot = async (name) => {
      if (!shots) return;
      await sleep(250);
      fs.writeFileSync(path.join(shots, `${name}.png`), (await wc.capturePage()).toPNG());
    };
    const button = (text, within = 'document') => `[...${within}.querySelectorAll('button')].find((b) => b.innerText.trim() === ${JSON.stringify(text)})`;
    const click = async (text, within) => {
      await js(`const b = ${button(text, within)}; if (!b) throw new Error('No button ' + ${JSON.stringify(text)}); b.focus(); b.click();`);
      await sleep(60);
    };
    const find = async (text) => {
      await js(`document.querySelector('.av-filters .search').focus(); document.querySelector('.av-filters .search').select()`);
      if (text) await wc.insertText(text);
      else await key('Escape');
      await sleep(60);
    };
    const grade = async (value) => {
      await js(`const s = document.querySelector('[aria-label="Filter by grade"]');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)});
        s.dispatchEvent(new Event('change', { bubbles: true }))`);
      await sleep(60);
    };
    const toggle = async (id) => {
      await js(`const b = document.querySelector('[data-student="${id}"]'); b.focus({ preventScroll: true }); b.click()`);
      await sleep(60);
    };
    const ROWS = `[...document.querySelectorAll('.av-row .av-name')].map((e) => e.textContent)`;
    const CHIPS = `[...document.querySelectorAll('.av-chips .ls-chip > span')].map((e) => e.textContent)`;
    const FOCUS = `(document.activeElement.getAttribute('aria-label') ?? document.activeElement.innerText ?? '').trim()`;
    const DIALOGS = `document.querySelectorAll('dialog[open]').length`;
    const DRAWER = `document.querySelector('.form-drawer')`;
    const CONFIRM = `document.querySelector('[data-area="confirm_dialog"]')`;
    /** The focused element is fully visible: nothing pinned is painted over it. */
    const CLEAR = `(() => { const a = document.activeElement, r = a.getBoundingClientRect();
      return [[r.left + 2, r.top + 2], [r.right - 2, r.bottom - 2]].every(([x, y]) => a.contains(document.elementFromPoint(x, y))); })()`;

    const openAvailability = async () => {
      await js(`const b = [...document.querySelectorAll('.sidebar button, nav button')].find((b) => b.innerText.trim() === 'Calendar'); b.click()`);
      await until(button('Availability'));
      await click('Availability');
      await until(`document.querySelector('.av-grid')`);
    };
    const start = async (theme = 'light') => {
      await wc.loadFile(path.join(dir, 'dist', 'index.html'), { search: `?theme=${theme}` });
      wc.focus();
      await until(`document.querySelector('.main .page')`);
      await openAvailability();
    };

    await start();
    const everyone = await get(`${ROWS}.length`);

    step('reaching students');
    await shot('01-calm');
    await eq(`document.querySelector('.av-scroll').scrollWidth <= document.querySelector('.av-scroll').clientWidth + 1`, true, 'the default day fits the frame');
    await eq(`getComputedStyle(document.querySelector('.av-scroll')).borderBottomLeftRadius !== '0px'`, true, 'schedule has a rounded frame');
    await eq(`document.querySelector('.av-group-bar')`, null, 'no group tools until someone is picked');
    await click('Go to students');
    await eq('document.activeElement.type', 'checkbox');
    await eq(CLEAR, true, 'the first student is not under the pinned header');
    await eq(`(() => { const h = document.querySelectorAll('.av-section'); return Math.abs(h[h.length - 1].getBoundingClientRect().top - document.querySelector(".av-ticks th").getBoundingClientRect().bottom) < 1 })()`, true, "Students sits right below the header");
    const first = await get(FOCUS);
    await key('Down');
    assert.notEqual(await get(FOCUS), first, 'arrow keys walk the Group column');
    await key('Up');
    await eq(FOCUS, first);

    step('search: names without accents, grades, nobody, Esc');
    await key('F', ['control']);
    await eq('document.activeElement.type', 'search');
    await wc.insertText('jose');
    await sleep(60);
    assert.ok((await get(ROWS)).length > 0 && (await get(ROWS)).every((r) => /jos[eé]/i.test(r)), 'José is found without the accent');
    await find('grade 3');
    await eq(`[...document.querySelectorAll('.av-grade-name')].map((i) => i.value)`, ['3rd'], 'the grade row comes along');
    assert.ok((await get(ROWS)).includes('Farah Aziz'));
    await find('zzzz');
    await eq(ROWS, []);
    await eq(`document.querySelector('.av-empty p').textContent`, 'No students match.');
    await shot('02-none');
    await key('Escape');
    await eq(`${ROWS}.length`, everyone);
    await eq('Object.values(sessionStorage).join().includes("zzzz")', false, 'searches are not stored');

    step('a group picked across filters');
    await find('farah');
    await key('Return');
    await eq(FOCUS, 'Pick Farah Aziz for a group');
    await key('Space');
    await eq(CHIPS, ['Farah A.']);
    await find('gabriel');
    await key('Return');
    await key('Space');
    await grade('4');
    await eq(`document.querySelector('.av-filters .search').value`, 'gabriel');
    await eq(ROWS, [], 'name and grade narrow together');
    await find('');
    await toggle('harlow');
    await eq(CHIPS, ['Farah A.', 'Gabriel S.', 'Harlow J.'], 'every pick stays, shown or not');
    await eq(`document.querySelector('.av-open .av-label').textContent`, 'Open for all 3');
    await shot('03-group');

    step('compare schedules without painting and return with the group intact');
    await click('Find a group time');
    await eq(`document.querySelector('.av-brushes')`, null);
    await eq(`document.querySelectorAll('.av-grade-name').length`, 0);
    await eq(CHIPS, ['Farah A.', 'Gabriel S.', 'Harlow J.']);
    await eq(`document.querySelector('.av-grid').getAttribute('aria-readonly')`, 'true');
    const comparedSlot = `document.querySelector('.av-row td[data-c="0"]')`;
    const previousSlot = await get(`${comparedSlot}.getAttribute('aria-label')`);
    await js(`${comparedSlot}.focus()`);
    await key('Space');
    await eq(`${comparedSlot}.getAttribute('aria-label')`, previousSlot);
    await click('Edit schedules');
    await eq(`!!document.querySelector('.av-brushes')`, true);
    await eq(CHIPS, ['Farah A.', 'Gabriel S.', 'Harlow J.']);

    step('only the picked rows');
    await click('Show only picked');
    await eq(ROWS, ['Farah Aziz', 'Harlow Jensen', 'Gabriel Santos']);
    await eq(`document.querySelectorAll('.av-grade-name').length`, 0);
    await shot('04-only-picked');
    await toggle('harlow');
    await eq(FOCUS, 'Pick Gabriel Santos for a group', 'focus moves to a row that is still there');
    await click('Show only picked');
    await eq(`${ROWS}.length`, everyone);
    await js(`document.querySelector('.av-chips button').focus(); document.activeElement.click()`);
    await eq(FOCUS, 'Unpick Gabriel Santos');
    await js(`document.activeElement.click()`);
    await eq(FOCUS, 'Find a student by name, grade or teacher');
    await toggle('farah');
    await eq(`${ROWS}.length`, everyone, 'a new first pick starts from the whole list');
    await click('Clear');

    step('ticking down the list keeps rows under the pointer');
    await click('Go to students');
    await js(`document.querySelector('.av-scroll').scrollTop += 120`);
    const ids = await get(`[...document.querySelectorAll('[data-student]')].map((b) => b.dataset.student)`);
    for (const id of ids.slice(4, 14)) {
      const top = `Math.round(document.querySelector('[data-student="${id}"]').getBoundingClientRect().top)`;
      const before = await get(top);
      await toggle(id);
      const moved = Math.abs((await get(top)) - before);
      if (id !== ids[4]) assert.ok(moved <= 1, `${id} moved ${moved}px`);
    }
    await shot('05-many');

    step('keyboard painting on filtered rows');
    await click('Clear');
    await find('farah');
    const cell = (c) => `document.querySelector('.av-row td[data-c="${c}"]')`;
    await js(`${button('Lunch')}.click()`);
    await js(`${cell(0)}.focus()`);
    await key('Right');
    await key('Right');
    await eq(CLEAR, true);
    await key('Right', ['shift']);
    await key('Return');
    const painted = await get(`[2, 3].map((c) => document.querySelector('.av-row td[data-c="' + c + '"]').getAttribute('aria-label'))`);
    assert.ok(painted.every((l) => /^Farah Aziz, every day .*Lunch \(exception\)$/.test(l)), painted.join('\n'));
    await find('');
    await eq(`document.querySelector('td[data-c][tabindex="0"]').getAttribute('aria-label')`, painted[1], 'the grid keeps its place by student');
    await eq(`document.querySelectorAll('.av-cell[aria-label*="exception"][aria-label*="Lunch"]').length`, 2, 'only the shown student was painted');
    await js(`document.querySelector('td[data-c][tabindex="0"]').focus()`);
    for (let i = 0; i < 8; i++) await key('Up');
    await eq(CLEAR, true, 'moving up stops below the pinned header');
    await js(`document.querySelector('.av-scroll').scrollLeft = 400`);
    await key('Home');
    await eq(CLEAR, true, 'the first slot is not under the name column');

    step('enrollment is checked for the viewed date');
    await find('');
    await toggle('sofia');
    await toggle('farah');
    await eq(CHIPS, ['Sofia M.', 'Farah A.']);
    const day = await get(`[...document.querySelectorAll('.av-days button')].slice(-1)[0].innerText.trim()`);
    await js(`[...document.querySelectorAll('.av-days button')].slice(-1)[0].click()`);
    await sleep(60);
    await eq(CHIPS, ['Sofia M. · Not enrolled on this date', 'Farah A.'], day);
    await eq(`document.querySelectorAll('.av-open td.all').length`, 0, 'no shared time is suggested');
    await shot('06-enrollment');
    await js(`document.querySelector('[aria-label="Unpick Sofia Marchetti"]').click()`);
    await toggle('gabriel');

    step('closing an untouched plan keeps the group');
    await grade('3');
    // The plan starts at the first opening long enough for a session (30 minutes); with 5-minute slots shorter ones are listed too.
    const suggested = await get(`[...document.querySelectorAll('.av-group-bar p strong')].map((s) => s.textContent).find((t) => {
      const m = /^(\\d+):(\\d+)–(\\d+):(\\d+)$/.exec(t); if (!m) return false;
      const toMin = (h, mm) => ((+h % 12) + (+h < 7 ? 12 : 0)) * 60 + +mm;
      return toMin(m[3], m[4]) - toMin(m[1], m[2]) >= 30;
    })`);
    await click('Plan group session');
    await until(DRAWER);
    await eq(`document.querySelectorAll('.form-drawer .ls-chip').length`, 2);
    const startAt = await get(`${DRAWER}.querySelector('input[type="time"]').value`);
    assert.ok(suggested.startsWith(`${Number(startAt.slice(0, 2)) % 12 || 12}:${startAt.slice(3)}`), `${startAt} starts the first open time, ${suggested}`);
    await key('Escape');
    await eq(DIALOGS, 0, 'one Esc, no question');
    await eq(CHIPS, ['Farah A.', 'Gabriel S.']);
    await eq(FOCUS, 'Plan group session');
    await eq(`document.querySelector('[aria-label="Filter by grade"]').value`, '3');

    step('closing a changed plan asks first');
    const note = async (text) => {
      await js(`${DRAWER}.querySelector('textarea').focus(); ${DRAWER}.querySelector('textarea').select()`);
      await wc.insertText(text);
    };
    const noteIs = `${DRAWER}?.querySelector('textarea').value`;
    await click('Plan group session');
    await until(DRAWER);
    await note('Synthetic note');
    // Keep editing, again and again: Chromium must not shut the drawer behind React's back.
    for (let i = 0; i < 3; i++) {
      await key('Escape');
      await until(CONFIRM);
      await eq(FOCUS, 'Keep editing');
      if (!i) await shot('07-discard');
      await key('Escape');
      await until(`!${CONFIRM}`);
      await eq(`${DRAWER}.open`, true);
      await eq(noteIs, 'Synthetic note');
    }
    await js(`${DRAWER}.click()`);
    await until(CONFIRM);
    await click('Keep editing', CONFIRM);
    await js(`${DRAWER}.querySelector('[aria-label="Close"]').click()`);
    await until(CONFIRM);
    await click('Discard plan', CONFIRM);
    await until(`!${DRAWER}`);
    await eq(CHIPS, ['Farah A.', 'Gabriel S.'], 'discarding keeps the group');
    await click('Plan group session');
    await until(DRAWER);
    await note('x');
    await key('Backspace');
    await click('30 min', DRAWER);
    await key('Escape');
    await eq(DIALOGS, 0, 'a change put back is not a change');

    step('a planned group clears the picks; other plans do not');
    const plans = await get(`document.querySelectorAll('.av-plan-row').length`);
    await js(`${button('Plan session', `document.querySelector('.page-head')`)}.click()`);
    await until(DRAWER);
    await js(`const s = document.querySelector('#plan-student'); s.focus(); s.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    await until(`document.querySelector('.sp-option[data-value="june"]')`);
    await js(`document.querySelector('.sp-option[data-value="june"]').click()`);
    await click('Plan session', DRAWER);
    await until(`!${DRAWER}`);
    await eq(`document.querySelectorAll('.av-plan-row').length`, plans + 1);
    await eq(CHIPS, ['Farah A.', 'Gabriel S.']);
    await click('Plan group session');
    await until(DRAWER);
    await click('Plan session', DRAWER);
    await until(`!${DRAWER}`);
    await eq(`document.querySelectorAll('.av-plan-row').length`, plans + 2);
    await eq(`document.querySelector('.av-group-bar')`, null);
    await eq(FOCUS, 'Find a student by name, grade or teacher');
    assert.match(await get(`document.querySelector('.av-filter-note').textContent`), /^Group planned for .+ Picks cleared\.$/);
    await shot('08-planned');

    step('editing a plan');
    await toggle('farah');
    const row = `document.querySelector('.av-plan-row')`;
    await js(`${row}.focus(); ${row}.click()`);
    await until(DRAWER);
    await key('Escape');
    await eq(DIALOGS, 0);
    await eq(`document.activeElement === ${row}`, true);
    await js(`${row}.click()`);
    await until(DRAWER);
    await note('Edited');
    await click('Cancel', DRAWER);
    await until(CONFIRM);
    await eq(`document.getElementById(${CONFIRM}.closest('dialog').getAttribute('aria-labelledby'))?.textContent`, 'Discard unsaved changes?');
    await click('Keep editing', CONFIRM);
    await click('Save plan', DRAWER);
    await until(`!${DRAWER}`);
    await eq(CHIPS, ['Farah A.'], 'saving an edit leaves the picks');

    step('coming back to the page');
    await find('farah');
    await click('Caseload');
    await until(`!document.querySelector('.av-grid')`);
    await openAvailability();
    await eq(CHIPS, ['Farah A.']);
    await eq(`document.querySelector('[aria-label="Filter by grade"]').value`, '3');
    await eq(`document.querySelector('.av-filters .search').value`, '');

    step('repeated Esc also guards unsaved student and goal changes');
    for (const [page, action, selector] of [
      ['Caseload', 'Add student', 'input[data-initial-focus]'],
      ['Goals', 'Add goal', '.goal-full-text'],
    ]) {
      if (page === 'Goals' && !(await get(`Boolean(${button(page, 'document.querySelector(".sidebar")')})`))) await click('Students');
      await click(page);
      await until(button(action, `document.querySelector('.main')`));
      await click(action, `document.querySelector('.main')`);
      await until(DRAWER);
      const field = `${DRAWER}.querySelector(${JSON.stringify(selector)})`;
      await js(`${field}.focus()`);
      await wc.insertText('Synthetic unsaved edit');
      for (let i = 0; i < 3; i++) {
        await key('Escape');
        await until(CONFIRM);
        await key('Escape');
        await until(`!${CONFIRM}`);
        await eq(`${DRAWER}.open`, true);
        await eq(`${field}.value`, 'Synthetic unsaved edit');
      }
      await key('Escape');
      await until(CONFIRM);
      await click('Discard changes', CONFIRM);
      await until(`!${DRAWER}`);
    }

    step('narrow, short and dark windows');
    for (const theme of ['light', 'dark']) {
      for (const [w, h] of [[1366, 768], [1000, 620], [760, 560]]) {
        win.setContentSize(w, h);
        await wc.executeJavaScript('sessionStorage.clear()');
        await start(theme);
        await click('Go to students');
        await eq(CLEAR, true, `${theme} ${w}x${h}: the first student shows`);
        for (const id of ['farah', 'sofia', 'gabriel']) await toggle(id);
        await js(`[...document.querySelectorAll('.av-days button')].slice(-1)[0].click()`);
        await sleep(60);
        await eq(`document.querySelector('.av-toolbar').scrollWidth <= document.querySelector('.av-toolbar').clientWidth`, true, `${theme} ${w}: nothing spills`);
        await eq(`document.querySelector('.av-group-bar p').offsetWidth >= 250`, true, `${theme} ${w}: the group sentence stays readable`);
        await shot(`09-${theme}-${w}`);
        await click('Show only picked');
        await shot(`10-${theme}-${w}-picked`);
      }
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
