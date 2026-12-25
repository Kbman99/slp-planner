// Run by billingScope.test.mjs: the Electron side, used both as the main process and as the window's preload.
const path = require('node:path');
const dir = process.env.SLP_BILLING_TEST_DIR;

if (process.type === 'renderer') {
  const t = (window.__t = { copied: [], saves: [] });
  // Never the real clipboard.
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => void t.copied.push(text) } });
  window.desktop = require('./desktopStub.cjs')(dir, {
    apply: async (ops) => void t.saves.push(ops),
  });
} else {
  const assert = require('node:assert/strict');
  const openPage = require('./electronPage.cjs');

  openPage({ dir, preload: __filename }, async ({ wc, js, until, button, click, step }) => {
    /** Through React's own change event, so it also works while a dialog makes the page inert. */
    const search = (text) =>
      js(`const i = document.querySelector('input.search');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)});
        i.dispatchEvent(new Event('input', { bubbles: true }));`);
    const choose = (label, value) =>
      js(`const s = [...document.querySelectorAll('.billing-filter')].find((l) => l.firstChild.textContent === ${JSON.stringify(label)}).querySelector('select');
        s.value = ${JSON.stringify(value)};
        s.dispatchEvent(new Event('change', { bubbles: true }));`);
    const view = () =>
      js(`const texts = (s) => [...document.querySelectorAll(s)].map((e) => e.innerText.trim());
        return {
          sessions: Number(texts('.stats .stat-value')[0]),
          notBilled: Number(texts('.stats .stat-value')[2]),
          rows: document.querySelectorAll('.grid .billing-note').length,
          actions: texts('.page-actions button'),
          pager: texts('.table-pager-summary')[0] ?? '',
        }`);
    const expectView = async (expected, message) => {
      await until(`Number(document.querySelector('.stats .stat-value')?.innerText) === ${expected.sessions}`, `${expected.sessions} sessions: ${message}`);
      assert.deepEqual(await view(), expected, message);
    };
    /** Copies, and returns how many notes there were for each student. */
    const copied = async () => {
      await js('__t.copied.length = 0');
      await click('/^Copy \\d+ notes?$/', '.page-actions');
      await until('__t.copied.length === 1');
      await until(`!(${button('/^Copied$/', '.page-actions')})`, 'the Copy button to be ready again');
      const notes = (await js('return __t.copied[0]')).split('\n\n');
      const count = {};
      for (const n of notes) {
        const name = /– (\S+) Sample:/.exec(n)[1];
        count[name] = (count[name] ?? 0) + 1;
      }
      return count;
    };
    /** The session ids written by the next save, with what `billed` became. */
    const saved = async () => {
      await until('__t.saves.length', 'a save');
      const saves = await js('return __t.saves.splice(0)');
      const out = {};
      for (const ops of saves) {
        assert.deepEqual([ops.deletes, ops.kv], [[], []]);
        for (const u of ops.upserts) {
          assert.equal(u.c, 'sessionLogs');
          out[u.id] = JSON.parse(u.data).billed;
        }
      }
      return out;
    };
    const ids = (student, n, billed) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${student}-${i}`, billed]));
    const dialogText = () => js(`return document.querySelector('dialog[open]').innerText`);
    const confirmed = async () => {
      await click('/^Mark billed$/', 'dialog[open]');
      await until(`!document.querySelector('dialog[open]')`);
    };

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    await until(`document.querySelector('.main .page')`);
    await click('/^Sessions$/', '.sidebar');
    await click('/not billed/');
    await until(`document.querySelector('.page h1')?.innerText.includes('Billing Log')`);
    await js('__t.saves.length = 0');

    const ALL = {
      sessions: 130,
      notBilled: 130,
      rows: 50,
      actions: ['Copy 130 notes', 'Mark 130 as billed'],
      pager: 'Showing 1–50 of 130',
    };
    step('without a search, every page counts');
    await expectView(ALL, 'all unbilled');
    await until("document.querySelector('.page-sub')?.innerText.includes('district-approved')");
    assert.deepEqual(await copied(), { Zinnia: 3, Quillon: 60, Bodhi: 67 });

    step('a search narrows the counts, the copy and the billing');
    await search('zinnia');
    await expectView(
      { sessions: 3, notBilled: 3, rows: 3, actions: ['Copy 3 notes', 'Mark 3 as billed'], pager: 'Showing 1–3 of 3 (filtered from 130)' },
      'three matches',
    );
    assert.deepEqual(await copied(), { Zinnia: 3 });
    await click('/^Mark 3 as billed$/');
    await until(`document.querySelector('dialog[open]')`);
    assert.match(await dialogText(), /Mark 3 sessions as billed\?[\s\S]*This includes only sessions matching “zinnia”\./);

    step('what was confirmed is what is billed, though the page changed behind the question');
    await search('');
    await until(`document.querySelector('.stats .stat-value').innerText === '130'`);
    const other = await js(`const row = [...document.querySelectorAll('.grid tbody tr')].find((r) => r.innerText.includes('Bodhi'));
      row.querySelector('input.cell-check').click(); return true;`);
    assert.equal(other, true);
    await until(`document.querySelector('.stats .stat-value').innerText === '129'`);
    await confirmed();
    await until(`document.querySelector('.undo-toast')?.innerText.includes('Marked 3 sessions as billed')`);
    await until(`document.querySelector('.stats .stat-value').innerText === '126'`);
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(await saved(), { ...ids('zinnia', 3, true), 'bodhi-0': true });
    await click('/^Undo/', '.undo-toast');
    await until(`document.querySelector('.stats .stat-value').innerText === '129'`);
    assert.deepEqual(await saved(), ids('zinnia', 3, false), 'undo reverses only the confirmed sessions');

    step('matches on later pages are billed and undone too');
    await search('quillon');
    await expectView(
      { sessions: 60, notBilled: 60, rows: 50, actions: ['Copy 60 notes', 'Mark 60 as billed'], pager: 'Showing 1–50 of 60 (filtered from 129)' },
      'two pages of matches',
    );
    await js(`document.querySelector('[aria-label="Next page"]').click()`);
    await until(`document.querySelectorAll('.grid .billing-note').length === 10`, 'the second page');
    assert.deepEqual(await copied(), { Quillon: 60 });
    await click('/^Mark 60 as billed$/');
    await until(`document.querySelector('dialog[open]')`);
    assert.match(await dialogText(), /Mark 60 sessions as billed\?[\s\S]*matching “quillon” across all pages\./);
    await confirmed();
    await until(`document.querySelector('.grid .empty')?.innerText.includes('No matches.')`);
    assert.deepEqual(await view(), { sessions: 0, notBilled: 0, rows: 0, actions: ['Mark as billed'], pager: '' });
    assert.equal(await js(`return document.querySelector('.page-actions .btn-primary').disabled`), true);
    assert.deepEqual(await saved(), ids('quillon', 60, true));
    await click('/^Undo/', '.undo-toast');
    await until(`document.querySelector('.stats .stat-value').innerText === '60'`);
    assert.deepEqual(await saved(), ids('quillon', 60, false));

    step('clearing the search brings every session back, on page 1');
    await search('');
    await expectView(
      { sessions: 129, notBilled: 129, rows: 50, actions: ['Copy 129 notes', 'Mark 129 as billed'], pager: 'Showing 1–50 of 129' },
      'search cleared',
    );

    step('the search works with the filters, and skips sessions already billed');
    await choose('Show', 'all');
    await search('zinnia');
    await expectView(
      { sessions: 4, notBilled: 3, rows: 4, actions: ['Copy 4 notes', 'Mark 3 as billed'], pager: 'Showing 1–4 of 4 (filtered from 132)' },
      'one of four is billed',
    );
    await choose('Student', 'quillon');
    await until(`document.querySelector('.stats .stat-value').innerText === '0'`);
    await search('');
    await expectView(
      { sessions: 60, notBilled: 60, rows: 50, actions: ['Copy 60 notes', 'Mark 60 as billed'], pager: 'Showing 1–50 of 60' },
      'one student',
    );

    step('text that is not on the page finds nothing');
    await search('false');
    await expectView({ sessions: 0, notBilled: 0, rows: 0, actions: ['Mark as billed'], pager: '' }, 'hidden checkbox value');
  });
}
