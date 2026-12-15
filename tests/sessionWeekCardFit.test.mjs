// Short Week grid cards end on a whole line: the roster gets only the name rows that fit under the time row.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, grid;
before(async () => {
  loader = await createTestLoader({ react: true });
  grid = await loader.load('/src/components/SessionWeekGrid.tsx');
});
after(() => loader?.close());

const names = ['Iris Vale', 'Jude Marsh', 'Kira Stone', 'Liam Frost', 'Mina Brook', 'Noel Hart'];
const event = (id, startMin, durationMin, count, extra = {}) => ({
  id,
  date: '2026-12-07',
  startMin,
  durationMin,
  kind: 'planned',
  statusLabel: 'Planned',
  statusTone: 'neutral',
  participants: names.slice(0, count).map((name, i) => ({ id: `${id}-${i}`, name, shortName: name.split(' ')[0], status: { label: 'Planned', tone: 'neutral' } })),
  ...extra,
});
const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map((iso) => ({ iso }));
const cardHtml = (html, id) => html.match(new RegExp(`<button[^>]*data-event-id="${id}"[\\s\\S]*?</button>`))?.[0] ?? '';

test('cardNameRows: whole name rows under the time row, none when not even one fits', () => {
  const { cardNameRows } = grid;
  assert.equal(cardNameRows(30, { compact: true }), 0, 'too short: single-line card');
  assert.equal(cardNameRows(38, { compact: true }), 1);
  assert.equal(cardNameRows(48, { compact: false }), 1, 'a 30-minute card has one row under the time');
  assert.equal(cardNameRows(72, { compact: false }), 2);
  assert.equal(cardNameRows(96, { compact: false }), 4);
  assert.equal(cardNameRows(96, { compact: false, extraLines: 1 }), 3, 'room kept for "+N more" or the note');
  assert.equal(cardNameRows(48, { compact: false, handles: true }), 1);
  assert.equal(cardNameRows(38, { compact: true, handles: true }), 0, 'a handle chip needs more height than a name');
});

test('a short group card keeps its names on one row; taller cards clamp the roster to whole rows', () => {
  const html = renderToStaticMarkup(
    React.createElement(grid.SessionWeekGrid, {
      days,
      schoolStartMin: 8 * 60,
      schoolEndMin: 13 * 60,
      events: [event('short', 8 * 60, 30, 3, { note: 'Bring cards' }), event('tall', 10 * 60, 60, 6)],
    }),
  );
  const short = cardHtml(html, 'short');
  assert.match(short, /is-one-line/);
  assert.doesNotMatch(short, /swg-event-note/, 'no room for the note under one name row');
  const tall = cardHtml(html, 'tall');
  assert.match(tall, /swg-event-roster[^"]*is-clamped/);
  assert.match(tall, /--swg-name-rows:4/);
  assert.match(tall, /data-cramped="true"/, 'names past the last row stay reachable in the hover bubble');
});
