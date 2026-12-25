import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader;
let saveCalendarIcs;

before(async () => {
  loader = await createTestLoader();
  ({ saveCalendarIcs } = await loader.load('/src/components/CalendarExportDialog.tsx'));
});

after(() => loader.close());

test('saveCalendarIcs returns saved when desktop saveFile succeeds', async () => {
  const calls = [];
  const outcome = await saveCalendarIcs({
    name: 'slp-planner-calendar-2026-12-10.ics',
    text: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n',
    desktop: {
      async saveFile(name, text) {
        calls.push({ name, text });
        return true;
      },
    },
  });
  assert.equal(outcome, 'saved');
  assert.deepEqual(calls, [
    { name: 'slp-planner-calendar-2026-12-10.ics', text: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' },
  ]);
});

test('saveCalendarIcs returns canceled when desktop saveFile returns false', async () => {
  const outcome = await saveCalendarIcs({
    name: 'slp-planner-calendar-2026-12-10.ics',
    text: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n',
    desktop: {
      async saveFile() {
        return false;
      },
    },
  });
  assert.equal(outcome, 'canceled');
});

test('saveCalendarIcs surfaces desktop saveFile errors for recovery UI', async () => {
  await assert.rejects(
    saveCalendarIcs({
      name: 'slp-planner-calendar-2026-12-10.ics',
      text: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n',
      desktop: {
        async saveFile() {
          throw new Error('EBUSY: file is open in another program');
        },
      },
    }),
    /EBUSY/,
  );
});

test('saveCalendarIcs falls back to browser downloadTextFile with text/calendar MIME', async () => {
  const prevDoc = globalThis.document;
  const prevCreate = URL.createObjectURL;
  const prevRevoke = URL.revokeObjectURL;
  const blobs = [];
  const revoked = [];
  let anchor = null;

  URL.createObjectURL = (blob) => {
    blobs.push(blob);
    return 'blob:mock-calendar-url';
  };
  URL.revokeObjectURL = (url) => {
    revoked.push(url);
  };
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'a');
      anchor = {
        href: '',
        download: '',
        clicked: false,
        click() {
          this.clicked = true;
        },
      };
      return anchor;
    },
  };

  let outcome;
  try {
    outcome = await saveCalendarIcs({
      name: 'slp-planner-calendar-2026-12-10.ics',
      text: 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n',
    });
  } finally {
    globalThis.document = prevDoc;
    URL.createObjectURL = prevCreate;
    URL.revokeObjectURL = prevRevoke;
  }

  assert.equal(outcome, 'saved');
  assert.equal(blobs.length, 1);
  assert.equal(blobs[0].type, 'text/calendar');
  assert.equal(await blobs[0].text(), 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n');
  assert.equal(anchor.href, 'blob:mock-calendar-url');
  assert.equal(anchor.download, 'slp-planner-calendar-2026-12-10.ics');
  assert.equal(anchor.clicked, true);
  assert.deepEqual(revoked, ['blob:mock-calendar-url']);
});
