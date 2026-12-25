// Run by sessionOccurrenceDrag.test.mjs: Electron interactive verification for
// unified single-student + whole-occurrence pointer drag controller.
const path = require('node:path');
const assert = require('node:assert/strict');
const openPage = require('./electronPage.cjs');

const dir = process.env.SLP_OCC_DRAG_TEST_DIR;
if (!dir) throw new Error('SLP_OCC_DRAG_TEST_DIR is required');

openPage({
  dir,
  width: 1120,
  height: 780,
  useContentSize: true,
  marker: 'all sessionOccurrenceDrag Electron checks passed',
}, async ({ wc, js, sleep, until }) => {
  const key = async (keyCode) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode });
    wc.sendInputEvent({ type: 'keyUp', keyCode });
    await sleep(80);
  };
  let nextPointerId = 5;
  const dragTo = (cardId, gripSel, day, y, { grab = 10, fromGrip = false, clickCard = false } = {}) =>
    js(`
      const card = document.querySelector('[data-event-id="${cardId}"]');
      const grip = card.querySelector(${JSON.stringify(gripSel)});
      const col = document.querySelector('[data-day-col="${day}"]');
      const sr = (${fromGrip ? 'grip' : 'card'}).getBoundingClientRect();
      const dr = col.getBoundingClientRect();
      const id = ${nextPointerId++};
      grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: id, pointerType: 'mouse', button: 0, clientX: sr.left + ${fromGrip ? grab : 10}, clientY: sr.top + ${grab} }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: id, pointerType: 'mouse', clientX: dr.left + 50, clientY: dr.top + ${y} }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: id, pointerType: 'mouse', clientX: dr.left + 50, clientY: dr.top + ${y} }));
      ${clickCard ? 'card.click();' : ''}
    `);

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

  // 2c (R14-01). Escape during drag followed by releasing the mouse >260ms later does NOT click through.
  const opensBeforeEscRelease = await js(`return window.__OCC_HARNESS__.getState().detailOpens`);
  await js(`
    const card = document.querySelector('[data-event-id="ev:plan-thu-group:2026-12-10"]');
    const grip = card.querySelector('[data-session-drag-handle="true"]');
    const cr = card.getBoundingClientRect();
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 21, pointerType: 'mouse', button: 0, clientX: cr.left + 10, clientY: cr.top + 8 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 21, pointerType: 'mouse', clientX: cr.left + 10, clientY: cr.top + 40 }));
  `);
  await until(`document.querySelector('.ssm-drag-preview[data-drag-mode="occurrence"]')`, 'drag started for Esc+release test');
  await key('Escape');
  await until(`!document.querySelector('.ssm-drag-preview')`, 'Escape cleared drag');
  await new Promise((r) => setTimeout(r, 320));
  await js(`
    const card = document.querySelector('[data-event-id="ev:plan-thu-group:2026-12-10"]');
    const grip = card.querySelector('[data-session-drag-handle="true"]');
    const cr = card.getBoundingClientRect();
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 21, pointerType: 'mouse', clientX: cr.left + 10, clientY: cr.top + 8 }));
    grip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  `);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(
    await js(`return window.__OCC_HARNESS__.getState().detailOpens`),
    opensBeforeEscRelease,
    'releasing pointer >260ms after Esc cancel must not click through and open detail',
  );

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
  // Grab at cardTop + 10; 13:00 is (13-8)*72 = 360px from col top -> clientY = fr.top + 360 + 10
  await dragTo('ev:plan-thu-group:2026-12-10', '[data-session-drag-handle="true"]', '2026-12-11', 370);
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
  // 11:00 is (11-8)*72 = 216px from col top -> with grabOffsetY=10, clientY = fr.top + 226
  await dragTo('ev:plan-thu-group:2026-12-10', '[data-session-drag-handle="true"]', '2026-12-11', 226, { clickCard: true });
  await until(`window.__OCC_HARNESS__.getState().occCommitsCount === 1`, 'repeating whole-occurrence committed');
  const afterRepeatCommit = await js(`return window.__OCC_HARNESS__.getState()`);
  assert.equal(afterRepeatCommit.detailOpens, 1, 'trailing click after drag was suppressed');
  assert.deepEqual(afterRepeatCommit.thuGroupParticipants, [], 'Thu 12/10 occurrence vacated');
  assert.deepEqual(afterRepeatCommit.thuGroupTemplate, ['s1', 's2'], 'recurring template untouched');
  const originalIds = new Set(afterOverlap.allPlans.map((p) => p.id));
  const added = afterRepeatCommit.allPlans.filter((p) => !originalIds.has(p.id));
  assert.equal(added.length, 1, 'one new dated session created');
  const [createdOneOff] = added;
  assert.equal(createdOneOff.date, '2026-12-11');
  assert.equal(createdOneOff.start, 11 * 60);
  assert.equal(createdOneOff.minutes, 45);
  assert.deepEqual(createdOneOff.studentIds, ['s1', 's2']);

  // Undo restores exact previous state!
  await js(`window.__OCC_HARNESS__.undoLast()`);
  await until(`window.__OCC_HARNESS__.getState().thuGroupParticipants.length === 2`, 'Undo restored Thu group');

  // 8. Clean blank drop of dated one-off moves IN PLACE keeping plan ID + Undo restores!
  // Thu 10:30 is (10.5-8)*72 = 180px -> with grabOffsetY=10, clientY = tr.top + 190
  await dragTo('ev:plan-fri-oneoff:2026-12-11', '[data-session-drag-handle="true"]', '2026-12-10', 190);
  await until(`window.__OCC_HARNESS__.getState().occCommitsCount === 2`, 'one-off moved in place');
  const afterOneOff = await js(`return window.__OCC_HARNESS__.getState()`);
  assert.deepEqual(new Set(afterOneOff.allPlans.map((p) => p.id)), originalIds, 'moving a one-off preserves plan IDs');
  assert.equal(afterOneOff.friOneOffPlan.id, 'plan-fri-oneoff');
  assert.equal(afterOneOff.friOneOffPlan.date, '2026-12-10');
  assert.equal(afterOneOff.friOneOffPlan.start, 10 * 60 + 30);
  await js(`window.__OCC_HARNESS__.undoLast()`);
  await until(`window.__OCC_HARNESS__.getState().friOneOffPlan.date === '2026-12-11'`, 'Undo restored one-off');

  // 9. Multi-member exact clinical guards:
  //    a) plan-partial-log (s1 logged for exact occurrence, s2 unlogged):
  //       whole-occurrence drag is BLOCKED, while participant drag of s2 STILL SUCCEEDS (and participant press wins!).
  await dragTo('ev:plan-partial-log:2026-12-10', '[data-session-drag-handle="true"]', '2026-12-11', 224, { grab: 8 });
  await until(`window.__OCC_HARNESS__.getState().occBlockedCount === 2`, 'partial-log whole drag blocked');
  assert.equal(await js(`return window.__OCC_HARNESS__.getState().lastOccBlocked.ev.blockers[0].code`), 'source-occurrence-logged');

  // Participant drag of unlogged s2 from the same partial-log card SUCCEEDS!
  await dragTo('ev:plan-partial-log:2026-12-10', '[data-drag-student-id="s2"]', '2026-12-11', 216, { grab: 6, fromGrip: true });
  await until(`window.__OCC_HARNESS__.getState().studentCommitsCount === 1`, 'student drag of unlogged sibling succeeded');

  //    b) plan-partial-draft (s2 has active draft for exact occurrence) -> whole-occurrence drag BLOCKED!
  await dragTo('ev:plan-partial-draft:2026-12-10', '[data-session-drag-handle="true"]', '2026-12-11', 296, { grab: 8 });
  await until(`window.__OCC_HARNESS__.getState().occBlockedCount === 3`, 'partial-draft whole drag blocked');
  assert.equal(await js(`return window.__OCC_HARNESS__.getState().lastOccBlocked.ev.blockers[0].code`), 'source-occurrence-draft');

  //    c) plan-unlinked (s4 has ONLY an unlinked same-day log) -> whole-occurrence drag SUCCEEDS!
  await dragTo('ev:plan-unlinked:2026-12-10', '[data-session-drag-handle="true"]', '2026-12-11', 296, { grab: 8 });
  await until(`window.__OCC_HARNESS__.getState().occCommitsCount === 3`, 'unlinked same-day log did not falsely block whole drag');
});
