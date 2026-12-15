// Run by sessionWeekGrid.test.mjs: Electron visual + interactive verification
// for SessionWeekGrid on a temporary standalone harness (light/dark, 1000x640,
// custom accent, dense 6-person group, overlaps, untimed tray, closures, keyboard focus).
// Set SLP_WEEK_GRID_SHOTS to a directory path to save PNG captures.
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { app, BrowserWindow, session } = require('electron');

const dir = process.env.SLP_WEEK_GRID_TEST_DIR;
if (!dir) throw new Error('SLP_WEEK_GRID_TEST_DIR is required');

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
    if (!process.env.SLP_WEEK_GRID_SHOTS) return;
    fs.mkdirSync(process.env.SLP_WEEK_GRID_SHOTS, { recursive: true });
    await sleep(250);
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(process.env.SLP_WEEK_GRID_SHOTS, `${name}.png`), img.toPNG());
  };

  await wc.loadFile(path.join(dir, 'dist', 'harness.html'));
  wc.focus();
  await until(`document.querySelector('.swg-head')`);

  // 1. All 5 Mon-Fri columns visible at 1000x640 with zero outer horizontal scroll.
  const layoutMetrics = await js(`
    const appEl = document.querySelector('.app');
    const main = document.querySelector('.main');
    const swg = document.querySelector('.swg');
    const scroll = document.querySelector('.swg-scroll');
    const headers = [...document.querySelectorAll('.swg-day-head')].map((el) => {
      const r = el.getBoundingClientRect();
      return { iso: el.dataset.dayIso, left: r.left, right: r.right, width: r.width };
    });
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      mainOverflowX: main.scrollWidth - main.clientWidth,
      swgOverflowX: swg.scrollWidth - swg.clientWidth,
      scrollOverflowX: scroll.scrollWidth - scroll.clientWidth,
      headers,
      appBg: getComputedStyle(appEl).backgroundColor,
    };
  `);

  assert.equal(layoutMetrics.headers.length, 5, 'five weekday headers');
  assert.ok(layoutMetrics.mainOverflowX <= 1, `no .main horizontal overflow (got ${layoutMetrics.mainOverflowX})`);
  assert.ok(layoutMetrics.swgOverflowX <= 1, `no .swg horizontal overflow (got ${layoutMetrics.swgOverflowX})`);
  assert.ok(layoutMetrics.scrollOverflowX <= 1, `no .swg-scroll horizontal overflow (got ${layoutMetrics.scrollOverflowX})`);
  for (const h of layoutMetrics.headers) {
    assert.ok(h.width >= 110, `column ${h.iso} readable width (got ${h.width})`);
    assert.ok(h.right <= layoutMetrics.innerWidth + 1, `column ${h.iso} inside viewport (${h.right} <= ${layoutMetrics.innerWidth})`);
  }

  // 2. Exact top time anchors on overlapping events (no false vertical shift).
  const overlapMetrics = await js(`
    const a = document.querySelector('[data-event-id="ev-overlap-a"]').getBoundingClientRect();
    const b = document.querySelector('[data-event-id="ev-overlap-b"]').getBoundingClientRect();
    const col = document.querySelector('[data-day-col="2026-12-08"]').getBoundingClientRect();
    return {
      aTop: Math.round(a.top - col.top),
      bTop: Math.round(b.top - col.top),
      aLeft: a.left,
      bLeft: b.left,
      aRight: a.right,
    };
  `);
  // Range starts at 7:00 (auto-expanded for 7:30 early session), 96px/hr:
  // 9:00 = 120 min -> 192px; 9:15 = 135 min -> 216px (exact 24px difference).
  assert.equal(overlapMetrics.aTop, 192, '9:00 overlap starts at exact 192px');
  assert.equal(overlapMetrics.bTop, 216, '9:15 overlap starts at exact 216px');
  assert.ok(overlapMetrics.bLeft >= overlapMetrics.aRight - 1, 'overlapping events sit side by side');

  // 3. Sticky date header stays pinned when scrolling time vertically.
  const stickyMetrics = await js(`
    const scroll = document.querySelector('.swg-scroll');
    const beforeTop = document.querySelector('.swg-head').getBoundingClientRect().top;
    scroll.scrollTop = 260;
    await new Promise((r) => requestAnimationFrame(r));
    const afterTop = document.querySelector('.swg-head').getBoundingClientRect().top;
    const scrolled = scroll.scrollTop;
    scroll.scrollTop = 0;
    await new Promise((r) => requestAnimationFrame(r));
    return { beforeTop: Math.round(beforeTop), afterTop: Math.round(afterTop), scrolled };
  `);
  assert.ok(stickyMetrics.scrolled > 100, 'scroll container scrolled vertically');
  assert.ok(Math.abs(stickyMetrics.afterTop - stickyMetrics.beforeTop) <= 1, 'sticky header stayed pinned');

  await shot('light-1000x640');

  // 4. Dense 6-person group: open via keyboard Enter, read all 6 names without hover,
  // invoke caller action, and close with Escape restoring focus.
  await js(`document.querySelector('[data-event-id="ev-dense-6"]').focus()`);
  await key('Enter');
  await until(`document.querySelector('.swg-detail[data-detail-event-id="ev-dense-6"]')`);

  const denseDetail = await js(`
    const dlg = document.querySelector('.swg-detail');
    const r = dlg.getBoundingClientRect();
    const names = [...dlg.querySelectorAll('.swg-detail-student-name')].map((el) => el.textContent.trim());
    const statuses = [...dlg.querySelectorAll('.swg-detail-student .swg-status-badge')].map((el) => el.textContent.trim());
    return {
      focusedInside: dlg === document.activeElement || dlg.contains(document.activeElement),
      inViewport: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1,
      names,
      statuses,
    };
  `);
  assert.equal(denseDetail.focusedInside, true, 'focus moved into named details dialog');
  assert.equal(denseDetail.inViewport, true, 'details dialog stays within 1000x640 viewport');
  assert.equal(denseDetail.names.length, 6, 'all 6 individual names present in details');
  assert.deepEqual(denseDetail.names, [
    'Amara Brooks',
    'Caleb Chen',
    'Devon Diaz',
    'Elena Foster',
    'Gavin Hale',
    'Hannah Kim',
  ]);
  assert.ok(denseDetail.statuses.includes('Seen'), 'includes Seen status word');
  assert.ok(denseDetail.statuses.includes('Absent'), 'includes Absent status word');
  assert.ok(denseDetail.statuses.includes('Excused'), 'includes Excused status word');

  await shot('light-1000x640-dense-detail');

  // Invoke a caller action from the details panel.
  const actionResult = await js(`
    const btn = [...document.querySelectorAll('.swg-detail-btn')].find((b) => b.textContent.trim() === 'Edit session');
    btn.click();
    return window.__HARNESS_STATE__.lastAction;
  `);
  assert.deepEqual(actionResult, { eventId: 'ev-dense-6', actionId: 'edit' });

  // Escape closes details and restores focus to trigger button.
  await key('Escape');
  await until(`!document.querySelector('.swg-detail')`);
  const focusRestored = await js(`return document.activeElement?.dataset?.eventId`);
  assert.equal(focusRestored, 'ev-dense-6', 'Escape restored focus to event trigger');

  // 5. Untimed tray and no duplicated draft content.
  const untimedAndDraft = await js(`
    return {
      untimedCount: document.querySelectorAll('[data-untimed="true"]').length,
      supersededExists: Boolean(document.querySelector('[data-event-id="ev-saved-superseded"]')),
      draftExists: Boolean(document.querySelector('[data-event-id="ev-draft-active"]')),
    };
  `);
  assert.equal(untimedAndDraft.untimedCount, 1, 'untimed event rendered in untimed tray');
  assert.equal(untimedAndDraft.supersededExists, false, 'superseded saved log not duplicated');
  assert.equal(untimedAndDraft.draftExists, true, 'active draft rendered once');

  // 5b. Empty slot click quantizes to 15-min slot and fires onSelectSlot.
  const slotPicked = await js(`
    const col = document.querySelector('[data-day-col="2026-12-09"]');
    const r = col.getBoundingClientRect();
    // 7:00 start at 96px/hr: 120..144px is the 8:15–8:30 slot (495 min)
    col.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + 20, clientY: r.top + 124 }));
    return window.__HARNESS_STATE__.lastSlot;
  `);
  assert.deepEqual(slotPicked, { date: '2026-12-09', startMin: 495 });

  // 6. Dark theme + custom accent verification at 1000x640.
  await js(`window.__HARNESS_CONTROLS__.setTheme('dark'); window.__HARNESS_CONTROLS__.setAccent('#2F7BC8');`);
  await sleep(120);
  const darkCheck = await js(`
    const appEl = document.querySelector('.app');
    return {
      theme: appEl.dataset.theme,
      accent: appEl.style.getPropertyValue('--purple'),
    };
  `);
  assert.equal(darkCheck.theme, 'dark');
  assert.equal(darkCheck.accent, '#2F7BC8');
  await shot('dark-1000x640-custom-accent');

  // 7. Empty state verification.
  await js(`window.__HARNESS_CONTROLS__.setEmpty(true);`);
  await until(`document.querySelector('.swg-empty')`);
  await shot('dark-1000x640-empty');

  assert.deepEqual(outbound, [], `no outbound network requests: ${outbound.join(', ')}`);
  assert.deepEqual(errors, [], `no console errors: ${errors.join('\n')}`);
  console.log('all sessionWeekGrid Electron checks passed');
  win.destroy();
  app.quit();
};

app.whenReady().then(run).catch((err) => {
  console.error(err);
  app.exit(1);
});
