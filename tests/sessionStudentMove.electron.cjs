// Run by sessionStudentMove.test.mjs: Electron interactive verification for
// SessionStudentMove keyboard flow, exact-readiness guard, and pointer drag controller.
const path = require('node:path');
const assert = require('node:assert/strict');
const { app, BrowserWindow, session } = require('electron');

const dir = process.env.SLP_STUDENT_MOVE_TEST_DIR;
if (!dir) throw new Error('SLP_STUDENT_MOVE_TEST_DIR is required');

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
    width: 1120,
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
  win.setContentSize(1120, 760);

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

  await wc.loadFile(path.join(dir, 'dist', 'move-harness.html'));
  wc.focus();
  await until(`document.querySelector('[data-move-student-id="s1"]')`, 'harness mount');

  // 1. Keyboard "Move student…" flow: open via Enter, verify day-only preview, blocked holiday,
  //    override confirmation gate, and Esc with focus restoration.
  await js(`document.querySelector('[data-move-student-id="s1"]').focus()`);
  await key('Enter');
  await until(`document.querySelector('dialog[open] [data-area="session_student_move"]')`, 'move dialog open');

  const initialPreview = await js(`return document.querySelector('.ssm-scope-note')?.textContent?.trim() ?? ''`);
  assert.match(initialPreview, /This change applies only to Thu 12\/10/);

  // Pick holiday 2026-12-09 -> blocked alert shown, submit disabled.
  await setInput('dialog[open] input[type="date"]', '2026-12-09');
  await until(`document.querySelector('[data-move-alert="blocked"]')`, 'blocked alert on holiday');
  const blockedText = await js(`return document.querySelector('[data-move-alert="blocked"]').textContent`);
  assert.match(blockedText, /Cannot move student/);
  assert.equal(await js(`return document.querySelector('dialog[open] button[type="submit"]').disabled`), true);

  // Pick Friday 2026-12-11 at 13:00 (Maya's Math availability conflict) -> override panel shown,
  // submit stays disabled until explicit checkbox is checked.
  await setInput('dialog[open] input[type="date"]', '2026-12-11');
  await setInput('dialog[open] input[type="time"]', '13:00');
  await until(`document.querySelector('[data-move-alert="override"]')`, 'override panel on Math conflict');
  assert.equal(await js(`return document.querySelector('dialog[open] button[type="submit"]').disabled`), true);

  await js(`document.querySelector('.ssm-override-check input[type="checkbox"]').click()`);
  await until(`!document.querySelector('dialog[open] button[type="submit"]').disabled`, 'submit enabled after override check');
  assert.equal(await js(`return document.querySelector('dialog[open] button[type="submit"]').textContent.trim()`), 'Move anyway');

  // Press Escape -> closes cleanly with zero commits and restores focus to Maya's Move button.
  await key('Escape');
  await until(`!document.querySelector('dialog[open]')`, 'dialog closed by Escape');
  assert.equal(await js(`return document.activeElement?.dataset?.moveStudentId`), 's1', 'Escape restored focus to trigger');
  assert.equal(await js(`return window.__MOVE_HARNESS__.commits.length`), 0, 'Escape made no commit');

  // 2. Keyboard Join existing eligible group flow:
  //    Re-open Maya's dialog, switch to Join existing on 2026-12-11, verify logged target is disabled
  //    and Nora's target is joinable, then commit join.
  await key('Enter');
  await until(`document.querySelector('dialog[open] [data-area="session_student_move"]')`, 'move dialog reopened');
  await js(`[...document.querySelectorAll('.ssm-mode-btn')].find((b) => b.textContent.includes('Join a session')).click()`);
  await setInput('dialog[open] input[type="date"]', '2026-12-11');
  await until(`document.querySelector('[data-join-plan-id="plan-fri-join"]')`, 'joinable target rendered');

  const joinListState = await js(`
    const okBtn = document.querySelector('[data-join-plan-id="plan-fri-join"]');
    const roBtn = document.querySelector('[data-join-plan-id="plan-fri-logged"]');
    return {
      okDisabled: okBtn.disabled,
      roDisabled: roBtn.disabled,
      roText: roBtn.textContent,
    };
  `);
  assert.equal(joinListState.okDisabled, false, 'clean target occurrence is joinable');
  assert.equal(joinListState.roDisabled, true, 'logged target occurrence is read-only/disabled');
  assert.match(joinListState.roText, /saved log and is read-only/i);

  await js(`document.querySelector('[data-join-plan-id="plan-fri-join"]').click()`);
  await until(`!document.querySelector('dialog[open] button[type="submit"]').disabled`, 'Join session enabled');
  await js(`document.querySelector('dialog[open] button[type="submit"]').click()`);
  await until(`!document.querySelector('dialog[open]')`, 'dialog closed after join commit');

  const afterJoin = await js(`return window.__MOVE_HARNESS__.getSummary()`);
  assert.equal(afterJoin.commits.length, 1);
  assert.deepEqual(afterJoin.thuParticipants, ['s2'], 'Maya removed from Thu 12/10 only, Owen remains');
  assert.deepEqual(afterJoin.thuTemplateIds, ['s1', 's2'], 'recurring template untouched');
  assert.deepEqual(afterJoin.friJoinParticipants, ['s3', 's1'], 'Maya added to Fri 12/11 target occurrence');
  assert.equal(afterJoin.logsCount, 1, 'existing logs untouched');

  // 3. Pointer drag controller: click below threshold fires normal click (no drag).
  const clickBelow = await js(`
    const handle = document.querySelector('[data-drag-student-id="s2"]');
    const r = handle.getBoundingClientRect();
    const x = r.left + 6;
    const y = r.top + 6;
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 10, pointerType: 'mouse', button: 0, clientX: x, clientY: y }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 10, pointerType: 'mouse', clientX: x + 2, clientY: y + 2 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 10, pointerType: 'mouse', clientX: x + 2, clientY: y + 2 }));
    handle.click();
    return {
      clicks: window.__MOVE_HARNESS__.normalClicks,
      previewExists: Boolean(document.querySelector('.ssm-drag-preview')),
    };
  `);
  assert.equal(clickBelow.clicks, 1, 'click below threshold preserves normal click');
  assert.equal(clickBelow.previewExists, false, 'no drag preview on click');

  // 4. Pointer drag + Escape cancel: drag past threshold shows preview, Escape cancels cleanly with no click-through.
  await js(`
    const handle = document.querySelector('[data-drag-student-id="s2"]');
    const col = document.querySelector('[data-day-col="2026-12-11"]');
    const hr = handle.getBoundingClientRect();
    const cr = col.getBoundingClientRect();
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 11, pointerType: 'mouse', button: 0, clientX: hr.left + 6, clientY: hr.top + 6 }));
    // 8:00 start, 96px/hr -> 144px is 9:30 (570 min)
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 11, pointerType: 'mouse', clientX: cr.left + 40, clientY: cr.top + 148 }));
  `);
  await until(`document.querySelector('.ssm-drag-preview')`, 'drag preview visible');
  const previewText = await js(`return document.querySelector('.ssm-drag-preview').textContent`);
  assert.match(previewText, /Owen T\./);
  assert.match(previewText, /9:30–10:00/);
  assert.match(previewText, /Drop to move/);

  await key('Escape');
  await until(`!document.querySelector('.ssm-drag-preview')`, 'drag preview cleared by Escape');
  assert.equal(await js(`return window.__MOVE_HARNESS__.cancels`), 1);
  assert.equal(await js(`return window.__MOVE_HARNESS__.commits.length`), 1, 'cancelled drag did not commit');

  // 5. Pointer drag + pointercancel cleans up cleanly.
  await js(`
    const handle = document.querySelector('[data-drag-student-id="s2"]');
    const col = document.querySelector('[data-day-col="2026-12-11"]');
    const hr = handle.getBoundingClientRect();
    const cr = col.getBoundingClientRect();
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 12, pointerType: 'touch', button: 0, clientX: hr.left + 6, clientY: hr.top + 6 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 12, pointerType: 'touch', clientX: cr.left + 40, clientY: cr.top + 148 }));
  `);
  await until(`document.querySelector('.ssm-drag-preview')`, 'touch drag preview visible');
  await js(`window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 12, pointerType: 'touch' }))`);
  await until(`!document.querySelector('.ssm-drag-preview')`, 'pointercancel cleared preview');
  assert.equal(await js(`return window.__MOVE_HARNESS__.cancels`), 2);

  // 6. Pointer drag onto occupied target NEVER silently joins — opens explicit confirmation dialog!
  await js(`
    const handle = document.querySelector('[data-drag-student-id="s2"]');
    const targetCard = document.querySelector('[data-event-id="ev-fri-join"]');
    const hr = handle.getBoundingClientRect();
    const tr = targetCard.getBoundingClientRect();
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 13, pointerType: 'mouse', button: 0, clientX: hr.left + 6, clientY: hr.top + 6 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 13, pointerType: 'mouse', clientX: tr.left + 20, clientY: tr.top + 15 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 13, pointerType: 'mouse', clientX: tr.left + 20, clientY: tr.top + 15 }));
    // Synthetic trailing click right after drop must be suppressed (no click-through!)
    targetCard.click();
  `);
  await until(`document.querySelector('dialog[open] [data-area="session_student_move"]')`, 'occupied drop opened confirm dialog');
  const confirmDropState = await js(`
    return {
      commits: window.__MOVE_HARNESS__.commits.length,
      cardClicks: window.__MOVE_HARNESS__.cardClicks,
      submitLabel: document.querySelector('dialog[open] button[type="submit"]').textContent.trim(),
    };
  `);
  assert.equal(confirmDropState.commits, 1, 'occupied drop did NOT silently join');
  assert.equal(confirmDropState.cardClicks, 0, 'no click-through to underlying card after drag');
  assert.equal(confirmDropState.submitLabel, 'Join session');
  await key('Escape');
  await until(`!document.querySelector('dialog[open]')`, 'closed join confirm dialog');

  // 7. Touch drag onto clean empty slot snaps to 15-min grid and commits directly with zero click-through!
  await js(`
    const handle = document.querySelector('[data-drag-student-id="s2"]');
    const col = document.querySelector('[data-day-col="2026-12-11"]');
    const hr = handle.getBoundingClientRect();
    const cr = col.getBoundingClientRect();
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 14, pointerType: 'touch', button: 0, clientX: hr.left + 6, clientY: hr.top + 6 }));
    // 8:00 start, 96px/hr -> 24px per 15 min. 148px -> 9:30 (570 min).
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 14, pointerType: 'touch', clientX: cr.left + 40, clientY: cr.top + 148 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 14, pointerType: 'touch', clientX: cr.left + 40, clientY: cr.top + 148 }));
    col.click();
  `);
  await until(`window.__MOVE_HARNESS__.commits.length === 2`, 'empty slot touch drop committed');
  const finalState = await js(`return window.__MOVE_HARNESS__.getSummary()`);
  assert.equal(finalState.slotClicks, 0, 'no click-through to empty slot after drag');
  assert.equal(finalState.commits[1].target.date, '2026-12-11');
  assert.equal(finalState.commits[1].target.start, 570, 'snapped to 9:30 (570 min) on 15-min grid');
  assert.deepEqual(finalState.thuParticipants, [], 'Owen also removed from Thu 12/10');
  assert.deepEqual(finalState.thuTemplateIds, ['s1', 's2'], 'recurring template still untouched');

  assert.deepEqual(outbound, [], `no outbound requests: ${outbound.join(', ')}`);
  assert.deepEqual(errors, [], `no console errors: ${errors.join('\n')}`);
  console.log('all sessionStudentMove Electron checks passed');
  win.destroy();
  app.quit();
};

app.whenReady().then(run).catch((err) => {
  console.error(err);
  app.exit(1);
});
