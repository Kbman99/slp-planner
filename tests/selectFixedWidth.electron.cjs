// Run by selectFixedWidth.test.mjs in Electron: the same table of selects, with and without `fixedWidth`.
const path = require('node:path');
const assert = require('node:assert/strict');
const { app, BrowserWindow, session } = require('electron');
const dir = process.env.SLP_SELECT_TEST_DIR;
app.setPath('userData', path.join(dir, 'profile'));
// Another window in front must not stop this one drawing.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const run = async () => {
  session.defaultSession.webRequest.onBeforeRequest((d, done) => done({ cancel: /^(https?|wss?):/i.test(d.url) }));
  const win = new BrowserWindow({ enableLargerThanScreen: true,
    show: false,
    width: 1000,
    height: 700,
    skipTaskbar: true,
    opacity: 0,
    webPreferences: { backgroundThrottling: false },
  });
  // Windows and macOS clamp a new window to the screen (CI runners have small ones); resizing afterwards isn't clamped.
  win.setSize(1000, 700);
  win.showInactive();
  const wc = win.webContents;
  const errors = [];
  wc.on('console-message', (e) => e.level === 'error' && errors.push(e.message));
  await wc.loadFile(path.join(dir, 'dist', 'index.html'));
  const js = (code) => wc.executeJavaScript(`(async () => { ${code} })()`);
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (expr) => {
    for (let i = 0; i < 200; i++) {
      if (await js(`return Boolean(${expr})`)) return;
      await pause(25);
    }
    throw new Error(`Timed out waiting for ${expr}\n${errors.join('\n')}`);
  };
  await until(`document.querySelectorAll('select').length === 8`);
  wc.debugger.attach('1.3');
  const cdp = (method, params) => wc.debugger.sendCommand(method, params);
  // Focus events, without taking the keyboard from whoever is using the computer.
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });

  const el = (id) => `document.getElementById(${JSON.stringify(id)})`;
  const state = (id) => js(`const s = ${el(id)}; return { value: s.value, open: s.matches(':open'), focused: document.activeElement === s }`);
  const saves = () => js('return window.saves.splice(0)');
  const key = async (code, char) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode: code });
    if (char) wc.sendInputEvent({ type: 'char', keyCode: char });
    wc.sendInputEvent({ type: 'keyUp', keyCode: code });
    await pause(60);
  };
  const type = async (text) => {
    for (const c of text) await key(c.toUpperCase(), c);
  };
  /** Pressed and released like a real click; the list opens on the press. */
  const click = async (id) => {
    const at = await js(`const r = ${el(id)}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...at });
    // Its reply can wait for the open list to close.
    cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...at }).catch(() => {});
    await until(`${el(id)}.matches(':open')`);
  };

  // Only the second table opts in.
  const contain = (id) => js(`return getComputedStyle(${el(id)}).contain`);
  assert.equal(await contain('plain-0'), 'none');
  assert.equal(await contain('fixed-0'), 'size');

  // Same boxes, at the app's text size, a larger one, and zoomed; a long choice doesn't widen either column.
  for (const [font, zoom] of [['', 1], ['19px', 1], ['', 1.5]]) {
    win.webContents.setZoomFactor(zoom);
    await js(`for (const s of document.querySelectorAll('select')) s.style.fontSize = ${JSON.stringify(font)}`);
    await pause(100);
    const boxes = (kind) =>
      js(`return [0, 1, 2, 3].map((i) => {
        const s = document.getElementById('${kind}-' + i), r = s.getBoundingClientRect(), td = s.parentElement.getBoundingClientRect();
        return [r.width, r.height, td.width, td.height];
      })`);
    const plain = await boxes('plain');
    assert.ok(plain.every((b) => b[0] > 50 && b[1] > 15), JSON.stringify(plain));
    assert.deepEqual(await boxes('fixed'), plain, `font ${font || 'default'}, zoom ${zoom}`);
  }
  win.webContents.setZoomFactor(1);
  await js(`for (const s of document.querySelectorAll('select')) s.style.fontSize = ''`);
  await pause(100);

  for (const kind of ['plain', 'fixed']) {
    const id = (n) => `${kind}-${n}`;
    // Assistive tech is given every choice before the select is ever focused.
    const { result } = await cdp('Runtime.evaluate', { expression: el(id(0)) });
    const { nodes } = await cdp('Accessibility.queryAXTree', { objectId: result.objectId, role: 'option' });
    assert.deepEqual(nodes.map((n) => n.name.value).slice(1, 4), ['Present', 'Makeup', 'Student Absent'], kind);
    assert.equal(nodes.length, 6, kind);

    // The first click opens the whole list.
    await click(id(0));
    assert.deepEqual(await state(id(0)), { value: 'Present', open: true, focused: true }, `${kind}: click`);
    if (process.platform === 'darwin') {
      // The native macOS menu takes OS input. The invisible test window can open it but cannot send it menu keys.
      // Reopen the harness and verify the React change path with the same option that the accessibility tree exposed.
      await wc.loadFile(path.join(dir, 'dist', 'index.html'));
      await until(`${el(id(0))}`);
      await js(`const select = ${el(id(0))}; select.value = 'long'; select.dispatchEvent(new Event('change', { bubbles: true }));`);
      await until(`${el(id(0))}.value === 'long'`);
      assert.deepEqual(await saves(), [[id(0), 'long']]);
      assert.equal(await js(`return ${el(id(3))}.selectedOptions[0].text`), 'Retired choice', kind);
      continue;
    }
    await key('Escape');
    await until(`!${el(id(0))}.matches(':open')`);
    await type('a');
    await until(`${el(id(0))}.value === 'long'`);
    assert.deepEqual(await state(id(0)), { value: 'long', open: false, focused: true }, `${kind}: type-ahead after click`);
    assert.deepEqual(await saves(), [[id(0), 'long']]);

    // Tab moves on; typing picks without opening, and arrows step.
    await key('Tab');
    await type('sch');
    assert.deepEqual(await state(id(1)), { value: 'School Event', open: false, focused: true }, `${kind}: type-ahead`);
    await key('Up');
    assert.equal((await state(id(1))).value, 'Student Absent', `${kind}: arrow`);
    await saves();

    // Opened from the keyboard, then typed in.
    await key('Tab');
    await key('F4');
    assert.equal((await state(id(2))).open, true, `${kind}: F4`);
    await type('ma');
    await key('Enter');
    assert.deepEqual(await state(id(2)), { value: 'Makeup', open: false, focused: true }, `${kind}: typed in the list`);
    assert.deepEqual(await saves(), [[id(2), 'Makeup']]);

    // A saved value that left the list is still shown.
    assert.equal(await js(`return ${el(id(3))}.selectedOptions[0].text`), 'Retired choice', kind);
  }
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
