// Bug-report screenshots: free-text clinical notes on the Student Snapshot are blurred even when they name no one,
// while labels stay readable and every mark is removed afterwards. Synthetic DOM and data only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let server, blur, defaults;
before(async () => {
  server = await createTestLoader();
  ({ piiBlur: blur, defaults } = await server.loadLibs(['piiBlur', 'defaults']));
});
after(() => server?.close());

// ---- A tiny DOM: just what applyPiiBlur touches (selectors used by PII_SELECTOR_LIST, closest, text walking). ----

class Text {
  constructor(value) {
    this.nodeValue = value;
    this.parentElement = null;
  }
}

class El {
  constructor(tag, attrs = {}) {
    this.tagName = tag.toUpperCase();
    this.attrs = new Map(Object.entries(attrs));
    this.children = [];
    this.parentElement = null;
  }
  get classList() {
    return (this.attrs.get('class') ?? '').split(/\s+/).filter(Boolean);
  }
  hasAttribute(a) {
    return this.attrs.has(a);
  }
  getAttribute(a) {
    return this.attrs.has(a) ? this.attrs.get(a) : null;
  }
  setAttribute(a, v) {
    this.attrs.set(a, String(v));
  }
  removeAttribute(a) {
    this.attrs.delete(a);
  }
  get textContent() {
    return this.children.map((c) => (c instanceof Text ? c.nodeValue : c.textContent)).join('');
  }
  matches(list) {
    return splitList(list).some((sel) => matchComplex(parseComplex(sel), this));
  }
  closest(list) {
    for (let el = this; el; el = el.parentElement) if (el.matches(list)) return el;
    return null;
  }
  *descendants() {
    for (const c of this.children) {
      if (c instanceof El) {
        yield c;
        yield* c.descendants();
      }
    }
  }
  querySelectorAll(list) {
    return [...this.descendants()].filter((el) => el.matches(list));
  }
}
class HTMLInputElement extends El {}
class HTMLTextAreaElement extends El {}
class HTMLSelectElement extends El {}

const splitList = (list) => list.split(',').map((s) => s.trim()).filter(Boolean);

