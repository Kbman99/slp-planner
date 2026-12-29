// Run by keyboardGaps.test.mjs: the Electron side, used both as the main process and as the window's preload.
const path = require('node:path');
const dir = process.env.SLP_KEYBOARD_TEST_DIR;

if (process.type === 'renderer') {
  window.desktop = require('./desktopStub.cjs')(dir);
} else {
  const assert = require('node:assert/strict');
  const openPage = require('./electronPage.cjs');
  const CTRL = process.platform === 'darwin' ? 'meta' : 'control';

  openPage({ dir, preload: __filename, shotDir: process.env.SLP_KEYBOARD_SHOT, shotDelay: 400 }, async ({ wc, js, sleep, until, eq, button, step, shot }) => {
    const key = async (keyCode, modifiers = [], held = modifiers.includes('isAutoRepeat')) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      // Electron sends no character for a key on its own; Enter and Space press buttons and boxes through it.
      if (keyCode === 'Enter' || keyCode === 'Space') wc.sendInputEvent({ type: 'char', keyCode, modifiers });
      if (!held) wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
      await sleep(80);
    };
    const click = async (pattern, within) => {
      await until(button(pattern, within));
      await js(`const b = ${button(pattern, within)}; b.focus(); b.click();`);
      await sleep(50);
    };
    const title = (text) => until(`document.querySelector('.page h1')?.innerText.includes(${JSON.stringify(text)})`, `the page ${text}`);
    const sidebar = async (name) => {
      if (name === 'Progress Reports') {
        await js(`document.querySelector('.sidebar [aria-label="Expand sidebar"]')?.click()`);
        await js(`document.querySelector('.sidebar [aria-label="Expand Paperwork pages"]')?.click()`);
      }
      await click(`/^${name}$/`, '.sidebar');
    };
    const FOCUS = `(document.activeElement.getAttribute('aria-label') || document.activeElement.innerText || document.activeElement.tagName).trim().replace(/\\s+/g, ' ')`;
    const TAB = `document.querySelector('.snap-tab.active').innerText.replace(/\\s+.*/s, '')`;
    const DIALOGS = `document.querySelectorAll('dialog[open]').length`;

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    wc.focus();
    await until(`document.querySelector('.main .page')`);

    step('Caseload: Enter and Down go to the first row that is really listed');
    await sidebar('Caseload');
    // The shortcut only works once the page is up; a slow machine can take a moment.
    await until(`document.querySelector('.ro-search')`, 'the caseload search');
    await key('F', [CTRL]);
    await eq(FOCUS, 'Search caseload');
    await key('Enter');
    await title('Caseload');
    await js(`const s = document.querySelector('select[aria-label="Filter by grade"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '3'); s.dispatchEvent(new Event('change', { bubbles: true }));`);
    await key('Down');
    await eq(FOCUS, 'Bo Sample1', 'the grade filter counts');
    await eq(`[document.querySelector('.ro-search').value, document.querySelector('select[aria-label="Filter by grade"]').value]`, ['', '3']);
    await key('F', [CTRL]);
    await wc.insertText('sample');
    await key('Enter', ['shift']);
    await title('Caseload');
    await key('Enter');
    await title('Bo Sample1');
    await key('Escape');
    await title('Caseload');
    await eq(`document.querySelector('.ro-search').value`, 'sample', 'the search is still there');
    await eq(FOCUS, 'Bo Sample1');
    await key('F', [CTRL]);
    await wc.insertText('nobody');
    await key('Down');
    await key('Enter');
    await title('Caseload');
    await eq(FOCUS, 'Search caseload', 'no match, nowhere to go');
    await click('/^Clear filters$/');
    await key('F', [CTRL]);
    await wc.insertText('zed');
    await key('Enter');
    await title('Caseload');
    await key('Down');
    await eq(FOCUS, 'Dismissed (1)', 'the only match is in the closed section');
    await eq(`document.querySelector('.ro-section-btn').ariaExpanded`, 'false');
    await key('Enter');
    await key('F', [CTRL]);
    await key('Down');
    await eq(FOCUS, 'Zed Sample5');

    await click('/^Spreadsheet$/');
    await key('F', [CTRL]);
    await eq(`document.activeElement.matches('.table-toolbar input.search')`, true);
    await click('/^Roster$/');

    step('student page: arrows move between focused tabs, and between students elsewhere');
    await sidebar('Goals');
    await sidebar('Caseload');
    await js(`document.querySelector('.ro-name-btn').click()`);
    await title('Ada Sample0');
    await key('Right');
    await title('Bo Sample1');
    await js(`document.querySelector('[role="tab"][tabindex="0"]').focus()`);
    await key('Right');
    await eq(`[${TAB}, document.activeElement.ariaSelected]`, ['Sessions', 'true']);
    await key('F', [CTRL]);
    await eq(FOCUS, 'Search notes or goals');
    await shot('student-sessions');
    await key('Right');
    await eq(TAB, 'Sessions', 'arrows stay in the search box');
    await js(`document.querySelector('[role="tab"][tabindex="0"]').focus()`);
    await key('End');
    await eq(TAB, 'Paperwork');
    await key('Right');
    await eq(TAB, 'Overview', 'wraps');
    await key('Left');
    await eq(TAB, 'Paperwork');
    await key('F', [CTRL]);
    await eq(`document.activeElement.role`, 'tab', 'no search box here');
    await key('Home');
    await eq(TAB, 'Overview');
    await eq(`document.querySelectorAll('[role="tab"][tabindex="0"]').length`, 1);
    await title('Bo Sample1');
    await js(`document.activeElement.blur()`);
    await key('Left');
    await title('Ada Sample0');
    await js(`document.querySelector('[role="tab"][tabindex="0"]').focus()`);
    await key('Escape');
    await title('Caseload');

    step('Progress Reports: focus moves to the same box of a row still listed');
    await sidebar('Progress Reports');
    await key('F', [CTRL]);
    await eq(`document.activeElement.matches('.pr-search-wrap input.search')`, true);
    await click('/^All quarters$/');
    await key('F', [CTRL]);
    await eq(`document.activeElement.matches('.table-toolbar input.search')`, true);
    await click('/^Checklist$/');
    const box = (name, what) => `document.querySelector('[aria-label$="${what} for ${name}"]')`;
    const rows = `[...document.querySelectorAll('.pr-student-name')].map((x) => x.innerText.split(' ')[0])`;
    await click('/^To write/');
    const all = await js(`return ${rows}`);
    assert.deepEqual(all, ['Ada', 'Bo', 'Cy', 'Di', 'Ed']);
    await js(`${box('Cy Sample2', 'written')}.focus()`);
    await key('Space');
    await eq(rows, ['Ada', 'Bo', 'Di', 'Ed']);
    await eq(`document.activeElement === ${box('Di Sample3', 'written')}`, true, 'the row below');
    await js(`${box('Ed Sample4', 'written')}.focus()`);
    await key('Space');
    await eq(`document.activeElement === ${box('Di Sample3', 'written')}`, true, 'the last row goes to the one above');
    await js(`${box('Bo Sample1', 'entered in system')}.focus()`);
    await key('Space');
    await eq(`document.activeElement === ${box('Bo Sample1', 'entered in system')}`, true, 'a row that stays keeps the focus');
    await key('Space');
    await click('/^To enter/');
    await eq(rows, ['Cy', 'Ed']);
    await js(`${box('Cy Sample2', 'entered in system')}.focus()`);
    await key('Space');
    await eq(`document.activeElement === ${box('Ed Sample4', 'entered in system')}`, true);
    await key('Space');
    await eq(FOCUS, 'To enter 0', 'nothing left: the filter');
    await key('Tab');
    await eq(FOCUS, 'Done 2');
    await key('Enter');
    await js(`${box('Cy Sample2', 'written')}.focus()`);
    await key('Space');
    await eq(`document.activeElement === ${box('Ed Sample4', 'written')}`, true, 'unchecking too');
    await shot('progress-reports');

    step('goal drawer: Ctrl+Enter saves once, and only when it can');
    await sidebar('Goals');
    await click('/^Add goal$/');
    await until(`document.querySelector('.form-drawer[open]')`);
    await eq(`document.querySelector('.form-drawer-keys').innerText`, process.platform === 'darwin' ? 'Cmd+Enter to save' : 'Ctrl+Enter to save');
    const field = (label) => `[...document.querySelectorAll('.form-drawer label')].find((l) => l.innerText.startsWith(${JSON.stringify(label)})).querySelector('input, select, textarea')`;
    const set = (label, v) =>
      js(`const i = ${field(label)}; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), 'value').set.call(i, ${JSON.stringify(v)});
        i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); i.focus();`);
    await set('Full goal', 'Invented goal text');
    await key('Enter', [CTRL]);
    await eq(DIALOGS, 1, 'no student yet');
    await js(`${button('/^Cancel$/', '.form-drawer')}.focus()`);
    await key('Enter', [CTRL]);
    await eq(DIALOGS, 1, 'and it does not press a focused Cancel');
    await set('Student', 's0');
    await set('Goal', 'Goal 2');
    await shot('goal-drawer');
    for (let i = 0; i < 3; i++) {
      await key('Escape');
      await eq(DIALOGS, 2, 'Esc asks first');
      await key('Enter', [CTRL]);
      await eq(DIALOGS, 1, 'Ctrl+Enter there answers the question, Keep editing, and saves nothing');
    }
    await key('Escape');
    await js(`document.querySelectorAll('dialog[open]')[1].querySelector('.dlg').focus(); document.activeElement.blur()`);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))`);
    await eq(DIALOGS, 2, 'the drawer leaves the key to the question on top');
    await click('/^Keep editing$/', 'dialog[open]');
    const typed = `${field('Full goal')}.value`;
    await js(`${field('Full goal')}.focus()`);
    await key('Enter');
    await eq(typed.replace('.value', '.value.length > 18'), true, 'Enter alone is a new line');
    await key('Enter', [CTRL, 'shift']);
    await eq(DIALOGS, 1);
    await key('Enter', [CTRL, 'isAutoRepeat']);
    await eq(DIALOGS, 1, 'a key already held down saves nothing');
    await key('Enter', [CTRL]);
    await eq(DIALOGS, 0);
    await eq(FOCUS, 'Add goal', 'focus goes back');
    const goals = async () => {
      await click('/^Table$/');
      const n = await js(`return document.querySelectorAll('.grid tbody tr').length`);
      await click('/^Progress$/');
      return n;
    };
    assert.equal(await goals(), 7, 'one goal added');
    await click('/^Add goal$/');
    await until(`document.querySelector('.form-drawer[open]')`);
    await set('Student', 's1');
    await set('Goal', 'Goal 2');
    await set('Nickname', 'Invented two');
    await js(`${button('/^Add objective$/', '.form-drawer')}.click()`);
    await until(`document.querySelector('[aria-label="Objective 1 target"]')`);
    await js(`document.querySelector('[aria-label="Objective 1 target"]').focus()`);
    await key('Enter', [CTRL], true);
    await key('Enter', [CTRL, 'isAutoRepeat']);
    wc.sendInputEvent({ type: 'keyUp', keyCode: CTRL === 'meta' ? 'Meta' : 'Control' });
    await key('Enter', ['isAutoRepeat']);
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await eq(DIALOGS, 0, 'a key still held does not open the form again');
    assert.equal(await goals(), 8, 'saved once from a field with its own Enter');

    step('Sessions: Ctrl+F finds the table search, and Edit is always visible');
    await sidebar('Sessions');
    const before = await js(`return ${FOCUS}`);
    await key('F', [CTRL]);
    await eq(FOCUS, before, 'This week has no search');
    await click('/^Table$/');
    await key('F', [CTRL]);
    await eq(`document.activeElement.matches('.page input.search')`, true);
    await wc.insertText('cy');
    await key('F', [CTRL]);
    await eq(`getSelection().toString()`, 'cy', 'selected, ready to replace');
    const edit = `document.querySelector('td.sl-edit .btn')`;
    await eq(`[getComputedStyle(${edit}).opacity, ${edit}.getAttribute('aria-label').replace(/ on .*/, '')]`, ['1', 'Edit session for Cy Sample2']);
    await js(`document.querySelector('.page input.search').select()`);
    await wc.insertText('sample');
    await shot('sessions-table');
  });
}
