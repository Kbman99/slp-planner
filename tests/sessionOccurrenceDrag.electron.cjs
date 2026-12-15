// Run by sessionOccurrenceDrag.test.mjs: Electron interactive verification for
// unified single-student + whole-occurrence pointer drag controller.
const path = require('node:path');
const assert = require('node:assert/strict');
const { app, BrowserWindow, session } = require('electron');

const dir = process.env.SLP_OCC_DRAG_TEST_DIR;
if (!dir) throw new Error('SLP_OCC_DRAG_TEST_DIR is required');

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
    height: 780,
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
  win.setContentSize(1120, 780);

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
    wc.sendInputEvent({ type: 'keyUp', keyCode });
    await sleep(80);
  };

  await wc.loadFile(path.join(dir, 'dist', 'occ-harness.html'));
  wc.focus();
  await until(`document.querySelector('[data-event-id="ev:plan-thu-group:2026-12-10"]')`, 'harness mount');

  // 1. No nested buttons & touch-action: none ONLY on actual grips.
  const domGuards = await js(`
    const card = document.querySelector('[data-event-id="ev:plan-thu-group:2026-12-10"]');
    const nestedButtons = card.querySelectorAll('button').length;
    const occGrip = card.querySelector('[data-session-drag-handle="true"]');
    const studentGrip = card.querySelector('[data-drag-student-id="s1"]');
    return {
      nestedButtons,
      cardTouchAction: getComputedStyle(card).touchAction,
      occGripTouchAction: getComputedStyle(occGrip).touchAction,
      studentGripTouchAction: getComputedStyle(studentGrip).touchAction,
    };
  `);
  assert.equal(domGuards.nestedButtons, 0, 'no nested buttons inside event card');
  assert.notEqual(domGuards.cardTouchAction, 'none', 'card body must not have touch-action: none');
  assert.equal(domGuards.occGripTouchAction, 'none', 'whole-occurrence grip has touch-action: none');
  assert.equal(domGuards.studentGripTouchAction, 'none', 'student grip has touch-action: none');

  // 2. Regular click/tap below threshold on whole-occurrence grip still opens detail.
  await js(`
    const grip = document.querySelector('[data-event-id="ev:plan-thu-group:2026-12-10"] [data-session-drag-handle="true"]');
    const r = grip.getBoundingClientRect();
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse', button: 0, clientX: r.left + 4, clientY: r.top + 4 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, pointerType: 'mouse', clientX: r.left + 6, clientY: r.top + 5 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, pointerType: 'mouse', clientX: r.left + 6, clientY: r.top + 5 }));
    grip.click();
  `);
  await until(`window.__OCC_HARNESS__.getState().detailOpens === 1`, 'regular click below threshold opens detail');
  assert.equal(await js(`return Boolean(document.querySelector('.ssm-drag-preview'))`), false);

  // 2b. Participant pointer press wins even when nested inside a whole-occurrence drag trigger!
  await js(`
    const nested = document.querySelector('.nested-participant-grip');
    const friCol = document.querySelector('[data-day-col="2026-12-11"]');
    const nr = nested.getBoundingClientRect();
    const fr = friCol.getBoundingClientRect();
    nested.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 20, pointerType: 'mouse', button: 0, clientX: nr.left + 4, clientY: nr.top + 4 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 20, pointerType: 'mouse', clientX: fr.left + 40, clientY: fr.top + 216 }));
  `);
  await until(`document.querySelector('.ssm-drag-preview[data-drag-mode="student"]')`, 'nested participant press won as student drag');
  const nestedMode = await js(`return document.querySelector('.ssm-drag-preview').dataset.dragMode`);
  assert.equal(nestedMode, 'student', 'participant pointer press wins over ancestor occurrence trigger');
  await key('Escape');
  await until(`!document.querySelector('.ssm-drag-preview')`, 'Escape cleared nested student drag');

  // 3. Source slot offset preservation + ignoring ONLY the actual dragging card + stable activeDragSource + availability overlay!
  //    Card plan-thu-group is 9:00–9:45 (45 min, top=72px, height=54px at 72px/hr).
  //    Grab at cardTop + 16px (grabOffsetY = 16).
  //    Move +10px horizontally at same Y (still over card's own rect) -> snaps to EXACTLY 9:00 (no-op), NOT occupied merge!
  await js(`
    const card = document.querySelector('[data-event-id="ev:plan-thu-group:2026-12-10"]');
    const grip = card.querySelector('[data-session-drag-handle="true"]');
    const cr = card.getBoundingClientRect();
    const startX = cr.left + 20;
    const startY = cr.top + 16;
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 2, pointerType: 'mouse', button: 0, clientX: startX, clientY: startY }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 2, pointerType: 'mouse', clientX: startX + 12, clientY: startY }));
  `);
  await until(`document.querySelector('.ssm-drag-preview[data-drag-mode="occurrence"]')`, 'occurrence drag preview visible');
  const sameSpot = await js(`
    const preview = document.querySelector('.ssm-drag-preview');
    const hl = document.querySelector('.ssm-slot-highlight');
    return {
      text: preview.textContent,
      duration: preview.dataset.dragDuration,
      hlStart: Number(hl?.dataset.slotHighlightStart),
      hlDuration: Number(hl?.dataset.slotHighlightDuration),
      hlHeight: hl ? Math.round(hl.getBoundingClientRect().height) : 0,
      state: window.__OCC_HARNESS__.getState(),
      legendVisible: Boolean(document.querySelector('[data-drag-availability-legend="true"]')),
      availCols: document.querySelectorAll('[data-drag-availability-day]').length,
    };
  `);
  assert.equal(sameSpot.hlStart, 540, 'preserved source slot offset keeps exact 9:00 start at same Y');
  assert.equal(sameSpot.hlDuration, 45, 'duration-aware highlight reflects 45-min source session');
  assert.equal(sameSpot.hlHeight, 54, '45-min slot highlight height is 54px at 72px/hr');
  assert.equal(sameSpot.duration, '45');
  assert.match(sameSpot.text, /9:00–9:45/);
  assert.match(sameSpot.text, /2 students · 45 min/);
  assert.match(sameSpot.text, /already scheduled/i, 'same-source card ignored so it evaluates as no-op, not occupied merge');
  assert.equal(sameSpot.state.dropTargetEventId, null, 'actual dragging card is ignored as dropTargetEventId');
  assert.equal(sameSpot.legendVisible, true, 'availability legend rendered from stable activeDragSource');
  assert.equal(sameSpot.availCols, 2, 'availability overlay rendered on day columns');

  // Now move down +18px (+15 min, still overlapping card's own bottom half at 9:15) and do 4 more moves
  // to verify activeDragSource stays referentially stable across pointer motion!
  await js(`
    const card = document.querySelector('[data-event-id="ev:plan-thu-group:2026-12-10"]');
    const cr = card.getBoundingClientRect();
    const startX = cr.left + 20;
    const startY = cr.top + 16;
    for (let i = 1; i <= 5; i++) {
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 2, pointerType: 'mouse', clientX: startX + 12 + i, clientY: startY + 18 }));
    }
  `);
  await until(`Number(document.querySelector('.ssm-slot-highlight')?.dataset.slotHighlightStart) === 555`, 'snapped to 9:15');
  const nudged = await js(`
    return {
      text: document.querySelector('.ssm-drag-preview').textContent,
      state: window.__OCC_HARNESS__.getState(),
    };
  `);
  assert.match(nudged.text, /9:15–10:00/);
  assert.match(nudged.text, /Drop to move/);
  assert.equal(nudged.state.sourceChangesDuringDrag, 0, 'activeDragSource is referentially stable across pointermove');

  // Press Escape to cancel cleanly.
  await key('Escape');
  await until(`!document.querySelector('.ssm-drag-preview')`, 'Escape cleared occurrence drag');
  assert.equal(await js(`return window.__OCC_HARNESS__.getState().cancels`), 2);
  assert.equal(await js(`return window.__OCC_HARNESS__.getState().occCommitsCount`), 0);

  // 4. Touch drag + pointercancel cleans up cleanly.
  await js(`
    const card = document.querySelector('[data-event-id="ev:plan-thu-group:2026-12-10"]');
    const grip = card.querySelector('[data-session-drag-handle="true"]');
    const cr = card.getBoundingClientRect();
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 3, pointerType: 'touch', button: 0, clientX: cr.left + 10, clientY: cr.top + 10 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 3, pointerType: 'touch', clientX: cr.left + 40, clientY: cr.top + 80 }));
  `);
  await until(`document.querySelector('.ssm-drag-preview')`, 'touch occurrence drag preview visible');
  await js(`window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 3, pointerType: 'touch' }))`);
  await until(`!document.querySelector('.ssm-drag-preview')`, 'pointercancel cleared preview');
  assert.equal(await js(`return window.__OCC_HARNESS__.getState().cancels`), 3);

  // 5. Occupied destination for whole occurrence BLOCKS merge with clear reason!
  await js(`
    const srcCard = document.querySelector('[data-event-id="ev:plan-thu-group:2026-12-10"]');
    const grip = srcCard.querySelector('[data-session-drag-handle="true"]');
    const targetCard = document.querySelector('[data-event-id="ev:plan-fri-oneoff:2026-12-11"]');
    const sr = srcCard.getBoundingClientRect();
    const tr = targetCard.getBoundingClientRect();
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 4, pointerType: 'mouse', button: 0, clientX: sr.left + 10, clientY: sr.top + 10 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 4, pointerType: 'mouse', clientX: tr.left + 20, clientY: tr.top + 12 }));
  `);
  await until(`document.querySelector('.ssm-drag-preview')?.dataset.dragStatus === 'blocked'`, 'occupied target blocked preview');
  const occupiedHover = await js(`
    return {
      previewText: document.querySelector('.ssm-drag-preview').textContent,
      state: window.__OCC_HARNESS__.getState(),
    };
  `);
  assert.equal(occupiedHover.state.dropTargetEventId, 'ev:plan-fri-oneoff:2026-12-11');
  assert.equal(occupiedHover.state.dropTargetTone, 'blocked');
  assert.match(occupiedHover.previewText, /cannot be merged/i);
  assert.doesNotMatch(occupiedHover.previewText, /Confirm join/i);

  // Drop on occupied target -> fires onOccurrenceMoveBlocked, zero commits, zero confirmations!
  await js(`
    const targetCard = document.querySelector('[data-event-id="ev:plan-fri-oneoff:2026-12-11"]');
    const tr = targetCard.getBoundingClientRect();
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 4, pointerType: 'mouse', clientX: tr.left + 20, clientY: tr.top + 12 }));
  `);
  await until(`!document.querySelector('.ssm-drag-preview')`, 'occupied drop ended drag');
  const afterOccupied = await js(`return window.__OCC_HARNESS__.getState()`);
  assert.equal(afterOccupied.occBlockedCount, 1);
  assert.equal(afterOccupied.lastOccBlocked.ev.blockers[0].code, 'occupied-destination-merge-blocked');
  assert.equal(afterOccupied.occCommitsCount, 0);
  assert.equal(afterOccupied.occConfirmationsCount, 0);

  // 6. Allowed overlap conflict from blank drop (Fri 13:00 where Owen has Math) -> calls onRequestOccurrenceConfirmation!
  await js(`
    const srcCard = document.querySelector('[data-event-id="ev:plan-thu-group:2026-12-10"]');
    const grip = srcCard.querySelector('[data-session-drag-handle="true"]');
    const friCol = document.querySelector('[data-day-col="2026-12-11"]');
    const sr = srcCard.getBoundingClientRect();
    const fr = friCol.getBoundingClientRect();
    // Grab at cardTop + 10; 13:00 is (13-8)*72 = 360px from col top -> clientY = fr.top + 360 + 10
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 5, pointerType: 'mouse', button: 0, clientX: sr.left + 10, clientY: sr.top + 10 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 5, pointerType: 'mouse', clientX: fr.left + 50, clientY: fr.top + 370 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 5, pointerType: 'mouse', clientX: fr.left + 50, clientY: fr.top + 370 }));
  `);
  await until(`window.__OCC_HARNESS__.getState().occConfirmationsCount === 1`, 'blank overlap opened confirmation');
  const afterOverlap = await js(`return window.__OCC_HARNESS__.getState()`);
  assert.equal(afterOverlap.occCommitsCount, 0, 'overlap conflict never silently commits');
  assert.equal(afterOverlap.lastOccConfirmation.reason, 'override');
  assert.deepEqual(afterOverlap.lastOccConfirmation.source, { sourcePlanId: 'plan-thu-group', sourceDate: '2026-12-10' });
  assert.equal(afterOverlap.lastOccConfirmation.initialDestination.date, '2026-12-11');
  assert.equal(afterOverlap.lastOccConfirmation.initialDestination.start, 13 * 60);
  assert.equal(afterOverlap.lastOccConfirmation.initialDestination.minutes, 45);
  assert.equal(afterOverlap.lastOccConfirmation.evaluation.status, 'needs-confirmation');

  // 7. Clean blank drop of repeating 45-min group to Fri 11:00 -> commits atomically, suppresses trailing click, and Undo restores!
  await js(`
    const srcCard = document.querySelector('[data-event-id="ev:plan-thu-group:2026-12-10"]');
    const grip = srcCard.querySelector('[data-session-drag-handle="true"]');
    const friCol = document.querySelector('[data-day-col="2026-12-11"]');
    const sr = srcCard.getBoundingClientRect();
    const fr = friCol.getBoundingClientRect();
    // 11:00 is (11-8)*72 = 216px from col top -> with grabOffsetY=10, clientY = fr.top + 226
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 6, pointerType: 'mouse', button: 0, clientX: sr.left + 10, clientY: sr.top + 10 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 6, pointerType: 'mouse', clientX: fr.left + 50, clientY: fr.top + 226 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 6, pointerType: 'mouse', clientX: fr.left + 50, clientY: fr.top + 226 }));
    // Synthetic trailing click must be suppressed (no detail open!).
    srcCard.click();
  `);
  await until(`window.__OCC_HARNESS__.getState().occCommitsCount === 1`, 'repeating whole-occurrence committed');
  const afterRepeatCommit = await js(`return window.__OCC_HARNESS__.getState()`);
  assert.equal(afterRepeatCommit.detailOpens, 1, 'trailing click after drag was suppressed');
  assert.deepEqual(afterRepeatCommit.thuGroupParticipants, [], 'Thu 12/10 occurrence vacated');
  assert.deepEqual(afterRepeatCommit.thuGroupTemplate, ['s1', 's2'], 'recurring template untouched');
  const createdOneOff = afterRepeatCommit.allPlans.find((p) => p.id === afterRepeatCommit.lastOccCommit.res.createdPlanId);
  assert.ok(createdOneOff, 'new dated one-off created');
  assert.equal(createdOneOff.date, '2026-12-11');
  assert.equal(createdOneOff.start, 11 * 60);
  assert.equal(createdOneOff.minutes, 45);
  assert.deepEqual(createdOneOff.studentIds, ['s1', 's2']);

  // Undo restores exact previous state!
  await js(`window.__OCC_HARNESS__.undoLast()`);
  await until(`window.__OCC_HARNESS__.getState().thuGroupParticipants.length === 2`, 'Undo restored Thu group');

  // 8. Clean blank drop of dated one-off moves IN PLACE keeping plan ID + Undo restores!
  await js(`
    const srcCard = document.querySelector('[data-event-id="ev:plan-fri-oneoff:2026-12-11"]');
    const grip = srcCard.querySelector('[data-session-drag-handle="true"]');
    const thuCol = document.querySelector('[data-day-col="2026-12-10"]');
    const sr = srcCard.getBoundingClientRect();
    const tr = thuCol.getBoundingClientRect();
    // Thu 10:30 is (10.5-8)*72 = 180px -> with grabOffsetY=10, clientY = tr.top + 190
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, pointerType: 'mouse', button: 0, clientX: sr.left + 10, clientY: sr.top + 10 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 7, pointerType: 'mouse', clientX: tr.left + 50, clientY: tr.top + 190 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7, pointerType: 'mouse', clientX: tr.left + 50, clientY: tr.top + 190 }));
  `);
  await until(`window.__OCC_HARNESS__.getState().occCommitsCount === 2`, 'one-off moved in place');
  const afterOneOff = await js(`return window.__OCC_HARNESS__.getState()`);
  assert.equal(afterOneOff.lastOccCommit.res.movedInPlace, true);
  assert.equal(afterOneOff.friOneOffPlan.date, '2026-12-10');
  assert.equal(afterOneOff.friOneOffPlan.start, 10 * 60 + 30);
  await js(`window.__OCC_HARNESS__.undoLast()`);
  await until(`window.__OCC_HARNESS__.getState().friOneOffPlan.date === '2026-12-11'`, 'Undo restored one-off');

  // 9. Multi-member exact clinical guards:
  //    a) plan-partial-log (s1 logged for exact occurrence, s2 unlogged):
  //       whole-occurrence drag is BLOCKED, while participant drag of s2 STILL SUCCEEDS (and participant press wins!).
  await js(`
    const card = document.querySelector('[data-event-id="ev:plan-partial-log:2026-12-10"]');
    const grip = card.querySelector('[data-session-drag-handle="true"]');
    const friCol = document.querySelector('[data-day-col="2026-12-11"]');
    const sr = card.getBoundingClientRect();
    const fr = friCol.getBoundingClientRect();
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 8, pointerType: 'mouse', button: 0, clientX: sr.left + 10, clientY: sr.top + 8 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 8, pointerType: 'mouse', clientX: fr.left + 50, clientY: fr.top + 224 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 8, pointerType: 'mouse', clientX: fr.left + 50, clientY: fr.top + 224 }));
  `);
  await until(`window.__OCC_HARNESS__.getState().occBlockedCount === 2`, 'partial-log whole drag blocked');
  assert.equal(await js(`return window.__OCC_HARNESS__.getState().lastOccBlocked.ev.blockers[0].code`), 'source-occurrence-logged');

  // Participant drag of unlogged s2 from the same partial-log card SUCCEEDS!
  await js(`
    const card = document.querySelector('[data-event-id="ev:plan-partial-log:2026-12-10"]');
    const s2Handle = card.querySelector('[data-drag-student-id="s2"]');
    const friCol = document.querySelector('[data-day-col="2026-12-11"]');
    const hr = s2Handle.getBoundingClientRect();
    const fr = friCol.getBoundingClientRect();
    s2Handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 9, pointerType: 'mouse', button: 0, clientX: hr.left + 6, clientY: hr.top + 6 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 9, pointerType: 'mouse', clientX: fr.left + 50, clientY: fr.top + 216 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 9, pointerType: 'mouse', clientX: fr.left + 50, clientY: fr.top + 216 }));
  `);
  await until(`window.__OCC_HARNESS__.getState().studentCommitsCount === 1`, 'student drag of unlogged sibling succeeded');

  //    b) plan-partial-draft (s2 has active draft for exact occurrence) -> whole-occurrence drag BLOCKED!
  await js(`
    const card = document.querySelector('[data-event-id="ev:plan-partial-draft:2026-12-10"]');
    const grip = card.querySelector('[data-session-drag-handle="true"]');
    const friCol = document.querySelector('[data-day-col="2026-12-11"]');
    const sr = card.getBoundingClientRect();
    const fr = friCol.getBoundingClientRect();
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 10, pointerType: 'mouse', button: 0, clientX: sr.left + 10, clientY: sr.top + 8 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 10, pointerType: 'mouse', clientX: fr.left + 50, clientY: fr.top + 296 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 10, pointerType: 'mouse', clientX: fr.left + 50, clientY: fr.top + 296 }));
  `);
  await until(`window.__OCC_HARNESS__.getState().occBlockedCount === 3`, 'partial-draft whole drag blocked');
  assert.equal(await js(`return window.__OCC_HARNESS__.getState().lastOccBlocked.ev.blockers[0].code`), 'source-occurrence-draft');

  //    c) plan-unlinked (s4 has ONLY an unlinked same-day log) -> whole-occurrence drag SUCCEEDS!
  await js(`
    const card = document.querySelector('[data-event-id="ev:plan-unlinked:2026-12-10"]');
    const grip = card.querySelector('[data-session-drag-handle="true"]');
    const friCol = document.querySelector('[data-day-col="2026-12-11"]');
    const sr = card.getBoundingClientRect();
    const fr = friCol.getBoundingClientRect();
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 11, pointerType: 'mouse', button: 0, clientX: sr.left + 10, clientY: sr.top + 8 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 11, pointerType: 'mouse', clientX: fr.left + 50, clientY: fr.top + 296 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 11, pointerType: 'mouse', clientX: fr.left + 50, clientY: fr.top + 296 }));
  `);
  await until(`window.__OCC_HARNESS__.getState().occCommitsCount === 3`, 'unlinked same-day log did not falsely block whole drag');

  assert.deepEqual(errors, [], `No console errors: ${errors.join('; ')}`);
  assert.deepEqual(outbound, [], `No outbound network requests: ${outbound.join(', ')}`);
  console.log('all sessionOccurrenceDrag Electron checks passed');
  win.destroy();
  app.quit();
};

app.whenReady().then(run).catch((err) => {
  console.error(err);
  app.exit(1);
});
