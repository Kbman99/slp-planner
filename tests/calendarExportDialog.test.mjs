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

test('saveCalendarIcs falls back to browser download when desktop bridge is absent', async () => {
  const downloaded = [];
  const outcome = await saveCalendarIcs({
    name: 'slp-planner-calendar-2026-12-10.ics',
    text: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n',
    download(name, text) {
      downloaded.push({ name, text });
    },
  });
  assert.equal(outcome, 'saved');
  assert.deepEqual(downloaded, [
    { name: 'slp-planner-calendar-2026-12-10.ics', text: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' },
  ]);
});