function parseCompound(s) {
  const preds = [];
  let i = 0;
  const tag = s.match(/^[a-z][a-z0-9]*/i);
  if (tag) {
    const t = tag[0].toUpperCase();
    preds.push((el) => el.tagName === t);
    i = tag[0].length;
  }
  while (i < s.length) {
    const rest = s.slice(i);
    let m;
    if ((m = rest.match(/^\.([\w-]+)/))) {
      const c = m[1];
      preds.push((el) => el.classList.includes(c));
    } else if ((m = rest.match(/^\[([\w-]+)(?:="([^"]*)")?\]/))) {
      const [, a, v] = m;
      preds.push((el) => (v === undefined ? el.hasAttribute(a) : el.getAttribute(a) === v));
    } else if ((m = rest.match(/^:not\(([^)]*)\)/))) {
      const inner = parseCompound(m[1]);
      preds.push((el) => !inner(el));
    } else {
      throw new Error(`Test DOM does not support selector "${s}"`);
    }
    i += m[0].length;
  }
  return (el) => preds.every((p) => p(el));
}

/** [pred, combinator, pred, ...] where combinator is '>' or ' '. */
function parseComplex(sel) {
  const tokens = sel.replace(/\s*>\s*/g, ' > ').trim().split(/\s+/);
  const parts = [];
  for (const t of tokens) {
    if (t === '>') parts.push('>');
    else {
      if (parts.length && typeof parts[parts.length - 1] === 'function') parts.push(' ');
      parts.push(parseCompound(t));
    }
  }
  return parts;
}

function matchComplex(parts, el) {
  const at = (idx, node) => {
    if (!parts[idx](node)) return false;
    if (idx === 0) return true;
    if (parts[idx - 1] === '>') return Boolean(node.parentElement) && at(idx - 2, node.parentElement);
    for (let p = node.parentElement; p; p = p.parentElement) if (at(idx - 2, p)) return true;
    return false;
  };
  return at(parts.length - 1, el);
}

function h(tag, attrs, ...kids) {
  const Ctor = { input: HTMLInputElement, textarea: HTMLTextAreaElement, select: HTMLSelectElement }[tag] ?? El;
  const { value, placeholder, selected, ...rest } = attrs ?? {};
  const el = new Ctor(tag, rest);
  if (Ctor === HTMLInputElement || Ctor === HTMLTextAreaElement) {
    el.value = value ?? '';
    el.placeholder = placeholder ?? '';
  }
  if (Ctor === HTMLSelectElement) el.selectedOptions = selected ? [{ textContent: selected }] : [];
  for (const k of kids.flat()) {
    const node = typeof k === 'string' ? new Text(k) : k;
    node.parentElement = el;
    el.children.push(node);
  }
  return el;
}

function installDom(body) {
  Object.assign(globalThis, {
    HTMLElement: El,
    HTMLInputElement,
    HTMLTextAreaElement,
    HTMLSelectElement,
    NodeFilter: { SHOW_TEXT: 4 },
    requestAnimationFrame: (cb) => setTimeout(cb, 0),
    document: {
      body,
      createTreeWalker(root) {
        const texts = [];
        const walk = (el) => {
          for (const c of el.children) {
            if (c instanceof Text) texts.push(c);
            else walk(c);
          }
        };
        walk(root);
        let i = 0;
        return { nextNode: () => texts[i++] ?? null };
      },
    },
  });
}

// ---- Synthetic planner data and a Snapshot-shaped page (class names as rendered by src/pages/Snapshot.tsx). ----

function fixtureData() {
  const d = defaults.emptyData();
  const blank = { name: '', phone: '', email: '' };
  d.students.push({ id: 's1', firstName: 'Zora', lastName: 'Quill', idNumber: '', dob: '', teacher: '', caseManager: '', caregiver1: blank, caregiver2: blank });
  return d;
}

const by = {};
const tag = (key, el) => ((by[key] = el), el);

function snapshotPage() {
  return h(
    'body',
    {},
    h('h1', {}, tag('title', h('span', {}, 'Zora Quill'))),
    h('dl', { class: 'snap-info' }, h('div', {}, tag('notesLabel', h('dt', {}, 'Notes')), tag('studentNotes', h('dd', {}, 'Uses an AAC device at home')))),
    tag('subhead', h('h3', { class: 'snap-subhead' }, 'Recent sessions')),
    h(
      'ul',
      { class: 'snap-rows' },
      h(
        'li',
        {},
        h(
          'button',
          { class: 'snap-row' },
          tag('rowDate', h('span', { class: 'snap-row-date' }, '12/1')),
          h('span', { class: 'snap-row-main' }, 'Artic 80%', tag('rowNote', h('span', { class: 'muted snap-row-note' }, 'Seemed tired after lunch'))),
        ),
      ),
    ),
    // Goals tab, progress view.
    h(
      'li',
      { class: 'snap-goal-item' },
      h(
        'div',
        { class: 'snap-goal-id' },
        h('div', { class: 'snap-goal-head' }, h('span', { class: 'snap-goal-num' }, 'Goal 1'), tag('nick', h('span', { class: 'snap-goal-nick' }, 'Articulation'))),
        tag('goalNote', h('p', { class: 'snap-goal-note' }, 'Responds best to visual cues')),
      ),
      h(
        'ul',
        { class: 'snap-obj-list' },
        h(
          'li',
          { class: 'snap-obj-item' },
          h('div', { class: 'snap-obj-head' }, tag('objText', h('span', { class: 'snap-obj-text' }, h('b', {}, '1.'), ' Produce /r/ in words'))),
          tag('objNote', h('p', { class: 'snap-obj-note' }, 'Self-corrected twice')),
        ),
      ),
      h(
        'details',
        { class: 'snap-goal-more' },
        tag('summary', h('summary', {}, 'Full goal & draft note')),
        h(
          'div',
          { class: 'snap-goal-more-body' },
          tag('fullGoal', h('p', { class: 'snap-goal-full' }, 'Will produce /r/ with 80% accuracy')),
          h('div', { class: 'snap-goal-draft' }, tag('comment', h('div', { class: 'snap-comment' }, 'Steady progress this period'))),
        ),
      ),
    ),
    // Goals tab, table view.
    h(
      'table',
      { class: 'grid snap-table' },
      h(
        'tr',
        {},
        tag('tableFull', h('td', { class: 'snap-wrap snap-long' }, 'Will produce /r/ with 80% accuracy')),
        tag('tableComment', h('td', { class: 'snap-wrap snap-long' }, tag('tableCommentInner', h('div', { class: 'snap-comment' }, 'Steady progress')))),
      ),
    ),
    // Sessions tab.
    h(
      'article',
      { class: 'snap-session-card' },
      h(
        'header',
        { class: 'snap-session-head' },
        tag('sessionDate', h('span', { class: 'snap-session-date' }, 'Dec 1, 2026')),
        tag('sessionAtt', h('span', { class: 'snap-session-att is-seen' }, 'Present')),
      ),
      h(
        'ul',
        { class: 'snap-session-goals' },
        h(
          'li',
          { class: 'snap-session-goal' },
          tag('goalLine', h('div', { class: 'snap-session-goal-line' }, h('strong', {}, 'Goal 1 · Articulation'), h('span', {}, '80%'))),
          tag('sessionGoalNote', h('p', { class: 'snap-session-goal-note' }, 'Needed two prompts')),
          h('ul', { class: 'snap-session-objs' }, tag('sessionObj', h('li', {}, h('span', { class: 'snap-session-obj-name' }, 'Produce /r/:'), ' 80% — mild fatigue'))),
        ),
      ),
      h(
        'div',
        { class: 'snap-session-notes is-group' },
        tag('groupLabel', h('span', { class: 'snap-session-notes-label' }, 'Group notes')),
        tag('groupNotes', h('p', {}, 'Turn-taking improved')),
      ),
      h(
        'div',
        { class: 'snap-session-notes' },
        tag('notesHeading', h('span', { class: 'snap-session-notes-label' }, 'Session notes')),
        tag('sessionNotes', h('p', {}, 'Reported a headache')),
      ),
    ),
    // Contacts.
    h(
      'ul',
      { class: 'snap-contact-list' },
      h(
        'li',
        { class: 'snap-contact-item' },
        tag('contactMeta', h('div', { class: 'snap-contact-meta' }, h('strong', {}, 'Dec 2, 2026'), h('span', { class: 'snap-contact-type' }, 'Phone'))),
        tag('contactNote', h('p', { class: 'snap-contact-note' }, 'Family shared a new medical update')),
      ),
      h('li', { class: 'snap-contact-item' }, tag('contactEmpty', h('p', { class: 'muted snap-contact-note' }, 'No notes recorded.'))),
    ),
    // Inputs, pickers and a toast elsewhere on screen.
    tag('typed', h('input', { type: 'text', value: 'draft text' })),
    tag('emptyNamed', h('textarea', { placeholder: 'Notes for Zora' })),
    tag('emptyPlain', h('textarea', { placeholder: 'Notes' })),
    tag('picker', h('select', { selected: 'Quill, Zora' })),
    tag('periodPicker', h('select', { selected: 'Q2' })),
    tag('toast', h('div', { class: 'toast' }, 'Deleted Zora Quill and their records')),
  );
}

const blurred = (el) => el.getAttribute('data-pii-blur') === '1';

test('Sessions Week masks roster labels and move UI names that the name matcher cannot recognize', () => {
  const names = [
    'swg-event-person-name',
    'swg-untimed-chip-who',
    'swg-detail-title',
    'swg-detail-student-name',
    'sw-extra-who',
    'ssm-context-student',
    'ssm-join-people',
    'ssm-drag-preview-name',
    'ssm-preview-detail',
    'som-participant-name',
    'som-blocked-item',
    'som-override-item',
  ].map((className) => h('span', { class: className }, 'Q.'));
  const drawerHeading = h('h2', {}, 'Move Q.');
  const drawer = h('dialog', { class: 'form-drawer ssm-drawer' }, drawerHeading);
  const time = h('span', { class: 'swg-event-time' }, '9:30');
  const status = h('span', { class: 'swg-status-badge' }, 'Draft');
  installDom(h('body', {}, names, drawer, time, status));
  const restore = blur.applyPiiBlur(fixtureData());
  assert.ok(names.every(blurred));
  assert.ok(blurred(drawerHeading));
  assert.equal(blurred(time), false);
  assert.equal(blurred(status), false);
  restore();
  assert.ok(names.every((name) => !blurred(name)));
  assert.equal(blurred(drawerHeading), false);
});

test('free-text clinical notes on the Student Snapshot are blurred though they name no one', () => {
  const body = snapshotPage();
  installDom(body);
  const restore = blur.applyPiiBlur(fixtureData());
  for (const key of [
    'studentNotes',
    'rowNote',
    'goalNote',
    'objText',
    'objNote',
    'fullGoal',
    'comment',
    'tableFull',
    'tableComment',
    'sessionGoalNote',
    'sessionObj',
    'groupNotes',
    'sessionNotes',
    'contactNote',
  ]) {
    assert.ok(blurred(by[key]), `${key} should be blurred`);
  }
  restore();
});

test('headings, labels and non-personal facts stay readable for the report', () => {
  installDom(snapshotPage());
  const restore = blur.applyPiiBlur(fixtureData());
  for (const key of [
    'notesLabel',
    'subhead',
    'rowDate',
    'nick',
    'summary',
    'sessionDate',
    'sessionAtt',
    'goalLine',
    'groupLabel',
    'notesHeading',
    'contactMeta',
    'contactEmpty',
    'emptyPlain',
    'periodPicker',
  ]) {
    assert.ok(!blurred(by[key]), `${key} should stay readable`);
  }
  restore();
});

test('known names, inputs and pickers are still blurred, and nested matches are marked once', () => {
  const body = snapshotPage();
  installDom(body);
  const restore = blur.applyPiiBlur(fixtureData());
  for (const key of ['title', 'typed', 'emptyNamed', 'picker', 'toast']) assert.ok(blurred(by[key]), `${key} should be blurred`);
  assert.ok(!by.tableCommentInner.hasAttribute('data-pii-blur'), 'already covered by its blurred cell');
  restore();
  assert.equal(body.querySelectorAll('[data-pii-blur]').length, 0);
});

test('capture runs while blurred and the page is restored even when it fails', async () => {
  const body = snapshotPage();
  installDom(body);
  let seen = 0;
  const out = await blur.captureWithPiiBlur(fixtureData(), async () => {
    seen = body.querySelectorAll('[data-pii-blur]').length;
    return 'png';
  });
  assert.equal(out, 'png');
  assert.ok(seen > 10);
  assert.equal(body.querySelectorAll('[data-pii-blur]').length, 0);

  await assert.rejects(
    blur.captureWithPiiBlur(fixtureData(), async () => {
      throw new Error('capture failed');
    }),
    /capture failed/,
  );
  assert.equal(body.querySelectorAll('[data-pii-blur]').length, 0);
});

test('every Snapshot selector names a class the Student Snapshot still renders', () => {
  const source = readFileSync(new URL('../src/pages/Snapshot.tsx', import.meta.url), 'utf8');
  const classes = new Set(blur.PII_SELECTOR_LIST.flatMap((s) => [...s.matchAll(/\.(snap-[\w-]+)/g)].map((m) => m[1])));
  assert.ok(classes.size > 5);
  for (const cls of classes) {
    assert.match(source, new RegExp(`["'\`\\s]${cls}["'\`\\s]`), `${cls} is not rendered by Snapshot.tsx`);
  }
});
