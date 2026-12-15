// Run by sessionOccurrenceMoveUi.test.mjs: Electron interactive verification for
// SessionOccurrenceMove keyboard flow, conflict-drop confirmation, Escape focus/card retention,
// exact logged/draft preflight, and atomic commit revalidation.
const path = require('node:path');
const assert = require('node:assert/strict');
const { app, BrowserWindow, session } = require('electron');

const dir = process.env.SLP_OCCURRENCE_MOVE_TEST_DIR;
if (!dir) throw new Error('SLP_OCCURRENCE_MOVE_TEST_DIR is required');

app.setPath('userData', path.join(dir, 'profile'));

const run = async () => {
  const outbound = [];
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    const web = /^(https?|wss?):/i.test(details.url);
    if (web) outbound.push(details.url);
    done({ cancel: web });
  });

  const win = new BrowserWindow({ enableLargerThanScreen: true,
    show: false,
    width: 1080,
    height: 760,
    useContentSize: true,
    skipTaskbar: true,
    opacity: 0,
    webPreferences: {
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  // Windows and macOS clamp a new window to the screen (CI runners have small ones); resizing afterwards isn't clamped.
  win.setContentSize(1080, 760);

  win.setIgnoreMouseEvents(true);
  win.showInactive();

  const wc = win.webContents;
  const errors = [];
  wc.on('console-message', (e) => {
    if (e.level === 'error') errors.push(e.message);
  });

  const js = (code) => wc.executeJavaScript(`(async () => { ${code} })()`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (expr, label = expr) => {
    for (let i = 0; i < 200; i++) {
      if (await js(`return Boolean(${expr})`)) return;
      await sleep(25);
    }
    const text = await js('return document.body.innerText.slice(0, 800)');
    throw new Error(`Timed out waiting for ${label}\n${errors.join('\n')}\n${text}`);
  };
  const key = async (keyCode) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode });
    if (keyCode === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r' });
    wc.sendInputEvent({ type: 'keyUp', keyCode });
    await sleep(80);
  };
  const setInput = (selector, value) =>
    js(`
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('Missing input ' + ${JSON.stringify(selector)});
      const proto = el.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    `);

  await wc.loadFile(path.join(dir, 'dist', 'occurrence-move-harness.html'));
  wc.focus();
  await until(`document.querySelector('[data-calling-card="open"]')`, 'calling card mount');

  // 1. Keyboard "Move session…" flow: open via Enter, verify all participants named with PII class,
  //    preserved duration, no join-existing controls, holiday block, conflict override gate,
  //    and Escape keeping both focus AND calling card open.
  await js(`document.querySelector('[data-move-occurrence-plan-id="plan-thu-group"]').focus()`);
  await key('Enter');
  await until(`document.querySelector('dialog[open] [data-area="session_occurrence_move"]')`, 'occurrence move dialog open');

  const openInfo = await js(`
    const names = [...document.querySelectorAll('.som-participant-name')].map((n) => n.textContent.trim());
    const lengthMin = document.querySelector('[data-occurrence-length-min]')?.dataset?.occurrenceLengthMin;
    const scopeText = document.querySelector('.som-scope-note')?.textContent?.trim() ?? '';
    const hasJoinControl = Boolean(document.querySelector('.ssm-mode-switch, [data-join-plan-id]')) ||
      /join existing/i.test(document.querySelector('dialog[open]').textContent);
    const hasLengthInput = Boolean(document.querySelector('dialog[open] input[type="number"]'));
    return { names, lengthMin, scopeText, hasJoinControl, hasLengthInput };
  `);
  assert.deepEqual(openInfo.names, ['Maya Sample', 'Owen Tate'], 'all effective participants named');
  assert.equal(openInfo.lengthMin, '30', 'preserves source duration');
  assert.match(openInfo.scopeText, /Only the Thu 12\/10 session moves/);
  assert.equal(openInfo.hasJoinControl, false, 'no join-existing mode exposed');
  assert.equal(openInfo.hasLengthInput, false, 'duration is preserved, not editable');

  // Pick holiday 2026-12-09 -> blocked alert shown, submit disabled.
  await setInput('dialog[open] input[type="date"]', '2026-12-09');
  await until(`document.querySelector('[data-occurrence-move-alert="blocked"]')`, 'blocked alert on holiday');
  assert.equal(await js(`return document.querySelector('dialog[open] button[type="submit"]').disabled`), true);

  // Pick Friday 2026-12-11 at 13:00 (Maya's Math availability conflict) -> override panel shown,
  // submit stays disabled until explicit checkbox is checked.
  await setInput('dialog[open] input[type="date"]', '2026-12-11');
  await setInput('dialog[open] input[type="time"]', '13:00');
  await until(`document.querySelector('[data-occurrence-move-alert="override"]')`, 'override panel on Math conflict');
  assert.equal(await js(`return document.querySelector('dialog[open] button[type="submit"]').disabled`), true);

  await js(`document.querySelector('.som-override-check input[type="checkbox"]').click()`);
  await until(`!document.querySelector('dialog[open] button[type="submit"]').disabled`, 'submit enabled after override check');
  assert.equal(
    await js(`return document.querySelector('dialog[open] button[type="submit"]').textContent.trim()`),
    'Move session anyway',
  );

  // Changing time resets override confirmation checkbox.
  await setInput('dialog[open] input[type="time"]', '13:15');
  await until(`document.querySelector('dialog[open] button[type="submit"]').disabled`, 'override reset on time change');

  // Press Escape -> closes ONLY dialog, keeps calling card open, restores focus to Move session… button.
  await key('Escape');
  await until(`!document.querySelector('dialog[open]')`, 'dialog closed by Escape');
  const afterEsc = await js(`
    return {
      cardOpen: Boolean(document.querySelector('[data-calling-card="open"]')),
      focusedPlanId: document.activeElement?.dataset?.moveOccurrencePlanId ?? null,
      commits: window.__OCCURRENCE_HARNESS__.commits.length,
    };
  `);
  assert.equal(afterEsc.cardOpen, true, 'Escape keeps calling card open');
  assert.equal(afterEsc.focusedPlanId, 'plan-thu-group', 'Escape restores focus to Move session trigger');
  assert.equal(afterEsc.commits, 0, 'Escape made zero commits');

  // 2. Whole-bubble conflict drop with initialDestination -> opens pre-populated at Fri 12/11 13:00,
  //    requires explicit conflict confirmation, then commits repeating split atomically.
  await js(`document.querySelector('[data-open-conflict-drop]').click()`);
  await until(`document.querySelector('[data-occurrence-move-alert="override"]')`, 'conflict drop dialog open');
  assert.equal(await js(`return document.querySelector('dialog[open] input[type="date"]').value`), '2026-12-11');
  assert.equal(await js(`return document.querySelector('dialog[open] input[type="time"]').value`), '13:00');
  assert.equal(await js(`return document.querySelector('dialog[open] button[type="submit"]').disabled`), true);

  await js(`document.querySelector('.som-override-check input[type="checkbox"]').click()`);
  await until(`!document.querySelector('dialog[open] button[type="submit"]').disabled`, 'confirm override enabled');
  await js(`document.querySelector('dialog[open] button[type="submit"]').click()`);
  await until(`!document.querySelector('dialog[open]')`, 'dialog closed after conflict drop commit');

  const afterCommit = await js(`return window.__OCCURRENCE_HARNESS__.getSummary()`);
  assert.equal(afterCommit.commits.length, 1);
  assert.deepEqual(afterCommit.thuParticipants, [], 'Thu 12/10 occurrence vacated');
  assert.deepEqual(afterCommit.thuTemplateIds, ['s1', 's2'], 'recurring template untouched');
  assert.equal(afterCommit.createdOneOff?.date, '2026-12-11');
  assert.equal(afterCommit.createdOneOff?.start, 13 * 60);
  assert.equal(afterCommit.createdOneOff?.minutes, 30);
  assert.deepEqual(afterCommit.createdOneOff?.studentIds, ['s1', 's2']);

  // 3. Logged source occurrence preflight: opening Move session… on logged occurrence immediately
  //    displays exact saved-log blocker (not no-op) with submit disabled.
  await js(`document.querySelector('[data-move-occurrence-plan-id="plan-fri-logged"]').click()`);
  await until(`document.querySelector('[data-occurrence-move-alert="blocked"]')`, 'logged preflight alert');
  const loggedMsg = await js(`return document.querySelector('[data-occurrence-move-alert="blocked"]').textContent`);
  assert.match(loggedMsg, /already has a saved log/i);
  assert.equal(await js(`return document.querySelector('dialog[open] button[type="submit"]').disabled`), true);
  await key('Escape');
  await until(`!document.querySelector('dialog[open]')`, 'logged dialog closed');

  // 4. Atomic commit revalidation: open clean one-off, pick valid slot, inject saved log right before
  //    submit -> commit revalidation blocks mutation, keeps dialog open, shows fresh blocker.
  await js(`document.querySelector('[data-move-occurrence-plan-id="plan-tue-oneoff"]').click()`);
  await until(`document.querySelector('dialog[open] [data-area="session_occurrence_move"]')`, 'one-off dialog open');
  await setInput('dialog[open] input[type="date"]', '2026-12-11');
  await setInput('dialog[open] input[type="time"]', '14:00');
  await until(`!document.querySelector('dialog[open] button[type="submit"]').disabled`, 'one-off move ready');

  await js(`window.__OCCURRENCE_HARNESS__.injectRaceLog('plan-tue-oneoff', '2026-12-08')`);
  await js(`document.querySelector('dialog[open] button[type="submit"]').click()`);
  await until(`document.querySelector('[data-occurrence-move-alert="blocked"]')`, 'fresh revalidation blocker shown');

  const raceResult = await js(`
    return {
      dialogStillOpen: Boolean(document.querySelector('dialog[open]')),
      alertText: document.querySelector('[data-occurrence-move-alert="blocked"]')?.textContent ?? '',
      commitsCount: window.__OCCURRENCE_HARNESS__.commits.length,
    };
  `);
  assert.equal(raceResult.dialogStillOpen, true, 'dialog stays open on commit revalidation failure');
  assert.match(raceResult.alertText, /already has a saved log/i);
  assert.equal(raceResult.commitsCount, 1, 'race commit did not succeed');

  assert.deepEqual(errors, [], `unexpected console errors: ${errors.join('\n')}`);
  assert.deepEqual(outbound, [], `unexpected outbound network requests: ${outbound.join(', ')}`);
  win.destroy();
};

app.whenReady().then(async () => {
  try {
    await run();
    app.exit(0);
  } catch (err) {
    console.error(err);
    app.exit(1);
  }
});
