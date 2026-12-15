// Run by sessionWeekMoves.test.mjs: Electron preload + main test harness for live Sessions Week student moves.
const path = require('node:path');
const fs = require('node:fs');
const dir = process.env.SLP_WEEK_MOVES_DIR;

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
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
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
      width: 1000,
      height: 640,
      useContentSize: true,
      skipTaskbar: true,
      opacity: 0,
      webPreferences: { preload: __filename, contextIsolation: false, sandbox: false, backgroundThrottling: false },
    });
    // Windows and macOS clamp a new window to the screen (CI runners have small ones); resizing afterwards isn't clamped.
    win.setContentSize(1000, 640);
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
    const key = async (keyCode) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode });
      if (keyCode === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r' });
      wc.sendInputEvent({ type: 'keyUp', keyCode });
      await sleep(70);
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
    const button = (pattern, within = '.page') =>
      `[...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((b) => ${pattern}.test(b.innerText.trim()))`;
    const click = async (pattern, within = '.page') => {
      await until(button(pattern, within), `${pattern} in ${within}`);
      await js(`${button(pattern, within)}.click()`);
    };
    const sidebar = async (name) => {
      if (name === 'Progress Reports') {
        await js(`document.querySelector('.sidebar [aria-label="Expand sidebar"]')?.click()`);
        await js(`document.querySelector('.sidebar [aria-label="Expand Paperwork pages"]')?.click()`);
      }
      await click(`/^${name}$/`, '.sidebar');
    };
    const step = (name) => console.log(`- ${name}`);

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    wc.focus();
    await until(`document.querySelector('.main .page')`);

    step('1. Open Calendar at 1000x640: no nested buttons and no horizontal overflow');
    await sidebar('Calendar');
    await until(`document.querySelector('.swg')`, 'SessionWeekGrid mounted');
    const initialChecks = await js(`
      const swg = document.querySelector('.swg-scroll');
      const nestedButtons = document.querySelectorAll('.swg button button').length;
      const monEl = document.querySelector('[data-event-id="plan:p-repeat:${meta.monday}"]');
      const allEventIds = [...document.querySelectorAll('.swg [data-event-id]')].map((e) => e.dataset.eventId);
      const monHandles = monEl ? monEl.querySelectorAll('[data-drag-student-id]').length : -1;
      const denseCardHandles = document.querySelectorAll('[data-event-id="plan:p-dense:${meta.wed}"] [data-drag-student-id]').length;
      return {
        swgOverflow: swg.scrollWidth - swg.clientWidth,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        nestedButtons,
        monHandles,
        monHtml: monEl?.outerHTML?.slice(0, 400) ?? null,
        allEventIds,
        denseCardHandles,
      };
    `);
    assert.ok(initialChecks.swgOverflow <= 2, `no grid horizontal overflow (${initialChecks.swgOverflow})`);
    assert.ok(initialChecks.docOverflow <= 2, `no page horizontal overflow (${initialChecks.docOverflow})`);
    assert.equal(initialChecks.nestedButtons, 0, 'zero nested buttons in SessionWeekGrid');
    assert.equal(initialChecks.monHandles, 2, 'uncrowded 2-student group card exposes direct drag handles');
    assert.equal(initialChecks.denseCardHandles, 0, 'dense 5-student card does not cram inline handles');

    // Bring the timeline grid into the 1000x640 viewport so drop targets are visible for elementsFromPoint.
    await js(`document.querySelector('.swg').scrollIntoView({ behavior: 'instant', block: 'start' })`);
    await sleep(40);

    step('2. Pointer drag Maya out of repeating Mon group to empty Tue 10:15 (15-min snap) + no click-through');
    await js(`
      const handle = document.querySelector('[data-event-id="plan:p-repeat:${meta.monday}"] [data-drag-student-id="s1"]');
      const col = document.querySelector('[data-day-col="${meta.tue}"]');
      const name = handle.parentElement.querySelector('.swg-event-person-name').getBoundingClientRect();
      const hit = document.elementFromPoint(name.left + name.width / 2, name.top + name.height / 2);
      if (hit?.closest('[data-drag-student-id]') !== handle) throw new Error('Drag from student name misses handle');
      const hr = handle.getBoundingClientRect();
      const cr = col.getBoundingClientRect();
      // 8:00 start, 96px/hr -> 10:15 is 2.25hr = 216px; drop at 220px -> snaps to 10:15 (615 min).
      handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 20, pointerType: 'mouse', button: 0, clientX: hr.left + 4, clientY: hr.top + 4 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 20, pointerType: 'mouse', clientX: cr.left + 40, clientY: cr.top + 220 }));
      window.__releaseStudentDrag = () => {
        window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 20, pointerType: 'mouse', clientX: cr.left + 40, clientY: cr.top + 220 }));
        col.click();
      };
    `);
    await until(`document.querySelector('[data-drag-availability-mode="student"] [data-availability-status="free"]')`, 'free shading for the dragged student');
    await js(`window.__releaseStudentDrag(); delete window.__releaseStudentDrag`);
    await until(`document.querySelector('[data-day-col="${meta.tue}"] .swg-event')`, 'moved one-off on Tuesday');
    const afterDrag = await js(`
      const monCard = document.querySelector('[data-event-id="plan:p-repeat:${meta.monday}"]')?.innerText || '';
      const tueCard = document.querySelector('[data-day-col="${meta.tue}"] .swg-event');
      return {
        monCard,
        tueText: tueCard?.innerText || '',
        tueStartMin: Number(tueCard?.dataset.startMin),
        drawerOpen: Boolean(document.querySelector('.form-drawer[open]')),
        loggerOpen: Boolean(document.querySelector('.ls-page')),
        undoText: document.querySelector('.undo-toast')?.innerText || '',
      };
    `);
    assert.match(afterDrag.monCard, /Owen Torres/, 'Owen remains in Mon 9:00');
    assert.equal(/Maya/.test(afterDrag.monCard), false, 'Maya removed from Mon 9:00 occurrence');
    assert.match(afterDrag.tueText, /Maya Lopez/, 'Maya appears on Tue');
    assert.equal(afterDrag.tueStartMin, 615, 'snapped to 10:15 (615 min) on 15-min grid');
    assert.equal(afterDrag.drawerOpen, false, 'no click-through to PlanSessionDrawer');
    assert.equal(afterDrag.loggerOpen, false, 'no click-through to LogSession');
    assert.match(afterDrag.undoText, /Moved Maya/, 'Undo toast shown');

    step('3. Verify other week (Next week) still has repeating group unchanged with both Maya and Owen');
    await js(`document.querySelector('button[aria-label="Next week"]').click()`);
    await until(`document.querySelector('[data-event-id="plan:p-repeat:${meta.nextMon}"]')`, 'next week repeating group');
    const nextWeekText = await js(`return document.querySelector('[data-event-id="plan:p-repeat:${meta.nextMon}"]').innerText`);
    assert.match(nextWeekText, /Maya/, 'Maya still in next week repeating template');
    assert.match(nextWeekText, /Owen/, 'Owen still in next week repeating template');
    await click('/^Back to this week$/');
    await until(`document.querySelector('[data-day-col="${meta.tue}"] .swg-event')`, 'back on this week');

    step('4. Verify move survives a visit to Availability (Mon Owen only, Tue Maya one-off)');
    await click('/^Availability$/', '.page');
    await until(`document.querySelector('.page h1')?.innerText.includes('Availability')`);
    await until(`document.querySelector('.av-grid')`, 'Availability opens directly in the editor');
    assert.equal(await js(`return document.querySelector('.page').innerText.includes('Weekly overview')`), false);
    await click('/^Week$/', '.tempo-views');
    await until(`document.querySelector('.swg-day-col')`, 'back on Calendar');
    const avText = await js(`
      const days = [...document.querySelectorAll('.swg-day-col')];
      return days.map((d) => d.innerText);
    `);
    assert.equal(avText.length >= 5, true, 'Calendar shows 5 weekdays');
    assert.match(avText[0], /Owen/, 'Calendar Mon shows Owen');
    assert.equal(/Maya/.test(avText[0]), false, 'Calendar Mon does not show moved Maya');
    assert.match(avText[1], /Maya/, 'Calendar Tue shows moved Maya one-off');

    // Return to Sessions Week and verify 1-click Undo restores both source and destination!
    await sidebar('Sessions');
    await click('/^This week$/');
    await until(`document.querySelector('[data-day-col="${meta.tue}"] .swg-event')`, 'returned to Sessions Week');
    await js(`document.querySelector('.swg').scrollIntoView({ behavior: 'instant', block: 'start' })`);
    await sleep(40);

    step('5. Click 1-click Undo toast: restores Maya to Mon 9:00 and removes Tue 10:15');
    await until(`document.querySelector('.undo-toast .undo-btn')`, 'Undo toast button');
    await js(`document.querySelector('.undo-toast .undo-btn').click()`);
    await until(`!document.querySelector('[data-day-col="${meta.tue}"] .swg-event')`, 'Tue one-off removed by Undo');
    const afterUndoMon = await js(`return document.querySelector('[data-event-id="plan:p-repeat:${meta.monday}"]').innerText`);
    assert.match(afterUndoMon, /Maya/, 'Maya restored to Mon 9:00');
    assert.match(afterUndoMon, /Owen/, 'Owen still in Mon 9:00');

    step('Move a whole bubble with availability shading, then Undo');
    await js(`
      const card = document.querySelector('[data-event-id="plan:p-repeat:${meta.monday}"]');
      const col = document.querySelector('[data-day-col="${meta.tue}"]');
      const cardRect = card.getBoundingClientRect();
      const colRect = col.getBoundingClientRect();
      const grab = cardRect.height - 4;
      const x = colRect.left + colRect.width / 2;
      const y = colRect.top + 216 + grab;
      card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 30, pointerType: 'mouse', button: 0, clientX: cardRect.right - 4, clientY: cardRect.top + grab }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 30, pointerType: 'mouse', clientX: x, clientY: y }));
      window.__releaseOccurrenceDrag = () => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 30, pointerType: 'mouse', clientX: x, clientY: y }));
    `);
    await until(`document.querySelector('[data-drag-availability-mode="occurrence"] [data-availability-status="free"]') && document.querySelector('[data-drag-availability-mode="occurrence"] [data-availability-status="busy"]')`, 'free and busy shading for the whole group');
    await js(`window.__releaseOccurrenceDrag(); delete window.__releaseOccurrenceDrag`);
    await until(`document.querySelector('[data-day-col="${meta.tue}"] .swg-event') && !document.querySelector('[data-event-id="plan:p-repeat:${meta.monday}"]')`, 'whole repeating occurrence moved to Tuesday');
    const movedGroup = await js(`
      const card = document.querySelector('[data-day-col="${meta.tue}"] .swg-event');
      return { label: card.getAttribute('aria-label'), start: Number(card.dataset.startMin) };
    `);
    assert.match(movedGroup.label, /Maya Lopez/);
    assert.match(movedGroup.label, /Owen Torres/);
    assert.equal(movedGroup.start, 615, 'whole-card drop preserves the grab offset');
    await js(`document.querySelector('.undo-toast .undo-btn').click()`);
    await until(`document.querySelector('[data-event-id="plan:p-repeat:${meta.monday}"]') && !document.querySelector('[data-day-col="${meta.tue}"] .swg-event')`, 'whole occurrence move undone');
    await sleep(400);
    await js(`document.querySelector('[data-event-id="plan:p-repeat:${meta.monday}"]').click()`);
    await until(`document.querySelector('.swg-detail [data-move-occurrence-plan-id="p-repeat"]')`, 'whole session action in details');
    await js(`document.querySelector('.swg-detail [data-move-occurrence-plan-id="p-repeat"]').click()`);
    await until(`document.querySelector('dialog[open].som-drawer')`, 'whole session keyboard move dialog');
    await key('Escape');
    await until(`!document.querySelector('dialog[open].som-drawer')`, 'whole session keyboard move dialog closed');
    await key('Escape');

    step('A timed logged card cannot receive a whole-session drop');
    await js(`
      const card = document.querySelector('[data-event-id="plan:p-repeat:${meta.monday}"]');
      const logged = document.querySelector('[data-day-col="${meta.wed}"] [data-start-min="630"]');
      const cardRect = card.getBoundingClientRect();
      const loggedRect = logged.getBoundingClientRect();
      const x = loggedRect.left + loggedRect.width / 2;
      const y = loggedRect.top + loggedRect.height / 2;
      card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 31, pointerType: 'mouse', button: 0, clientX: cardRect.right - 4, clientY: cardRect.bottom - 4 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 31, pointerType: 'mouse', clientX: x, clientY: y }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 31, pointerType: 'mouse', clientX: x, clientY: y }));
    `);
    await until(`document.querySelector('.sw-move-alert')`, 'occupied drop alert');
    assert.equal(await js(`return Boolean(document.querySelector('[data-event-id="plan:p-repeat:${meta.monday}"]'))`), true, 'blocked drop leaves the source in place');
    await sleep(400);
    await js(`document.querySelector('.sw-move-alert button')?.click()`);

    step('6. Dense 5-student card exposes every student handle in details roster, and details popover passes through drops');
    await js(`document.querySelector('[data-event-id="plan:p-dense:${meta.wed}"]').click()`);
    await until(`document.querySelector('.swg-detail, .form-drawer[open]')`);
    if (await js(`return !!document.querySelector('.form-drawer[open]')`)) await click('/^Details & moves$/', '.form-drawer');
    await until(`document.querySelector('.swg-detail')`, 'dense card details opened');
    const denseDetail = await js(`
      const d = document.querySelector('.swg-detail');
      return {
        dragHandles: d.querySelectorAll('[data-drag-student-id]').length,
        moveButtons: d.querySelectorAll('[data-move-student-id]').length,
      };
    `);
    assert.equal(denseDetail.dragHandles, 5, 'all 5 students have drag handles in details roster');
    assert.equal(denseDetail.moveButtons, 5, 'all 5 students have Move buttons in details roster');

    // Drag Priya (s5) from inside the open details popover onto Tue 10:00 (192px) — verify pass-through!
    await js(`
      const handle = document.querySelector('.swg-detail [data-drag-student-id="s5"]');
      const col = document.querySelector('[data-day-col="${meta.tue}"]');
      const hr = handle.getBoundingClientRect();
      const cr = col.getBoundingClientRect();
      handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 21, pointerType: 'mouse', button: 0, clientX: hr.left + 4, clientY: hr.top + 4 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 21, pointerType: 'mouse', clientX: cr.left + 40, clientY: cr.top + 192 }));
    `);
    await until(`document.querySelector('.swg-detail.is-drag-passthrough')`, 'details popover has drag pass-through');
    const passthroughPE = await js(`return getComputedStyle(document.querySelector('.swg-detail')).pointerEvents`);
    assert.equal(passthroughPE, 'none', 'details popover pointer-events is none while dragging');
    await js(`
      const col = document.querySelector('[data-day-col="${meta.tue}"]');
      const cr = col.getBoundingClientRect();
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 21, pointerType: 'mouse', clientX: cr.left + 40, clientY: cr.top + 192 }));
    `);
    await until(`document.querySelector('[data-day-col="${meta.tue}"] .swg-event')`, 'dense roster drag committed on Tue');
    const tueDenseMove = await js(`return document.querySelector('[data-day-col="${meta.tue}"] .swg-event').innerText`);
    assert.match(tueDenseMove, /Priya Nair/, 'Priya moved from dense card roster to Tue');
    // Undo dense drag cleanly
    await until(`document.querySelector('.undo-toast .undo-btn')`, 'Undo toast');
    await js(`document.querySelector('.undo-toast .undo-btn').click()`);
    await until(`!document.querySelector('[data-day-col="${meta.tue}"] .swg-event')`, 'dense drag undone');

    step('6b. Dragging a whole session by its upward-grown hover bubble moves it by the pointer distance');
    await sleep(400);
    const park = async () => {
      wc.sendInputEvent({ type: 'mouseMove', x: 300, y: 2 });
      await until(`!document.querySelector('.swg-hover-card')`, 'hover bubble closed');
    };
    const denseCard = `[data-event-id="plan:p-dense:${meta.wed}"]`;
    const dragBubbleBy = async (dy, row) => {
      const at = await js(`const r = document.querySelector('${denseCard}').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2, top: r.top, bottom: r.bottom };`);
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(at.x), y: Math.round(at.y) });
      await until(`document.querySelector('.swg-hover-card.is-open')`, 'hover bubble open');
      await js(`document.querySelector('.swg-hover-card').getAnimations({ subtree: true }).forEach((a) => a.finish());`);
      const grab = await js(`
        const b = document.querySelector('.swg-hover-card').getBoundingClientRect();
        const r = document.querySelector('.swg-hover-card .swg-hover-person:nth-child(${row}) .swg-event-person-name').getBoundingClientRect();
        return { x: Math.round(r.left + 8), y: Math.round(r.top + r.height / 2), top: b.top, bottom: b.bottom };`);
      wc.sendInputEvent({ type: 'mouseMove', x: grab.x, y: grab.y });
      wc.sendInputEvent({ type: 'mouseDown', x: grab.x, y: grab.y, button: 'left', clickCount: 1 });
      for (const step of [0.5, 1]) {
        wc.sendInputEvent({ type: 'mouseMove', x: grab.x, y: Math.round(grab.y + dy * step), modifiers: ['leftButtonDown'] });
        await sleep(40);
      }
      // The halfway move also paints a slot. Wait for the final pointer position.
      await until(`document.querySelector('[data-slot-highlight-start="525"]')`, 'final 8:45 drop slot shown');
      const start = Number(await js(`return document.querySelector('[data-slot-highlight-start]').dataset.slotHighlightStart`));
      const mounted = await js(`return Boolean(document.querySelector('.swg-hover-card.is-drag-passthrough'))`);
      await key('Escape');
      wc.sendInputEvent({ type: 'mouseUp', x: grab.x, y: Math.round(grab.y + dy), button: 'left', clickCount: 1 });
      await until(`!document.querySelector('.ssm-drag-preview')`, 'bubble drag cancelled');
      await park();
      return { start, mounted, at, grab };
    };
    // Put the 9:00 card low in the window, so its bubble has to grow up.
    await js(`
      const spacer = document.createElement('div');
      spacer.id = 'test-spacer';
      spacer.style.height = '600px';
      document.querySelector('.page').prepend(spacer);
      const card = document.querySelector('${denseCard}');
      let scroller = document.querySelector('.page');
      while (scroller.scrollHeight <= scroller.clientHeight || getComputedStyle(scroller).overflowY === 'visible') scroller = scroller.parentElement;
      scroller.scrollTop += card.getBoundingClientRect().top - 480;`);
    await sleep(60);
    const up = await dragBubbleBy(-24, 3);
    assert.ok(up.grab.top < up.at.top - 40 && Math.abs(up.grab.bottom - up.at.bottom) <= 1, `bubble grew up from the card (${JSON.stringify(up)})`);
    assert.ok(up.grab.y < up.at.top, 'grabbed above the card itself');
    assert.equal(up.mounted, true, 'bubble stays mounted and pass-through while dragging');
    assert.equal(up.start, 8 * 60 + 45, '24px up is 15 minutes earlier, wherever the bubble was grabbed');
    await js(`document.querySelector('#test-spacer').remove(); document.querySelector('.swg').scrollIntoView({ behavior: 'instant', block: 'start' });`);
    await sleep(60);
    assert.equal(await js(`return Boolean(document.querySelector('.swg-detail, .form-drawer[open]'))`), false, 'no click-through after the bubble drag');

    step('7. Drag cancellation (Escape) clears preview with zero commits and no click-through');
    await js(`
      const handle = document.querySelector('[data-event-id="plan:p-repeat:${meta.monday}"] [data-drag-student-id="s2"]');
      const col = document.querySelector('[data-day-col="${meta.tue}"]');
      const hr = handle.getBoundingClientRect();
      const cr = col.getBoundingClientRect();
      handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 22, pointerType: 'mouse', button: 0, clientX: hr.left + 4, clientY: hr.top + 4 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 22, pointerType: 'mouse', clientX: cr.left + 40, clientY: cr.top + 220 }));
    `);
    await until(`document.querySelector('.ssm-drag-preview')`, 'drag preview active');
    await key('Escape');
    await until(`!document.querySelector('.ssm-drag-preview')`, 'drag cancelled by Escape');
    await js(`document.querySelector('[data-day-col="${meta.tue}"]').click()`);
    await sleep(60);
    assert.equal(await js(`return Boolean(document.querySelector('[data-day-col="${meta.tue}"] .swg-event'))`), false, 'cancelled drag made no commit');
    assert.equal(await js(`return Boolean(document.querySelector('.form-drawer[open]'))`), false, 'no click-through after Escape cancel');

    step('8. Keyboard flow: details -> Move dialog -> Escape restores focus -> precise move (10:07) -> explicit join');
    await js(`document.querySelector('[data-event-id="plan:p-repeat:${meta.monday}"]').focus()`);
    await key('Enter');
    await until(`document.querySelector('.swg-detail')`, 'details opened by keyboard Enter');
    await js(`document.querySelector('.swg-detail [data-move-student-id="s1"]').focus()`);
    await key('Enter');
    await until(`document.querySelector('dialog[open] [data-area="session_student_move"]')`, 'Move dialog opened by keyboard');

    // Escape closes ONLY the Move dialog and restores focus to Maya's Move button inside .swg-detail!
    await key('Escape');
    await until(`!document.querySelector('dialog[open]')`, 'Move dialog closed by Escape');
    assert.equal(await js(`return Boolean(document.querySelector('.swg-detail'))`), true, 'details popover stays open on Move dialog Escape');
    assert.equal(await js(`return document.activeElement?.dataset?.moveStudentId`), 's1', 'focus restored to Maya Move button');

    // Re-open Move dialog and do a precise 10:07 move on Tue!
    await key('Enter');
    await until(`document.querySelector('dialog[open] [data-area="session_student_move"]')`, 'Move dialog reopened');
    await setInput('dialog[open] input[type="date"]', meta.tue);
    await setInput('dialog[open] input[type="time"]', '10:07');
    await until(`!document.querySelector('dialog[open] button[type="submit"]').disabled`, 'precise move enabled');
    await js(`document.querySelector('dialog[open] button[type="submit"]').click()`);
    await until(`!document.querySelector('dialog[open]')`, 'Move dialog closed after precise move');
    await until(`document.querySelector('[data-day-col="${meta.tue}"] .swg-event')`, 'precise 10:07 event on Tue');
    assert.equal(
      await js(`return Number(document.querySelector('[data-day-col="${meta.tue}"] .swg-event').dataset.startMin)`),
      607,
      'precise keyboard move saved at 10:07 (607 min)',
    );

    // Drag Owen (s2) onto existing Thu 11:00 (p-thu-join) -> MUST open explicit Join confirmation (never silently join)!
    await js(`
      const handle = document.querySelector('[data-event-id="plan:p-repeat:${meta.monday}"] [data-drag-student-id="s2"]');
      const target = document.querySelector('[data-event-id="plan:p-thu-join:${meta.thu}"]');
      target.scrollIntoView({ behavior: 'instant', block: 'center' });
      const hr = handle.getBoundingClientRect();
      const tr = target.getBoundingClientRect();
      handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 23, pointerType: 'mouse', button: 0, clientX: hr.left + 4, clientY: hr.top + 4 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 23, pointerType: 'mouse', clientX: tr.left + 20, clientY: tr.top + 15 }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 23, pointerType: 'mouse', clientX: tr.left + 20, clientY: tr.top + 15 }));
    `);
    await until(`document.querySelector('dialog[open] [data-area="session_student_move"]')`, 'drop on occupied card opened Join confirmation');
    assert.equal(await js(`return document.querySelector('dialog[open] button[type="submit"]').innerText.trim()`), 'Join session');
    await js(`document.querySelector('dialog[open] button[type="submit"]').click()`);
    await until(`!document.querySelector('dialog[open]')`, 'Join confirmed');
    const thuJoinedText = await js(`return document.querySelector('[data-event-id="plan:p-thu-join:${meta.thu}"]').innerText`);
    assert.match(thuJoinedText, /Nora/, 'Nora still in Thu 11:00');
    assert.match(thuJoinedText, /Owen/, 'Owen explicitly joined Thu 11:00');

    step('9. Blocked logged/draft source & blocked logged target (no date-only clinical inference)');
    await js(`document.querySelector('[data-event-id="plan:p-partial:${meta.fri}"]').click()`);
    await until(`document.querySelector('.swg-detail')`, 'partial Fri details opened');

    // s4 (logged for exact occurrence) -> blocked!
    assert.equal(await js(`return document.querySelector('.swg-detail [data-move-student-id="s4"]').dataset.moveBlocked`), 'true');
    await js(`document.querySelector('.swg-detail [data-move-student-id="s4"]').click()`);
    await until(`document.querySelector('dialog[open] [data-move-alert="blocked"]')`, 'logged source blocked alert');
    assert.match(await js(`return document.querySelector('dialog[open] [data-move-alert="blocked"]').innerText`), /saved session log/i);
    assert.equal(await js(`return document.querySelector('dialog[open] button[type="submit"]').disabled`), true);
    await key('Escape');
    await until(`!document.querySelector('dialog[open]')`);

    // s5 (active draft for exact occurrence) -> blocked!
    assert.equal(await js(`return document.querySelector('.swg-detail [data-move-student-id="s5"]').dataset.moveBlocked`), 'true');
    await js(`document.querySelector('.swg-detail [data-move-student-id="s5"]').click()`);
    await until(`document.querySelector('dialog[open] [data-move-alert="blocked"]')`, 'draft source blocked alert');
    assert.match(await js(`return document.querySelector('dialog[open] [data-move-alert="blocked"]').innerText`), /active draft/i);
    assert.equal(await js(`return document.querySelector('dialog[open] button[type="submit"]').disabled`), true);
    await key('Escape');
    await until(`!document.querySelector('dialog[open]')`);

    // s6 (unlogged in p-partial, has UNLINKED legacy log on Fri) -> NOT blocked!
    // And in Join existing on Thu, p-thu-logged MUST be disabled / read-only!
    assert.equal(await js(`return document.querySelector('.swg-detail [data-move-student-id="s6"]').dataset.moveBlocked`), 'false', 'unlinked same-day log does not falsely block s6');
    await js(`document.querySelector('.swg-detail [data-move-student-id="s6"]').click()`);
    await until(`document.querySelector('dialog[open] [data-area="session_student_move"]')`);
    await js(`[...document.querySelectorAll('.ssm-mode-btn')].find((b) => b.textContent.includes('Join a session')).click()`);
    await setInput('dialog[open] input[type="date"]', meta.thu);
    await until(`document.querySelector('[data-join-plan-id="p-thu-logged"]')`, 'read-only logged target listed');
    const roTarget = await js(`
      const btn = document.querySelector('[data-join-plan-id="p-thu-logged"]');
      return { disabled: btn.disabled, text: btn.innerText };
    `);
    assert.equal(roTarget.disabled, true, 'logged target occurrence is read-only/disabled');
    assert.match(roTarget.text, /saved log and is read-only/i);

    step('10. Dark theme + custom accent renders cleanly at 1000x640 with zero overflow');
    await js(`
      document.documentElement.dataset.theme = 'dark';
      document.documentElement.style.setProperty('--accent', '#0ea5e9');
    `);
    await sleep(60);
    const darkCheck = await js(`
      const dlg = document.querySelector('dialog[open]');
      const swg = document.querySelector('.swg-scroll');
      return {
        dialogVisible: Boolean(dlg),
        swgOverflow: swg.scrollWidth - swg.clientWidth,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    `);
    assert.equal(darkCheck.dialogVisible, true);
    assert.ok(darkCheck.swgOverflow <= 2, `dark mode no grid overflow (${darkCheck.swgOverflow})`);
    assert.ok(darkCheck.docOverflow <= 2, `dark mode no doc overflow (${darkCheck.docOverflow})`);
    await key('Escape');
    await until(`!document.querySelector('dialog[open]')`);

    assert.deepEqual(outbound, [], 'no outbound network calls');
    assert.deepEqual(errors, [], `no console errors: ${errors.join('; ')}`);
    console.log('all live Sessions Week move Electron checks passed');
  };

  app.whenReady().then(run).then(
    () => app.exit(0),
    (e) => {
      console.error(e.stack || e);
      app.exit(1);
    },
  );
}
