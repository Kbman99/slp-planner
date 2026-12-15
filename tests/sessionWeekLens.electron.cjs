// Run by sessionWeekLens.test.mjs: the Week Lens maps each minute to the same pixel for rail
// labels, cards, slot clicks, availability shading, the drop highlight, DOM drop resolution and
// keyboard lens moves; the lens freezes during a drag; Tempo marks keep words beside colour and a
// readable selection in both themes and with extreme custom accents.
// Set SLP_WEEK_LENS_SHOTS to a directory path to save PNG captures.
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { app, BrowserWindow, session } = require('electron');

const dir = process.env.SLP_WEEK_LENS_TEST_DIR;
if (!dir) throw new Error('SLP_WEEK_LENS_TEST_DIR is required');

app.setPath('userData', path.join(dir, 'profile'));
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const run = async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    done({ cancel: /^(https?|wss?):/i.test(details.url) });
  });

  const win = new BrowserWindow({ enableLargerThanScreen: true,
    show: false,
    width: 1280,
    height: 900,
    useContentSize: true,
    skipTaskbar: true,
    opacity: 0,
    webPreferences: { contextIsolation: true, sandbox: false, backgroundThrottling: false },
  });
  // Windows and macOS clamp a new window to the screen (CI runners have small ones); resizing afterwards isn't clamped.
  win.setContentSize(1280, 900);
  win.setIgnoreMouseEvents(true);
  win.showInactive();

  const wc = win.webContents;
  const errors = [];
  wc.on('console-message', (e) => {
    if (e.level === 'error') errors.push(e.message);
  });
  const js = (code) => wc.executeJavaScript(`(async () => { ${code} })()`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (expr, what = expr) => {
    for (let i = 0; i < 200; i++) {
      if (await js(`return Boolean(${expr})`)) return;
      await sleep(25);
    }
    throw new Error(`Timed out waiting for ${what}\n${errors.join('\n')}`);
  };
  const key = async (keyCode) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode });
    wc.sendInputEvent({ type: 'keyUp', keyCode });
    await sleep(120);
  };
  const shot = async (name) => {
    if (!process.env.SLP_WEEK_LENS_SHOTS) return;
    fs.mkdirSync(process.env.SLP_WEEK_LENS_SHOTS, { recursive: true });
    await sleep(250);
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(process.env.SLP_WEEK_LENS_SHOTS, `${name}.png`), img.toPNG());
  };

  await wc.loadFile(path.join(dir, 'dist', 'lens-harness.html'));
  wc.focus();
  // Keep the page focused even when another window owns OS focus, so :focus-visible is reliable.
  wc.debugger.attach('1.3');
  await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await until(`document.querySelector('.swg-body')`);

  // An independent copy of the transform, rebuilt from the canvas data attributes.
  await js(`
    window.__px = (m) => {
      const d = document.querySelector('.swg-body').dataset;
      const s = +d.rangeStartMin, h = +d.hourHeightPx;
      if (d.lensStartMin === undefined) return ((m - s) / 60) * h;
      const ls = +d.lensStartMin, le = +d.lensEndMin, i = +d.lensHourHeightPx, o = +d.outsideHourHeightPx;
      if (m <= ls) return ((m - s) / 60) * o;
      if (m <= le) return ((ls - s) / 60) * o + ((m - ls) / 60) * i;
      return ((ls - s) / 60) * o + ((le - ls) / 60) * i + ((m - le) / 60) * o;
    };
    window.__rel = (el) => {
      const body = document.querySelector('.swg-body').getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { top: r.top - body.top, height: r.height, bottom: r.bottom - body.top };
    };
    window.__colPoint = (iso, min, dy = 2) => {
      const col = document.querySelector('[data-day-col="' + iso + '"]').getBoundingClientRect();
      return { x: col.left + col.width * 0.85, y: col.top + window.__px(min) + dy };
    };
    window.__clickAt = (iso, min, dy = 2) => {
      const p = window.__colPoint(iso, min, dy);
      const el = document.elementFromPoint(p.x, p.y);
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, detail: 1 }));
      return el.closest('[data-event-id]') ? 'card' : 'column';
    };
  `);

  const alignment = () =>
    js(`
      // The drop highlight eases between slots; measure where it settles.
      document.getAnimations().forEach((a) => a.finish());
      const off = [];
      for (const btn of document.querySelectorAll('.swg-hour-btn')) {
        const m = +btn.dataset.lensHour;
        const r = window.__rel(btn);
        off.push(['hour ' + m, r.top, window.__px(m)]);
        off.push(['hour end ' + m, r.bottom, window.__px(Math.min(m + 60, +document.querySelector('.swg-body').dataset.rangeEndMin))]);
      }
      for (const card of document.querySelectorAll('.swg-event[data-event-id]')) {
        off.push(['card ' + card.dataset.eventId, window.__rel(card).top, window.__px(+card.dataset.startMin)]);
      }
      const hl = document.querySelector('.ssm-slot-highlight[data-slot-highlight-date="2026-12-07"]');
      off.push(['highlight top', window.__rel(hl).top, window.__px(615)]);
      off.push(['highlight bottom', window.__rel(hl).bottom, window.__px(645)]);
      const run = document.querySelector('[data-drag-availability-day="2026-12-09"] .sdal-run');
      off.push(['availability top', window.__rel(run).top, window.__px(600)]);
      off.push(['availability bottom', window.__rel(run).bottom, window.__px(660)]);
      const now = document.querySelector('.swg-now-line');
      off.push(['now line', window.__rel(now).top, window.__px(640)]);
      return off.filter(([, a, b]) => Math.abs(a - b) > 1);
    `);

  // 1. Full week: uniform scale, interactive rail, everything aligned.
  let base = await js(`return {
    lens: document.querySelector('.swg-body').dataset.lensStartMin ?? null,
    pressed: [...document.querySelectorAll('.swg-hour-btn[aria-pressed="true"]')].length,
    overflowX: document.querySelector('.swg-scroll').scrollWidth - document.querySelector('.swg-scroll').clientWidth,
    nested: document.querySelectorAll('.swg button button').length,
  }`);
  assert.equal(base.lens, null);
  assert.equal(base.pressed, 0);
  assert.ok(base.overflowX <= 1, `no horizontal overflow (${base.overflowX})`);
  assert.equal(base.nested, 0);
  assert.deepEqual(await alignment(), [], 'uniform scale aligns');
  await shot('full-week-light');

  // 2. Activating an hour asks for that lens; the grid follows the caller's value.
  await js(`document.querySelector('.swg-hour-btn[data-lens-hour="600"]').click()`);
  await until(`document.querySelector('.swg-body').dataset.lensStartMin === '600'`, 'lens at 10:00');
  assert.deepEqual(await js('return window.__LENS__.lensCalls'), [600]);
  const lensState = await js(`return {
    pressed: [...document.querySelectorAll('.swg-hour-btn[aria-pressed="true"]')].map((b) => +b.dataset.lensHour),
    tabStops: [...document.querySelectorAll('.swg-hour-btn[tabindex="0"]')].map((b) => +b.dataset.lensHour),
    corner: document.querySelector('.swg-corner').innerText.trim(),
    status: document.querySelector('.swg-corner [role="status"]').textContent,
    lensH: document.querySelector('.swg-body').dataset.lensHourHeightPx,
    outsideH: document.querySelector('.swg-body').dataset.outsideHourHeightPx,
    groupH: document.querySelector('[data-event-id="group-1000"]').getBoundingClientRect().height,
  }`);
  assert.deepEqual(lensState.pressed, [600, 660]);
  assert.deepEqual(lensState.tabStops, [600]);
  assert.match(lensState.corner, /Lens/);
  assert.match(lensState.status, /10:00–12:00/);
  assert.ok(+lensState.lensH > +lensState.outsideH);
  assert.ok(lensState.groupH > 80, `lens card is expanded (${lensState.groupH})`);
  assert.deepEqual(await alignment(), [], 'lens scale aligns labels, cards, overlays and now line');

  // 3. Clicks use the inverse transform, in the lens and in compressed hours.
  assert.equal(await js(`return window.__clickAt('2026-12-07', 645, 3)`), 'column');
  assert.equal(await js(`return window.__clickAt('2026-12-10', 495, 1)`), 'column');
  assert.equal(await js(`return window.__clickAt('2026-12-11', 735, 1)`), 'column');
  assert.deepEqual(await js('return window.__LENS__.slots'), [
    { date: '2026-12-07', startMin: 645 },
    { date: '2026-12-10', startMin: 495 },
    { date: '2026-12-11', startMin: 735 },
  ]);

  // 4. The DOM drop resolver reads the same transform from the canvas.
  const drops = await js(`
    const resolve = (iso, min, dy) => {
      const p = window.__colPoint(iso, min, dy);
      return window.__RESOLVE__({ clientX: p.x, clientY: p.y }, { sourcePlanId: 'p1', sourceDate: '2026-12-07', studentId: 'a' }, { mode: 'student', durationMin: 30 })?.destination?.start;
    };
    const grab = (iso, min) => {
      const p = window.__colPoint(iso, min, -2);
      return window.__RESOLVE__({ clientX: p.x, clientY: p.y + 20, grabOffsetY: 20 }, { sourcePlanId: 'p1', sourceDate: '2026-12-07' }, { mode: 'occurrence', durationMin: 30 })?.destination?.start;
    };
    return [resolve('2026-12-10', 675, 2), resolve('2026-12-10', 525, 1), grab('2026-12-10', 690), grab('2026-12-10', 810)];
  `);
  assert.deepEqual(drops, [675, 525, 690, 810], 'drops land on the slot drawn under the pointer');

  // 5. Keyboard on the rail moves the lens and keeps focus with it.
  await js(`document.querySelector('.swg-hour-btn[data-lens-hour="600"]').focus()`);
  await key('Down');
  await until(`document.querySelector('.swg-body').dataset.lensStartMin === '660'`, 'ArrowDown moves the lens');
  await until(`document.activeElement?.dataset.lensHour === '660'`, 'focus follows the lens');
  await key('Up');
  await key('Up');
  await until(`document.querySelector('.swg-body').dataset.lensStartMin === '540'`, 'ArrowUp twice');
  await key('End');
  await until(`document.querySelector('.swg-body').dataset.lensStartMin === '780'`, 'End clamps so two hours fit');
  await until(`document.activeElement?.dataset.lensHour === '780'`);
  await key('Home');
  await until(`document.querySelector('.swg-body').dataset.lensStartMin === '480'`, 'Home');
  assert.deepEqual(await alignment(), [], 'aligned after keyboard moves');

  // 6. The lens freezes for the length of a drag.
  await js(`window.__CTRL__.setLens(600)`);
  await until(`document.querySelector('.swg-body').dataset.lensStartMin === '600'`);
  await js(`window.__CTRL__.setDragging(true)`);
  await sleep(60);
  await js(`window.__CTRL__.setLens(720)`);
  await sleep(120);
  const frozen = await js(`return {
    lens: document.querySelector('.swg-body').dataset.lensStartMin,
    disabled: [...document.querySelectorAll('.swg-hour-btn')].every((b) => b.disabled),
  }`);
  assert.deepEqual(frozen, { lens: '600', disabled: true }, 'frozen while dragging');
  await js(`window.__CTRL__.setDragging(false)`);
  await until(`document.querySelector('.swg-body').dataset.lensStartMin === '720'`, 'lens follows once the drag ends');
  await js(`window.__CTRL__.setLens(600)`);
  await until(`document.querySelector('.swg-body').dataset.lensStartMin === '600'`);

  // 7. Tempo marks: pulses per participant, straight edge + check for logged, words for types.
  const marks = await js(`
    const pulses = (id) => (document.querySelector('[data-event-id="' + id + '"] .swg-wave path').getAttribute('d').match(/ C/g) || []).length;
    const text = (id) => document.querySelector('[data-event-id="' + id + '"]').innerText.replace(/\\s+/g, ' ');
    return {
      solo: pulses('solo-830'), group: pulses('group-1000'), logged: pulses('logged-1030'), meeting: pulses('ard-1100'),
      loggedCheck: Boolean(document.querySelector('[data-event-id="logged-1030"] .swg-event-check')),
      groupText: text('group-1000'), meetingText: text('ard-1100'), evalText: text('eval-1300'),
      meetingIcon: Boolean(document.querySelector('[data-event-id="ard-1100"] .lucide-calendar-days')),
    };
  `);
  assert.equal(marks.solo, 1, 'one pulse for an individual');
  assert.equal(marks.group, 3, 'one pulse per participant');
  assert.equal(marks.logged, 0, 'logged work has a straight edge');
  assert.equal(marks.meeting, 0, 'appointments have a straight edge');
  assert.equal(marks.loggedCheck, true);
  assert.match(marks.groupText, /Group · 3/);
  assert.match(marks.meetingText, /Meeting/);
  assert.match(marks.meetingText, /ARD · Harper/);
  assert.match(marks.evalText, /Assessment/);
  assert.equal(marks.meetingIcon, true);

  // 8. Keyboard focus shows a cramped compressed card unclipped.
  const beforeH = await js(`
    document.querySelector('[data-event-id="eval-1300"]').focus();
    return document.querySelector('[data-event-id="short-1400"]').getBoundingClientRect().height;
  `);
  await key('Tab');
  await until(`document.activeElement?.dataset.eventId === 'short-1400'`, 'Tab reaches the compressed card');
  const unclipped = await js(`
    const card = document.querySelector('[data-event-id="short-1400"]');
    return { before: ${beforeH}, after: card.getBoundingClientRect().height, clipped: card.scrollHeight - card.clientHeight, focusVisible: card.matches(':focus-visible'), cramped: card.dataset.cramped };
  `);
  assert.equal(unclipped.cramped, 'true');
  assert.equal(unclipped.focusVisible, true, 'keyboard focus is visible');
  assert.ok(unclipped.clipped <= 1, `focused card is unclipped (${JSON.stringify(unclipped)})`);
  assert.ok(unclipped.after >= unclipped.before);
  await js(`document.activeElement?.blur()`);

  // 9. Selection is the strong fill and stays readable in both themes and extreme accents.
  const contrast = () =>
    js(`
      const ctx = document.createElement('canvas').getContext('2d');
      const rgb = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
      const card = document.querySelector('[data-event-id="group-1000"]');
      const bg = getComputedStyle(card).backgroundColor;
      const time = getComputedStyle(card.querySelector('.swg-event-time')).color;
      const name = getComputedStyle(card.querySelector('.swg-event-person-name')).color;
      const plainBg = getComputedStyle(document.querySelector('[data-event-id="solo-900"]')).backgroundColor;
      const plainTime = getComputedStyle(document.querySelector('[data-event-id="solo-900"] .swg-event-time')).color;
      return { time: ratio(time, bg), name: ratio(name, bg), plain: ratio(plainTime, plainBg), selected: card.classList.contains('is-selected') };
    `);
  for (const [theme, accent] of [['light', '#7c5cfa'], ['dark', '#7c5cfa'], ['light', '#f2c14e'], ['dark', '#f2c14e'], ['light', '#1f2a44'], ['dark', '#1f2a44']]) {
    await js(`window.__CTRL__.setTheme('${theme}'); window.__CTRL__.setAccent('${accent}'); window.__CTRL__.setSelected('group-1000');`);
    await until(`document.querySelector('[data-event-id="group-1000"].is-selected')`);
    await sleep(200);
    const c = await contrast();
    assert.ok(c.time >= 4.5 && c.name >= 4.5, `${theme} ${accent} selected text contrast ${JSON.stringify(c)}`);
    assert.ok(c.plain >= 4.5, `${theme} ${accent} card time contrast ${JSON.stringify(c)}`);
    if (accent === '#7c5cfa') await shot(`lens-${theme}-selected`);
    await js(`window.__CTRL__.setSelected(null)`);
    await until(`!document.querySelector('.swg-detail')`);
  }

  // 10. Back to the full week restores the uniform scale.
  await js(`window.__CTRL__.setTheme('light'); window.__CTRL__.setAccent('#7c5cfa'); window.__CTRL__.setLens(null)`);
  await until(`document.querySelector('.swg-body').dataset.lensStartMin === undefined`, 'full week');
  assert.deepEqual(await alignment(), [], 'uniform again');
  await js(`window.__CTRL__.setTheme('dark')`);
  await shot('full-week-dark');

  assert.deepEqual(errors, [], `no console errors\n${errors.join('\n')}`);
  console.log('all sessionWeekLens Electron checks passed');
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
