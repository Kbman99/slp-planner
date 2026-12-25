// Shared Electron test window, network isolation, DOM helpers, and exit lifecycle.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, session } = require('electron');

module.exports = function openPage(options, fn) {
  const {
    dir,
    width = 1280,
    height = 860,
    useContentSize = false,
    preload,
    offscreen = false,
    plugins = false,
    occlusion = false,
    untilTimeout = 5000,
    untilInterval = 25,
    keyDelay = 80,
    describe,
    shotDir,
    shotDelay = 350,
    ignoreErrors,
    marker = 'all checks passed',
  } = options;

  if (!dir) throw new Error('openPage requires dir');
  app.setPath('userData', path.join(dir, 'profile'));
  if (occlusion) app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

  const run = async () => {
    const outbound = [];
    session.defaultSession.webRequest.onBeforeRequest((d, done) => {
      const web = /^(https?|wss?):/i.test(d.url);
      if (web) outbound.push(d.url);
      done({ cancel: web });
    });

    const webPreferences = preload
      ? { preload, contextIsolation: false, sandbox: false, backgroundThrottling: false }
      : { contextIsolation: true, sandbox: false, backgroundThrottling: false };
    if (offscreen) webPreferences.offscreen = true;
    if (plugins) webPreferences.plugins = true;

    const win = new BrowserWindow({
      enableLargerThanScreen: true,
      show: false,
      width,
      height,
      ...(useContentSize ? { useContentSize: true } : {}),
      skipTaskbar: true,
      opacity: 0,
      webPreferences,
    });
    // Windows and macOS clamp a new window to the screen (CI runners have small ones); resizing afterwards isn't clamped.
    if (useContentSize || offscreen) win.setContentSize(width, height);
    else win.setSize(width, height);
    win.setIgnoreMouseEvents(true);
    if (!offscreen) win.showInactive();

    const wc = win.webContents;
    const errors = [];
    wc.on('console-message', (e) => e.level === 'error' && errors.push(e.message));
    if (offscreen) wc.on('page-title-updated', (e) => e.preventDefault());

    const js = (code) => wc.executeJavaScript(`(async () => { ${code} })()`);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (expr, what = expr) => {
      const end = Date.now() + untilTimeout;
      while (Date.now() < end) {
        if (await js(`return Boolean(${expr})`)) return;
        await sleep(untilInterval);
      }
      const extra = describe ? await describe(js) : await js('return document.body.innerText.slice(0, 900)');
      throw new Error(`Timed out waiting for ${what}\n${errors.join('\n')}\n${extra}`);
    };
    const eq = async (expr, expected, message) => assert.deepEqual(await js(`return (${expr})`), expected, message ?? expr);
    const key = async (keyCode, modifiers = []) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      if (keyCode === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r', modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
      await sleep(keyDelay);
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
    const shot = async (name) => {
      if (!shotDir) return;
      await sleep(shotDelay);
      fs.writeFileSync(path.join(shotDir, `${name}.png`), (await wc.capturePage()).toPNG());
    };

    try {
      await fn({ win, wc, js, sleep, until, eq, key, setInput, button, click, sidebar, step, shot, errors, outbound });
      assert.deepEqual(outbound, [], `no outbound requests: ${outbound.join(', ')}`);
      const unexpected = ignoreErrors ? errors.filter((m) => !ignoreErrors.test(m)) : errors;
      assert.deepEqual(unexpected, [], `console errors: ${unexpected.join('\n')}`);
      if (marker) console.log(marker);
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  };

  app.whenReady().then(run).then(
    () => app.exit(0),
    (err) => {
      console.error(err?.stack || err);
      app.exit(1);
    },
  );
};
