// Run by dataSafety.test.mjs: the app's real main process and preload on a scratch data folder, with saves that can be
// made to fail, file dialogs that answer by themselves, and a simulated clock jump for idle lock.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, dialog, session } = require('electron');

const dir = process.env.SLP_SAFETY_TEST_DIR;
process.env.SLP_DATA_DIR = path.join(dir, 'data');
process.env.VITE_DEV_URL = pathToFileURL(path.join(dir, 'dist', 'index.html')).href;
const backups = path.join(dir, 'data', 'backups');
const PASSWORD = 'synthetic password';

let diskFails = false;
const database = require('../electron/db.cjs');
const { open } = database;
let db;
database.open = (file) => {
  db = open(file);
  const { apply } = db;
  db.apply = (ops) => {
    if (diskFails) throw new Error('Synthetic disk failure');
    apply(ops);
  };
  return db;
};

/** Each message box shown by the main process, and the button it will answer with. */
const boxes = [];
let boxAnswer = 0;
dialog.showMessageBox = async (_win, options) => {
  boxes.push(options);
  return { response: boxAnswer };
};
let picked = '';
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
let whileSaving = async () => {};
dialog.showSaveDialog = async () => {
  await whileSaving();
  return { canceled: false, filePath: path.join(dir, 'exported.json') };
};

app.on('browser-window-created', (_e, win) => {
  // Shown but see-through, and without taking focus: a hidden window draws no frames.
  win.setOpacity(0);
  win.setSkipTaskbar(true);
  win.setIgnoreMouseEvents(true);
  win.show = win.showInactive;
  win.webContents.setBackgroundThrottling(false);
});

let lastStep = 'starting the planner';
const step = (name) => {
  lastStep = name;
  console.log(`- ${name}`);
};
const students = () => db.load().students.length;

