import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server;
let saveCalendarIcs;

before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
  });
  ({ saveCalendarIcs } = await server.ssrLoadModule('/src/components/CalendarExportDialog.tsx'));
});

after(() => server.close());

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
