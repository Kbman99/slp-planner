// Run by sessionWeekGridUx.test.mjs: Windows Electron verification of overlap hover drag,
// top-right status, expandable bounded No-time tray, whole-session pointer trigger,
// and light/dark rendering at 1000x640 and 1360x820.
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { app, BrowserWindow, session } = require('electron');

const dir = process.env.SLP_WEEK_GRID_UX_DIR;
if (!dir) throw new Error('SLP_WEEK_GRID_UX_DIR is required');

app.setPath('userData', path.join(dir, 'profile'));
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const run = async () => {
  const outbound = [];
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    const web = /^(https?|wss?):/i.test(details.url);
    if (web) outbound.push(details.url);
    done({ cancel: web });
  });

  const win = new BrowserWindow({ enableLargerThanScreen: true,
    show: false,
    width: 1000,
    height: 640,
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
  win.setContentSize(1000, 640);

  win.setIgnoreMouseEvents(true);
  win.showInactive();

  const wc = win.webContents;
  const errors = [];
  wc.on('console-message', (e) => {
    if (e.level === 'error') errors.push(e.message);
  });

  const lastPointer = { x: 0, y: 0 };
  const js = (code) => wc.executeJavaScript(`(async () => { ${code} })()`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (expr) => {
    for (let i = 0; i < 200; i++) {
      if (await js(`return Boolean(${expr})`)) return;
      await sleep(25);
    }
    // Say what the pointer is over, what has focus and what is open, so a CI-only failure can be read from the log.
    const state = await js(`const el = document.elementFromPoint(${lastPointer.x}, ${lastPointer.y});
      const name = (e) => e ? e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/).join('.') : '') + (e.dataset?.eventId ? '[' + e.dataset.eventId + ']' : '') : 'none';
      return JSON.stringify({ size: innerWidth + 'x' + innerHeight, pointer: ${JSON.stringify(lastPointer)}, under: name(el), underCard: name(el?.closest('.swg-event')), focus: name(document.activeElement), bubbles: document.querySelectorAll('.swg-hover-card').length, dialogs: document.querySelectorAll('dialog[open], .swg-detail').length, gridData: Object.fromEntries(Object.entries(document.querySelector('.swg')?.dataset || {})) });`).catch((e) => String(e));
    throw new Error(`Timed out waiting for ${expr}\n${state}\n${errors.join('\n')}`);
  };
  const key = async (keyCode, modifiers = []) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    if (keyCode === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r', modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await sleep(90);
  };
  const shot = async (name) => {
    if (!process.env.SLP_WEEK_GRID_UX_SHOTS) return;
    fs.mkdirSync(process.env.SLP_WEEK_GRID_UX_SHOTS, { recursive: true });
    await sleep(220);
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(process.env.SLP_WEEK_GRID_UX_SHOTS, `${name}.png`), img.toPNG());
  };

  const BUBBLE = '.swg-hover-card';
  const mouse = async (x, y, type = 'mouseMove', extra = {}) => {
    lastPointer.x = Math.round(x);
    lastPointer.y = Math.round(y);
    wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), ...extra });
    await sleep(16);
  };
  const press = (x, y) => mouse(x, y, 'mouseDown', { button: 'left', clickCount: 1 });
  const release = (x, y) => mouse(x, y, 'mouseUp', { button: 'left', clickCount: 1 });
  const rectOf = (selector) =>
    js(`const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };`);
  const cardSel = (id) => `.swg-event[data-event-id="${id}"]`;
  const settled = async (id) => {
    await until(`document.querySelector('${BUBBLE}.is-open[data-hover-event-id="${id}"]')`);
    // The motion assertions sample real transitions separately. Tests of the settled state can advance directly.
    await js(`document.querySelector('${BUBBLE}').getAnimations({ subtree: true }).forEach((animation) => animation.finish());`);
  };
  const gone = () => until(`!document.querySelector('${BUBBLE}')`);
  const detailCount = () => js('return window.__UX_STATE__.detailOpenCount');
  /** Park the pointer on the page heading, away from every card. */
  const park = async () => {
    await mouse(400, 12);
    await gone();
  };

  await wc.loadFile(path.join(dir, 'dist', 'ux-harness.html'));
  wc.focus();
  wc.debugger.attach('1.3');
  await wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await until(`document.querySelector('.swg-head')`);

  // 1. Baseline 1000x640 checks: zero nested buttons, zero horizontal overflow, top-right status, compact No-time default.
  const base = await js(`
    const scroll = document.querySelector('.swg-scroll');
    const untimed = document.querySelector('.swg-untimed');
    const grp = document.querySelector('[data-event-id="ev-wed-overlap-group"]');
    const solo = document.querySelector('[data-event-id="ev-wed-overlap-solo"]');
    const mon = document.querySelector('[data-event-id="ev-mon-group"]');

    const measureTopRight = (card) => {
      const cr = card.getBoundingClientRect();
      const tr = card.querySelector('.swg-event-time').getBoundingClientRect();
      const sr = card.querySelector('.swg-status-badge').getBoundingClientRect();
      return {
        sameRow: Math.abs(sr.top - tr.top) <= 6,
        rightOfTime: sr.left >= tr.right - 2,
        nearTopRight: cr.right - sr.right <= 12 && sr.top - cr.top <= 10,
        isIconOnly: card.querySelector('.swg-status-badge').classList.contains('is-icon-only'),
        statusText: card.querySelector('.swg-status-badge').textContent.trim(),
      };
    };

    const wedCol = document.querySelector('[data-day-col="2026-12-09"]').getBoundingClientRect();
    const gr = grp.getBoundingClientRect();
    const sr = solo.getBoundingClientRect();

    return {
      nestedButtons: document.querySelectorAll('.swg button button').length,
      overflowX: scroll.scrollWidth - scroll.clientWidth,
      untimedExpanded: untimed.dataset.untimedExpanded,
      wedUntimedCountText: document.querySelector('[data-untimed-count-day="2026-12-09"]')?.innerText.trim(),
      soloInlineHandles: solo.querySelectorAll('[data-drag-student-id]').length,
      grpInlineHandles: grp.querySelectorAll('[data-drag-student-id]').length,
      monInlineHandles: mon.querySelectorAll('[data-drag-student-id]').length,
      grpTop: Math.round(gr.top - wedCol.top),
      soloTop: Math.round(sr.top - wedCol.top),
      sideBySide: sr.left >= gr.right - 1 || gr.left >= sr.right - 1,
      monStatus: measureTopRight(mon),
      grpStatus: measureTopRight(grp),
      soloStatus: measureTopRight(solo),
    };
  `);

  assert.equal(base.nestedButtons, 0, 'zero nested buttons');
  assert.ok(base.overflowX <= 1, `zero horizontal overflow at 1000x640 (got ${base.overflowX})`);
  assert.equal(base.untimedExpanded, 'false', 'many untimed rows default to collapsed compact tray');
  assert.match(base.wedUntimedCountText, /5/, 'Wed per-day count shows 5');
  assert.equal(base.monInlineHandles, 2, 'uncrowded 2-student card has 2 inline handles');
  assert.equal(base.soloInlineHandles, 1, 'solo overlapping card keeps inline handle beside name');
  assert.equal(base.grpInlineHandles, 0, 'cramped 2-student overlapping card avoids cramming inline handles');
  assert.equal(base.grpTop, 144, 'Wed 9:30 group exact top anchor');
  assert.equal(base.soloTop, 144, 'Wed 9:30 solo exact top anchor');
  assert.equal(base.sideBySide, true, 'Wed 9:30 overlapping cards sit side-by-side');

  for (const [label, st] of [['mon', base.monStatus], ['grp', base.grpStatus], ['solo', base.soloStatus]]) {
    assert.equal(st.sameRow, true, `${label} status on same row as time`);
    assert.equal(st.rightOfTime, true, `${label} status to the right of time`);
    assert.equal(st.nearTopRight, true, `${label} status anchored at top right`);
  }
  assert.equal(base.monStatus.isIconOnly, false, 'normal-width card shows full status word');
  assert.equal(base.grpStatus.isIconOnly, true, 'narrow overlap card uses icon-only status');
  assert.equal(base.grpStatus.statusText, 'Planned', 'narrow overlap status still has accessible full label');

  await shot('light-1000x640-compact');

  // 2. Hover cramped Wed 9:30 2-student Group -> hover-expanded interactive roster opens with BOTH drag handles and full status word.
  await js(`
    const grp = document.querySelector('[data-event-id="ev-wed-overlap-group"]');
    grp.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
  `);
  await settled('ev-wed-overlap-group');

  const hoverCheck = await js(`
    const card = document.querySelector('.swg-hover-card');
    const r = card.getBoundingClientRect();
    const handles = [...card.querySelectorAll('[data-drag-student-id]')].map((el) => el.dataset.dragStudentId);
    const names = [...card.querySelectorAll('.swg-event-person-name')].map((el) => el.textContent.trim());
    const statusText = card.querySelector('.swg-status-badge').textContent.trim();
    const hasSessionTrigger = Boolean(card.querySelector('[data-drag-session-id="ev-wed-overlap-group"]'));
    return {
      inViewport: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1,
      handles,
      names,
      statusText,
      hasSessionTrigger,
      nestedButtons: document.querySelectorAll('.swg button button').length,
    };
  `);
  assert.equal(hoverCheck.inViewport, true, 'hover-expanded roster stays within 1000x640 viewport');
  assert.deepEqual(hoverCheck.handles, ['s-wed-g1', 's-wed-g2'], 'both student drag handles reachable in hover roster');
  assert.deepEqual(hoverCheck.names, ['Maya Rivera', 'Owen Tate'], 'full student names use .swg-event-person-name');
  assert.equal(hoverCheck.statusText, 'Planned', 'hover-expanded card shows full status word');
  assert.equal(hoverCheck.hasSessionTrigger, true, 'hover-expanded card exposes whole-session pointer trigger');
  assert.equal(hoverCheck.nestedButtons, 0, 'zero nested buttons with hover-expanded roster open');

  await shot('light-1000x640-hover-overlap');

  // 3. Actual drag from hover-expanded roster onto neighboring solo Individual card:
  //    active drag handle stays mounted, hover card goes pointer-events:none (never blocks drop target), no click-through.
  await js(`
    const handle = document.querySelector('.swg-hover-card [data-drag-student-id="s-wed-g1"]');
    const solo = document.querySelector('[data-event-id="ev-wed-overlap-solo"]');
    const hr = handle.getBoundingClientRect();
    const sr = solo.getBoundingClientRect();
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, pointerType: 'mouse', button: 0, clientX: hr.left + 4, clientY: hr.top + 4 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 7, pointerType: 'mouse', clientX: sr.left + sr.width / 2, clientY: sr.top + sr.height / 2 }));
  `);
  await until(`document.querySelector('.swg-hover-card.is-drag-passthrough')`);

  const duringDrag = await js(`
    const hover = document.querySelector('.swg-hover-card');
    const handleStillMounted = Boolean(document.querySelector('.swg-hover-card [data-drag-student-id="s-wed-g1"]'));
    const pe = getComputedStyle(hover).pointerEvents;
    const solo = document.querySelector('[data-event-id="ev-wed-overlap-solo"]');
    const sr = solo.getBoundingClientRect();
    const hits = document.elementsFromPoint(sr.left + sr.width / 2, sr.top + sr.height / 2);
    const hitSolo = hits.some((el) => el instanceof HTMLElement && el.closest('[data-event-id]')?.dataset.eventId === 'ev-wed-overlap-solo');
    return { handleStillMounted, pe, hitSolo };
  `);
  assert.equal(duringDrag.handleStillMounted, true, 'active drag handle is NEVER unmounted during drag');
  assert.equal(duringDrag.pe, 'none', 'hover card is pass-through while dragging');
  assert.equal(duringDrag.hitSolo, true, 'neighboring overlapping solo card is reachable as a drop target');

  const beforeDropDetailCount = await js(`return window.__UX_STATE__.detailOpenCount`);
  await js(`
    const solo = document.querySelector('[data-event-id="ev-wed-overlap-solo"]');
    const sr = solo.getBoundingClientRect();
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7, pointerType: 'mouse', clientX: sr.left + sr.width / 2, clientY: sr.top + sr.height / 2 }));
    solo.click();
  `);
  await until(`!document.querySelector('.swg-hover-card')`);
  const afterDrop = await js(`return { dragEvents: window.__UX_STATE__.dragEvents, detailOpenCount: window.__UX_STATE__.detailOpenCount }`);
  assert.equal(afterDrop.dragEvents.at(-1).kind, 'drop');
  assert.equal(afterDrop.dragEvents.at(-1).dropEventId, 'ev-wed-overlap-solo', 'drop resolved onto overlapping solo card');
  assert.equal(afterDrop.detailOpenCount, beforeDropDetailCount, 'no trailing click-through opened details');

  // 4. Whole-session pointer trigger fires cleanly without opening details.
  await js(`
    const trig = document.querySelector('[data-event-id="ev-mon-group"] [data-drag-session-id="ev-mon-group"]');
    trig.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 8, pointerType: 'mouse', button: 0 }));
  `);
  const sessStarts = await js(`return window.__UX_STATE__.sessionDragStarts`);
  assert.deepEqual(sessStarts, ['ev-mon-group'], 'whole-session pointer trigger fired');

  // 5. Keyboard toggle for expandable No-time tray + bounded height check.
  await js(`document.querySelector('.swg-untimed-toggle').focus()`);
  await key('Enter');
  await until(`document.querySelector('.swg-untimed[data-untimed-expanded="true"]')`);
  const expandedUntimed = await js(`
    const ut = document.querySelector('.swg-untimed');
    const body = document.querySelector('.swg-body');
    const scroll = document.querySelector('.swg-scroll');
    const utRect = ut.getBoundingClientRect();
    const scrollRect = scroll.getBoundingClientRect();
    return {
      chips: ut.querySelectorAll('[data-untimed="true"]').length,
      utHeight: Math.round(utRect.height),
      timedVisibleHeight: Math.round(scrollRect.bottom - body.getBoundingClientRect().top),
    };
  `);
  assert.equal(expandedUntimed.chips, 7, 'all 7 untimed chips visible when expanded');
  assert.ok(expandedUntimed.utHeight <= 172, `expanded No-time tray is bounded (got ${expandedUntimed.utHeight}px)`);
  assert.ok(expandedUntimed.timedVisibleHeight >= 180, `timed grid remains usable (got ${expandedUntimed.timedVisibleHeight}px visible)`);

  await shot('light-1000x640-untimed-expanded');

  // Collapse back via keyboard Enter, then select an untimed event -> tray auto-opens!
  await js(`document.querySelector('.swg-untimed-toggle').focus()`);
  await key('Enter');
  await until(`document.querySelector('.swg-untimed[data-untimed-expanded="false"]')`);
  await js(`window.__UX_CONTROLS__.selectEvent('ev-ut-wed-3')`);
  await until(`document.querySelector('.swg-untimed[data-untimed-expanded="true"]')`);
  const selectedChipExists = await js(`return Boolean(document.querySelector('[data-event-id="ev-ut-wed-3"][data-untimed="true"]'))`);
  assert.equal(selectedChipExists, true, 'selecting untimed event opened hidden tray');
  await js(`window.__UX_CONTROLS__.selectEvent(null)`);

  // 6. Keyboard Details equivalent for Wed 9:30 group + top-right status in Details dialog.
  await js(`document.querySelector('[data-event-id="ev-wed-overlap-group"]').focus()`);
  await key('Enter');
  await until(`document.querySelector('.swg-detail[data-detail-event-id="ev-wed-overlap-group"]')`);
  const detailStatus = await js(`
    const dlg = document.querySelector('.swg-detail');
    const hr = dlg.querySelector('.swg-detail-head').getBoundingClientRect();
    const badge = dlg.querySelector('.swg-detail-head-right .swg-status-badge');
    const br = badge.getBoundingClientRect();
    return {
      text: badge.textContent.trim(),
      topRight: br.left > hr.left + hr.width / 2 && Math.abs(br.top - hr.top) <= 12,
    };
  `);
  assert.equal(detailStatus.text, 'Planned');
  assert.equal(detailStatus.topRight, true, 'Details dialog shows full status word on top right');
  await key('Escape');
  await until(`!document.querySelector('.swg-detail')`);

  // 7. Dark theme at 1000x640 and normal desktop width 1360x820.
  await js(`window.__UX_CONTROLS__.setTheme('dark')`);
  await sleep(120);
  await shot('dark-1000x640');

  win.setContentSize(1360, 820);
  await until('window.innerWidth >= 1340');
  const wideCheck = await js(`
    const scroll = document.querySelector('.swg-scroll');
    const grp = document.querySelector('[data-event-id="ev-wed-overlap-group"]');
    grp.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    return {
      innerWidth: window.innerWidth,
      overflowX: scroll.scrollWidth - scroll.clientWidth,
    };
  `);
  assert.ok(wideCheck.innerWidth >= 1340, `resized to normal desktop width (${wideCheck.innerWidth})`);
  assert.ok(wideCheck.overflowX <= 1, `zero horizontal overflow at normal width (${wideCheck.overflowX})`);
  await settled('ev-wed-overlap-group');
  await shot('dark-1360x820-hover');

  await js(`window.__UX_CONTROLS__.setTheme('light')`);
  await sleep(120);
  await shot('light-1360x820-hover');

  // ---- Hover bubble with real mouse input ----
  win.setContentSize(1000, 640);
  await until('window.innerWidth === 1000');
  await js(`document.querySelector('.swg-scroll').scrollTop = 0`);
  await park();

  // 8. Crossing a card quickly never opens it, and neither does pressing before the wait is over.
  const tue = await rectOf(cardSel('ev-tue-crowd'));
  await mouse(tue.cx, tue.cy);
  await mouse(400, 12);
  await sleep(220);
  assert.equal(await js(`return document.querySelectorAll('${BUBBLE}').length`), 0, 'a quick pass opens nothing');
  const openBefore = await detailCount();
  await mouse(tue.cx, tue.cy);
  await press(tue.cx, tue.cy);
  await sleep(220);
  assert.equal(await js(`return document.querySelectorAll('${BUBBLE}').length`), 0, 'pressing cancels the pending bubble');
  await release(tue.cx, tue.cy);
  await until(`document.querySelector('.swg-detail[data-detail-event-id="ev-tue-crowd"]')`);
  assert.equal(await detailCount(), openBefore + 1, 'the click opens Details');
  await key('Escape');
  await until(`!document.querySelector('.swg-detail')`);
  await park();

  // 9. The first frame is the card itself: same box, colors and text positions. Then it only grows.
  const freeze = `
    window.__frozen = new Promise((resolve) => {
      new MutationObserver((_, seen) => {
        const bubble = document.querySelector('${BUBBLE}.is-open');
        if (!bubble) return;
        seen.disconnect();
        bubble.getBoundingClientRect();
        const anims = bubble.getAnimations({ subtree: true });
        anims.forEach((a) => a.pause());
        window.__seek = (ms) => anims.forEach((a) => { a.currentTime = ms; });
        window.__seek(0);
        resolve(anims.length);
      }).observe(document.querySelector('.swg'), { childList: true, subtree: true, attributes: true, attributeFilter: ['data-hover-phase'] });
    });`;
  const frame = (id) => js(`
    const bubble = document.querySelector('${BUBBLE}');
    const card = document.querySelector('${cardSel('ID')}'.replace('ID', ${JSON.stringify(id)}));
    const box = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };
    const start = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top + r.height / 2]; };
    // The source's short hover fade is independent of the bubble's growth. Compare the intended hovered tones.
    card.getAnimations().forEach((animation) => animation.finish());
    const cs = getComputedStyle(bubble);
    const ks = getComputedStyle(card);
    // Resolve color-mix to painted RGB before comparing colors.
    const ctx = document.createElement('canvas').getContext('2d');
    const paint = (color) => { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
    const cardNames = [...card.querySelectorAll('.swg-event-person-name')];
    return {
      bubble: box(bubble), card: box(card),
      time: [start(bubble.querySelector('.swg-event-time')), start(card.querySelector('.swg-event-time'))],
      icon: [start(bubble.querySelector('.swg-status-badge svg')), start(card.querySelector('.swg-status-badge svg'))],
      names: [...bubble.querySelectorAll('.swg-event-person-name')].slice(0, cardNames.length).map((n, i) => [start(n), start(cardNames[i])]),
      dots: [...card.querySelectorAll('.swg-person-dot')].map((d, i) => [start(bubble.querySelectorAll('.swg-person-dot')[i]), start(d)]),
      nameOpacity: getComputedStyle(bubble.querySelector('.swg-event-person-name')).opacity,
      bg: cs.backgroundColor,
      paint: [cs.backgroundColor, ks.backgroundColor, cs.borderTopColor, ks.borderTopColor].map(paint),
      radius: [cs.borderRadius, ks.borderRadius], shadow: cs.boxShadow, opacity: cs.opacity,
    };`);
  const near = (a, b, tol, what) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tol, `${what}: ${a} vs ${b}`));

  for (const [id, grows] of [['ev-wed-overlap-group', 'down'], ['ev-tue-crowd', 'down'], ['ev-fri-crowd', 'left']]) {
    const at = await rectOf(cardSel(id));
    await js(freeze);
    await mouse(at.cx, at.cy);
    assert.ok((await js('return window.__frozen')) > 5, `${id} opens with transitions`);
    const f0 = await frame(id);
    near(f0.bubble, f0.card, 0.6, `${id} starts on the card's bounds`);
    near(f0.time[0], f0.time[1], 1, `${id} time starts in place`);
    near(f0.icon[0], f0.icon[1], 1, `${id} status starts in place`);
    f0.names.forEach(([a, b]) => near(a, b, 1, `${id} name starts in place`));
    f0.dots.forEach(([a, b]) => near(a, b, 1, `${id} status dot starts in place`));
    near(f0.paint[0], f0.paint[1], 6, `${id} keeps the card's hovered fill`);
    near(f0.paint[2], f0.paint[3], 6, `${id} keeps the card's hovered border`);
    assert.equal(f0.radius[0], f0.radius[1], `${id} keeps the card's corners`);
    assert.equal(f0.opacity, '1');
    await shot(`motion-${id}-0`);
    let last = f0;
    for (const ms of [30, 60, 110, 190]) {
      await js(`window.__seek(${ms})`);
      const f = await frame(id);
      assert.ok(f.bubble[2] >= last.bubble[2] - 0.1 && f.bubble[3] >= last.bubble[3] - 0.1, `${id} only grows`);
      near([f.bubble[1]], [f0.bubble[1]], 0.6, `${id} top stays put`);
      if (grows === 'left') near([f.bubble[0] + f.bubble[2]], [f0.bubble[0] + f0.bubble[2]], 0.6, `${id} right edge stays put`);
      else near([f.bubble[0]], [f0.bubble[0]], 0.6, `${id} left edge stays put`);
      assert.equal(f.nameOpacity, '1', 'names stay solid');
      assert.equal(f.opacity, '1', 'the bubble never fades');
      last = f;
      await shot(`motion-${id}-${ms}`);
    }
    await js(`document.querySelector('${BUBBLE}').getAnimations({ subtree: true }).forEach((a) => a.finish())`);
    await settled(id);
    const open = await frame(id);
    assert.notEqual(open.shadow, 'none', 'the open bubble floats');
    assert.equal(open.bg, f0.bg, `${id} tint holds while open`);
    await shot(`open-${id}`);

    // It closes back onto the card, and lets the pointer through while it does.
    await js(`const b = document.querySelector('${BUBBLE}');
      window.__closing = new Promise((resolve) => {
        new MutationObserver((_, observer) => {
          if (b.dataset.hoverPhase !== 'closing') return;
          observer.disconnect();
          const passesThrough = getComputedStyle(b).pointerEvents === 'none';
          const height = b.getAnimations().find((animation) => animation.transitionProperty === 'height');
          if (!height) return resolve(null);
          height.pause();
          height.currentTime = 0;
          const start = b.getBoundingClientRect().height;
          height.currentTime = height.effect.getComputedTiming().endTime * 0.9;
          const end = b.getBoundingClientRect().height;
          height.finish();
          resolve({ start, end, passesThrough });
        }).observe(b, { attributes: true, attributeFilter: ['data-hover-phase'] });
      });`);
    await park();
    const closing = await js('return window.__closing');
    assert.ok(closing, 'closing animates the bubble height');
    assert.ok(closing.passesThrough, 'a closing bubble never blocks the card under it');
    near([closing.start], [open.bubble[3]], 0.6, 'starts shrinking at full height');
    assert.ok(closing.end < closing.start - 10, `shrinks back (${closing.end} from ${closing.start})`);
  }

  // 10. Full roster and a handle for each student; one tab stop per session; Details by click.
  await mouse(tue.cx, tue.cy);
  await settled('ev-tue-crowd');
  const roster = await js(`
    const b = document.querySelector('${BUBBLE}');
    const box = b.getBoundingClientRect();
    const inside = (el) => { const r = el.getBoundingClientRect(); return r.left >= box.left && r.right <= box.right + 0.5 && r.bottom <= box.bottom + 0.5; };
    return {
      names: b.querySelectorAll('.swg-event-person-name').length,
      handles: [...b.querySelectorAll('[data-drag-student-id]')].filter((h) => inside(h) && getComputedStyle(h).opacity === '1').length,
      allInside: [...b.querySelectorAll('.swg-event-person-name, .swg-hover-open-btn, .swg-status-badge')].every(inside),
      tabStops: [...b.querySelectorAll('button, [tabindex], a, input')].filter((el) => el.tabIndex >= 0).length,
    };`);
  assert.deepEqual(roster, { names: 6, handles: 6, allInside: true, tabStops: 0 });
  const btn = await rectOf('.swg-hover-open-btn');
  await mouse(btn.cx, btn.cy);
  await press(btn.cx, btn.cy);
  await release(btn.cx, btn.cy);
  await until(`document.querySelector('.swg-detail[data-detail-event-id="ev-tue-crowd"]')`);
  await gone();
  await key('Escape');
  await until(`!document.querySelector('.swg-detail')`);
  assert.equal(await js('return document.activeElement.dataset.eventId'), 'ev-tue-crowd', 'focus returns to the card');
  await park();

  // 11. Escape closes it and it stays closed under a still pointer; the neighbor then opens normally.
  const group = await rectOf(cardSel('ev-wed-overlap-group'));
  const solo = await rectOf(cardSel('ev-wed-overlap-solo'));
  await mouse(group.cx, group.cy);
  await settled('ev-wed-overlap-group');
  await key('Escape');
  await gone();
  await mouse(group.cx + 2, group.cy);
  await sleep(260);
  assert.equal(await js(`return document.querySelectorAll('${BUBBLE}').length`), 0, 'Escape keeps it closed');
  await mouse(solo.cx, solo.cy);
  await settled('ev-wed-overlap-solo');
  await shot('open-ev-wed-overlap-solo');
  // Moving straight from one card to the next swaps bubbles.
  await mouse(tue.cx, tue.cy);
  await settled('ev-tue-crowd');
  assert.equal(await js(`return document.querySelectorAll('${BUBBLE}').length`), 1);

  // 12. Wheel goes back to the grid; scrolling or resizing drops the bubble at once.
  wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(tue.cx), y: Math.round(tue.cy), deltaX: 0, deltaY: -60, canScroll: true });
  await until(`document.querySelector('.swg-scroll').scrollTop > 0`);
  await js(`document.querySelector('.swg-scroll').scrollTop = 0`);
  await park();
  for (const move of [`document.querySelector('.swg-scroll').scrollTop = 20`, `document.querySelector('.main').dispatchEvent(new Event('scroll'))`, `window.dispatchEvent(new Event('resize'))`]) {
    await mouse(group.cx, group.cy);
    await settled('ev-wed-overlap-group');
    await js(move);
    await until(`document.querySelectorAll('${BUBBLE}').length === 0`, `${move} drops the bubble`);
    await js(`document.querySelector('.swg-scroll').scrollTop = 0`);
    await park();
  }

  // 13. The whole bubble drags the session, a handle drags its student, and neither clicks through.
  const starts = await js('return window.__UX_STATE__.sessionDragStarts.length');
  const opened = await detailCount();
  await mouse(tue.cx, tue.cy);
  await settled('ev-tue-crowd');
  const lastName = await rectOf(`${BUBBLE} .swg-hover-person:last-child .swg-event-person-name`);
  await mouse(lastName.left + 10, lastName.cy);
  await press(lastName.left + 10, lastName.cy);
  assert.equal(await js('return window.__UX_STATE__.sessionDragStarts.length'), starts + 1, 'pressing the roster area starts a session drag');
  await release(lastName.left + 10, lastName.cy);
  await until(`document.querySelector('.swg-detail')`);
  assert.equal(await detailCount(), opened + 1, 'a press without a drag is a click');
  await key('Escape');
  await until(`!document.querySelector('.swg-detail')`);
  await park();

  await mouse(tue.cx, tue.cy);
  await settled('ev-tue-crowd');
  const grip = await rectOf(`${BUBBLE} [data-drag-student-id="ev-tue-crowd-5"]`);
  await mouse(grip.cx, grip.cy);
  await press(grip.cx, grip.cy);
  await mouse(solo.cx - 20, solo.cy - 4, 'mouseMove', { modifiers: ['leftButtonDown'] });
  await mouse(solo.cx, solo.cy, 'mouseMove', { modifiers: ['leftButtonDown'] });
  await until(`document.querySelector('${BUBBLE}.is-drag-passthrough [data-drag-student-id="ev-tue-crowd-5"]')`);
  await release(solo.cx, solo.cy);
  const drop = await js('return window.__UX_STATE__.dragEvents.at(-1)');
  assert.deepEqual([drop.kind, drop.studentId, drop.dropEventId], ['drop', 'ev-tue-crowd-5', 'ev-wed-overlap-solo']);
  await sleep(200);
  assert.equal(await detailCount(), opened + 1, 'a drag never clicks through');
  await park();

  // 14. Low on the last day it grows up and left, still holding the card.
  await js(`document.querySelector('.swg-scroll').scrollTop = 9999`);
  const late = await rectOf(cardSel('ev-fri-late'));
  await mouse(late.cx, late.cy);
  await settled('ev-fri-late');
  const grown = await rectOf(BUBBLE);
  near([grown.right, grown.bottom], [late.right, late.bottom], 0.6, 'bottom right corner stays on the card');
  assert.ok(grown.top < late.top - 60 && grown.left < late.left - 20, 'grows up and left');
  await shot('open-up-left');
  await park();

  // A card partly under the sticky weekday header starts from the part that shows.
  await js(`const s = document.querySelector('.swg-scroll'); const c = document.querySelector('${cardSel('ev-mon-crowd')}');
    s.scrollTop += c.getBoundingClientRect().top - document.querySelector('.swg-head').getBoundingClientRect().bottom + 20;`);
  const head = await rectOf('.swg-head');
  const cut = await rectOf(cardSel('ev-mon-crowd'));
  assert.ok(cut.top < head.bottom && cut.bottom > head.bottom + 8, 'fixture card is partly under the header');
  await mouse(cut.cx, cut.bottom - 6);
  await settled('ev-mon-crowd');
  near([(await rectOf(BUBBLE)).top], [head.bottom], 1, 'bubble does not cover the weekday header');
  await park();
  await js(`document.querySelector('.swg-scroll').scrollTop = 0`);

  // 15. Touch goes straight to Details.
  const touched = await detailCount();
  await js(`
    const card = document.querySelector('${cardSel('ev-tue-crowd')}');
    for (const type of ['pointerover', 'pointerdown', 'pointerup']) card.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 40, pointerType: 'touch' }));
    card.click();`);
  await sleep(200);
  assert.equal(await js(`return document.querySelectorAll('${BUBBLE}').length`), 0, 'touch opens no bubble');
  assert.equal(await detailCount(), touched + 1, 'touch opens Details');
  await key('Escape');
  await until(`!document.querySelector('.swg-detail')`);

  // 16. Looks: dark, a custom accent, and a narrow window.
  const look = async (name, id) => {
    const at = await rectOf(cardSel(id));
    await mouse(at.cx, at.cy);
    await settled(id);
    const b = await rectOf(BUBBLE);
    const size = await js('return [innerWidth, innerHeight]');
    assert.ok(b.left >= 0 && b.top >= 0 && b.right <= size[0] && b.bottom <= size[1], `${name} stays in the window`);
    await shot(name);
    await park();
  };
  await js(`window.__UX_CONTROLS__.setTheme('dark')`);
  for (const id of ['ev-wed-overlap-group', 'ev-tue-crowd', 'ev-fri-crowd']) await look(`dark-${id}`, id);
  await js(`window.__UX_CONTROLS__.setAccent('#C9603E')`);
  await look('dark-coral-solo', 'ev-wed-overlap-solo');
  await js(`window.__UX_CONTROLS__.setTheme('light')`);
  await look('light-coral-solo', 'ev-wed-overlap-solo');
  await look('light-coral-group', 'ev-wed-overlap-group');
  win.setContentSize(720, 600);
  await until('window.innerWidth === 720');
  await look('narrow-group', 'ev-wed-overlap-group');
  await look('narrow-fri', 'ev-fri-crowd');

  // 17. Reduced motion: the same bubble, with no growth either way.
  win.setContentSize(1000, 640);
  await until('window.innerWidth === 1000');
  await wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await js(`window.__UX_CONTROLS__.setTheme('light')`);
  await js(freeze);
  const still = await rectOf(cardSel('ev-tue-crowd'));
  await mouse(still.cx, still.cy);
  assert.equal(await js('return window.__frozen'), 0, 'reduced motion runs no transitions');
  assert.ok((await rectOf(BUBBLE)).height > still.height + 60, 'reduced motion opens at full size');
  await js(`window.__reducedClosePhases = [];
    const b = document.querySelector('${BUBBLE}');
    new MutationObserver(() => {
      if (b.dataset.hoverPhase) window.__reducedClosePhases.push(b.dataset.hoverPhase);
    }).observe(b, { attributes: true, attributeFilter: ['data-hover-phase'] });`);
  await mouse(400, 12);
  await until(`document.querySelectorAll('${BUBBLE}').length === 0`, 'reduced motion closes at once');
  assert.deepEqual(await js('return window.__reducedClosePhases'), [], 'reduced motion skips the closing transition');
  wc.debugger.detach();

  assert.deepEqual(outbound, [], `no outbound network requests: ${outbound.join(', ')}`);
  assert.deepEqual(errors, [], `no console errors: ${errors.join('\n')}`);
  console.log('all sessionWeekGridUx Electron checks passed');
  win.destroy();
  app.quit();
};

app.whenReady().then(run).catch((err) => {
  console.error(err);
  app.exit(1);
});
