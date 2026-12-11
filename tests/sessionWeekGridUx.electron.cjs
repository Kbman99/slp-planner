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

const run = async () => {
  const outbound = [];
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    const web = /^(https?|wss?):/i.test(details.url);
    if (web) outbound.push(details.url);
    done({ cancel: web });
  });

  const win = new BrowserWindow({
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

  win.setIgnoreMouseEvents(true);
  win.showInactive();

  const wc = win.webContents;
  const errors = [];
  wc.on('console-message', (e) => {
    if (e.level === 'error') errors.push(e.message);
  });

  const js = (code) => wc.executeJavaScript(`(async () => { ${code} })()`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (expr) => {
    for (let i = 0; i < 200; i++) {
      if (await js(`return Boolean(${expr})`)) return;
      await sleep(25);
    }
    throw new Error(`Timed out waiting for ${expr}\n${errors.join('\n')}`);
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

  await wc.loadFile(path.join(dir, 'dist', 'ux-harness.html'));
  wc.focus();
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
  await until(`document.querySelector('.swg-hover-card[data-hover-event-id="ev-wed-overlap-group"]')`);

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
  await sleep(160);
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
  await until(`document.querySelector('.swg-hover-card[data-hover-event-id="ev-wed-overlap-group"]')`);
  await shot('dark-1360x820-hover');

  await js(`window.__UX_CONTROLS__.setTheme('light')`);
  await sleep(120);
  await shot('light-1360x820-hover');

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