async function run() {
  const outbound = [];
  session.defaultSession.webRequest.onBeforeRequest((d, done) => {
    const web = /^(https?|wss?):/i.test(d.url);
    if (web) outbound.push(d.url);
    done({ cancel: web });
  });
  while (!BrowserWindow.getAllWindows().length) await new Promise((r) => setTimeout(r, 20));
  const win = BrowserWindow.getAllWindows()[0];
  const wc = win.webContents;
  const js = (code) => wc.executeJavaScript(`(async () => { ${code} })()`);
  const until = async (expr, what = expr) => {
    for (let i = 0; i < 900; i++) {
      // A reload drops the call that is running.
      if (await js(`return Boolean(${expr})`).catch(() => false)) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`Timed out waiting for ${what}\n${await js('return document.body.innerText.slice(0, 2500)')}`);
  };
  const button = (label, within = 'body') =>
    `[...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((b) => b.innerText.trim() === ${JSON.stringify(label)})`;
  const click = async (label, within) => {
    await until(`${button(label, within)} && !${button(label, within)}.disabled`, `the button ${label}`);
    await js(`${button(label, within)}.click()`);
  };
  const type = (selector, value) =>
    js(`const i = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(value)});
      i.dispatchEvent(new Event('input', { bubbles: true }));`);
  const says = (text) => until(`document.body.innerText.includes(${JSON.stringify(text)})`, `the text "${text}"`);
  const nextMessageBox = async () => {
    for (let i = 0; i < 300; i++) {
      if (boxes.length) return boxes.shift();
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Timed out waiting for a native message box\n${await js('return document.body.innerText.slice(0, 1500)')}`);
  };
  const shot = async (name) => {
    if (!process.env.SLP_SAFETY_SHOT) return;
    await new Promise((r) => setTimeout(r, 400));
    fs.writeFileSync(path.join(process.env.SLP_SAFETY_SHOT, `${name}.png`), (await wc.capturePage()).toPNG());
  };
  const NAME = '.settings-name input';
  const name = () => js(`return document.querySelector(${JSON.stringify(NAME)}).value`);
  const unlock = async () => {
    await until(`document.querySelector('.lock-card input')`);
    await type('.lock-card input', PASSWORD);
    await click('Unlock');
  };
  const settings = async () => {
    await click('Settings', '.sidebar');
    await until(`document.querySelector(${JSON.stringify(NAME)})`);
  };
  const locked = `document.querySelector('.lock-card') && !document.querySelector('.sidebar')`;
  const restore = async (file, content) => {
    picked = path.join(dir, file);
    fs.writeFileSync(picked, content);
    await click('Restore from backup');
  };

  await until(`document.querySelector('.sidebar')`);
  await settings();

  step('files that are not backups are refused without asking to replace anything');
  for (const content of ['{}', '[]', '{"students":[],"foo":1}', '{"version":1,']) {
    await js(`document.querySelectorAll('[role=status]').forEach((e) => (e.dataset.old = '1'))`);
    await restore('other.json', content);
    await says("other.json wasn't restored.");
    await until(`document.querySelector('[role=status]:not([data-old])')`);
    assert.equal(await js(`return Boolean(document.querySelector('dialog[open]'))`), false);
  }
  assert.equal(students(), 3);
  await shot('refused');

  step('a real one shows what it holds, and the planner is copied before it is replaced');
  await type(NAME, 'Typed just before');
  await restore('good.json', fs.readFileSync(path.join(dir, 'backup.json'), 'utf8'));
  await says('This backup has: 1 student.');
  await says('It replaces everything in the planner now: 3 students.');
  await shot('confirm-restore');
  await click('Restore', 'dialog');
  await says('Restored from good.json. What was here before is kept on this computer as slp-before-restore-');
  assert.equal(students(), 1);
  const copy = fs.readdirSync(backups).find((f) => f.startsWith('slp-before-restore-'));
  const before = JSON.parse(fs.readFileSync(path.join(backups, copy), 'utf8'));
  assert.equal(before.students.length, 3);
  assert.equal(before.settings.userName, 'Typed just before', 'the copy has the last edit');
  await shot('restored');

  step('that copy restores too');
  await restore('copy.json', JSON.stringify(before));
  await click('Restore', 'dialog');
  await says('Restored from copy.json.');
  assert.equal(students(), 3);

  step('erasing is refused when the planner cannot be copied first');
  const { load, vacuumInto } = db;
  db.load = db.vacuumInto = () => {
    throw new Error('Synthetic copy failure');
  };
  await type('[aria-label="Type ERASE to confirm"]', 'ERASE');
  await click('Erase all data');
  await says("a safety copy of your current planner couldn't be made");
  Object.assign(db, { load, vacuumInto });
  assert.equal(students(), 3);

  step('Lock now asks before dropping an edit that cannot be saved');
  await js(`await window.desktop.lock.enable(${JSON.stringify(PASSWORD)}); setTimeout(() => location.reload(), 0);`);
  await until(button('Lock now', '.sidebar'), 'lock enabled after reload');
  await until(`document.querySelector('.sidebar')`);
  await settings();
  diskFails = true;
  await type(NAME, 'Unsaved');
  await click('Lock now', '.sidebar');
  await says("so the planner hasn't locked");
  assert.equal(await js('return document.activeElement.innerText'), 'Keep working');
  await shot('ask');
  await click('Try again', 'dialog');
  await until(`${button('Try again', 'dialog')}?.disabled === false`);
  await click('Keep working', 'dialog');
  await until(`!document.querySelector('dialog[open]')`);
  assert.equal(await name(), 'Unsaved');

  step('the idle lock covers the planner and keeps the edit');
  const idle = () => js('const now = Date.now.bind(Date); Date.now = () => now() + 60 * 60_000;');
  await idle();
  await says("Your last changes couldn't be saved yet.");
  await shot('covered');
  const atCenter = await js(`return Boolean(document.elementFromPoint(innerWidth / 2, 40).closest('.lock-cover'))`);
  assert.equal(atCenter, true);
  await type('.lock-cover input', 'wrong');
  await click('Unlock');
  await says('That password is not right.');
  await unlock();
  await until(`!document.querySelector('.lock-cover')`);
  assert.equal(await name(), 'Unsaved');

  step('it locks for real once the edit is saved');
  await js(`window.dispatchEvent(new Event('mousedown'))`);
  await idle();
  await until(`document.querySelector('.lock-cover')`);
  diskFails = false;
  await until(locked, 'the real lock');
  await assert.rejects(js('return window.desktop.load()'), /LOCKED/);
  await unlock();
  await until(`document.querySelector('.sidebar')`);
  await settings();
  assert.equal(await name(), 'Unsaved');

  step('a backup is not written when the app locks behind the file dialog');
  whileSaving = () => js('await window.desktop.lock.lock(); setTimeout(() => location.reload(), 0);');
  await click('Export backup (.json)');
  await until(locked, 'the lock screen');
  assert.match((await nextMessageBox()).message, /wasn't saved/);
  assert.equal(fs.existsSync(path.join(dir, 'exported.json')), false);
  whileSaving = async () => {};
  await unlock();
  await until(`document.querySelector('.sidebar')`);
  await settings();
  await click('Export backup (.json)');
  await says('Backup saved.');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'exported.json'), 'utf8')).slpPlanner, 'encrypted-backup');

  step('closing with an edit that cannot be saved keeps the window open when asked to');
  diskFails = true;
  await type(NAME, 'Typed while closing');
  win.close();
  assert.match((await nextMessageBox()).message, /aren't saved/);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(win.isDestroyed(), false);
  assert.equal(await name(), 'Typed while closing');

  step('quitting straight after typing saves first');
  diskFails = false;
  await type(NAME, 'Last edit');
  assert.deepEqual(outbound, [], 'nothing tried to reach the web');
  const quit = new Promise((r) => app.once('quit', r));
  app.quit();
  await quit;
  assert.equal(boxes.length, 0);
}

require('../electron/main.cjs');
setTimeout(() => {
  console.error(`Timed out while ${lastStep}`);
  app.exit(1);
}, 80_000).unref();
app.whenReady().then(run).then(
  () => console.log('all checks passed'),
  (e) => {
    console.log(e.stack);
    app.exit(1);
  },
);
