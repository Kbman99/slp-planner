// Calendar "Find a time": source selection from the projected week, shared openings built from schedule
// suggestions and re-checked with whole-occurrence move rules, empty/blocked reasons, and the panel markup.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;

let loader, defaults, schedule, dates, findTime, projection, ui;

before(async () => {
  loader = await createTestLoader({ react: true });
  ({ defaults, schedule, dates, calendarFindTime: findTime, sessionWeekProjection: projection } = await loader.loadLibs([
    'defaults',
    'schedule',
    'dates',
    'calendarFindTime',
    'sessionWeekProjection',
  ]));
  ui = await loader.load('/src/components/CalendarFindTime.tsx');
});

after(() => loader.close());

const at = (iso, minutes) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
};

const paint = (row, from, to, value) => {
  for (let i = schedule.slotOf(from); i < schedule.slotOf(to); i++) row.slots[i] = value;
};

/** Synthetic week starting `monday`: Mon/Wed group at 9:00, confirmed ARD Tue 9:00, tentative ARD Thu 9:00, Friday closed. */
function makeFixture(monday) {
  const day = (n) => dates.addDaysISO(monday, n);
  const d = defaults.emptyData();
  d.settings.schoolDay = { start: 8 * 60, end: 15 * 60 };
  d.settings.tracker = {
    firstMonday: dates.addDaysISO(monday, -56),
    lastDay: dates.addDaysISO(monday, 150),
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: [day(4)],
  };
  d.students = [
    { ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', grade: '3rd' },
    { ...defaults.newStudent(), id: 's2', firstName: 'Theo', lastName: 'Nguyen', grade: '3rd' },
    { ...defaults.newStudent(), id: 's3', firstName: 'Aria', lastName: 'Patel', grade: '4th' },
  ];
  const g3 = d.availability.find((r) => r.kind === 'grade' && r.grade === '3rd');
  paint(g3, 11 * 60 + 30, 12 * 60, 'lunch');
  d.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'p-group',
      studentIds: ['s1', 's2'],
      start: 9 * 60,
      minutes: 30,
      date: monday,
      everyWeeks: 1,
      weekdays: ['mon', 'wed'],
      setting: 'Pull-Out',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-aria',
      studentIds: ['s3'],
      start: 13 * 60,
      minutes: 30,
      date: day(1),
      everyWeeks: 0,
      weekdays: [],
      until: '',
      setting: '',
    },
  ];
  d.iepMeetings = [
    { ...defaults.newIepMeeting(), id: 'm-confirmed', date: day(1), person: 's3', status: 'Confirmed', meetingType: 'Annual', startMinute: 9 * 60, durationMinutes: 30 },
    { ...defaults.newIepMeeting(), id: 'm-tentative', date: day(3), person: 's3', status: 'Tentative', meetingType: 'Annual', startMinute: 9 * 60, durationMinutes: 30 },
  ];
  return d;
}

const MONDAY = '2026-12-07';
const week = (data, monday = MONDAY, todayIso = monday) =>
  projection.projectSessionWeek({ data, monday, todayIso }).events;
const sourceFor = (data, planId, date, monday = MONDAY) =>
  findTime.listFindTimeSources(data, week(data, monday), monday, monday).find((s) => s.source.sourcePlanId === planId && s.source.sourceDate === date);
const starts = (day) => day.openings.map((o) => schedule.fmtClock(o.start));

test('lists one source per scheduled therapy occurrence in the week with roster, length and setting', () => {
  const data = makeFixture(MONDAY);
  const sources = findTime.listFindTimeSources(data, week(data), MONDAY, MONDAY);
  assert.deepEqual(
    sources.map((s) => `${s.source.sourcePlanId}@${s.date}`),
    ['p-group@2026-12-07', 'p-aria@2026-12-08', 'p-group@2026-12-09'],
  );
  const mon = sources[0];
  assert.deepEqual(mon.participantIds, ['s1', 's2']);
  assert.deepEqual(mon.names, ['Maya L.', 'Theo N.']);
  assert.equal(mon.minutes, 30);
  assert.equal(mon.start, 9 * 60);
  assert.equal(mon.isRepeating, true);
  assert.equal(mon.movable, true);
  assert.equal(findTime.findTimeSourceFacts(mon), 'Group of 2 · 30 min · Pull-Out');
  assert.equal(findTime.findTimeSourceLabel(mon), 'Mon 12/7 · 9:00–9:30 · Maya L., Theo N.');
});

test('a logged occurrence stays listed but cannot be moved, with a plain reason', () => {
  const data = makeFixture(MONDAY);
  data.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'log-1',
      studentId: 's1',
      date: '2026-12-09',
      attendance: 'Present',
      plannedOccurrence: { planId: 'p-group', date: '2026-12-09', start: 9 * 60 },
    },
  ];
  const src = sourceFor(data, 'p-group', '2026-12-09');
  assert.ok(src);
  assert.equal(src.movable, false);
  assert.match(src.reason, /Already logged/);
  const res = findTime.findTimeOpenings(data, src, MONDAY, { now: at(MONDAY, 7 * 60) });
  assert.equal(res.kind, 'blocked');
  assert.equal(res.total, 0);
  assert.match(res.message, /Already logged/);
});

test('openings respect booked sessions, confirmed and tentative meetings, closures and the series itself', () => {
  const data = makeFixture(MONDAY);
  const before = JSON.stringify(data);
  const src = sourceFor(data, 'p-group', MONDAY);
  const res = findTime.findTimeOpenings(data, src, MONDAY, { now: at(MONDAY, 7 * 60) });
  assert.equal(JSON.stringify(data), before, 'never mutates AppData');
  assert.equal(res.kind, 'openings');
  const [mon, tue, wed, thu, fri] = res.days;

  // Source day: nearest to 9:00, never the current slot.
  assert.equal(mon.isSourceDay, true);
  assert.deepEqual(starts(mon), ['8:30', '8:45', '9:15']);
  // Confirmed ARD Tue 9:00–9:30 rules out every overlapping start.
  assert.deepEqual(starts(tue), ['8:15', '8:30', '9:30']);
  // Wednesday's own occurrence of the series is still booked for both students.
  assert.deepEqual(starts(wed), ['8:15', '8:30', '9:30']);
  // Tentative ARD leaves starts available with a warning and asks for confirmation.
  assert.deepEqual(starts(thu), ['8:45', '9:00', '9:15']);
  assert.ok(thu.openings.every((o) => o.status === 'needs-confirmation' && o.warnings.some((w) => /Tentative/.test(w))));
  assert.ok(mon.openings.every((o) => o.status === 'ready' && o.warnings.length === 0));
  // Friday is a no-school day.
  assert.equal(fri.openings.length, 0);
  assert.equal(fri.note, 'No school');

  assert.equal(res.total, 12);
  assert.equal(res.message, '12 shared openings this week');
  assert.match(res.detail, /tentative meeting/);

  // Destinations keep the actual length and leave setting/notes to the move (preserved by omission).
  assert.deepEqual(mon.openings[0].destination, { date: MONDAY, start: 8 * 60 + 30, minutes: 30 });
  assert.match(findTime.findTimeOpeningLabel(thu.openings[1]), /^Move to Thu 12\/10 at 9:00–9:30\. Overlaps Tentative ARD/);
});

test('mid-week: earlier days are past and today only offers later starts', () => {
  const data = makeFixture(MONDAY);
  const src = sourceFor(data, 'p-group', '2026-12-09');
  const res = findTime.findTimeOpenings(data, src, MONDAY, { now: at('2026-12-09', 9 * 60 + 10) });
  const [mon, tue, wed] = res.days;
  assert.equal(mon.note, 'Past');
  assert.equal(tue.note, 'Past');
  assert.ok(wed.openings.length > 0);
  assert.ok(wed.openings.every((o) => o.start >= 9 * 60 + 15));
});

test('blocked reasons: missing availability is never guessed, and a finished week says so', () => {
  const data = makeFixture(MONDAY);
  const aria = sourceFor(data, 'p-aria', '2026-12-08');
  const missing = findTime.findTimeOpenings(data, aria, MONDAY, { now: at(MONDAY, 7 * 60) });
  assert.equal(missing.kind, 'blocked');
  assert.deepEqual(missing.missingAvailability.map((m) => m.studentId), ['s3']);
  assert.match(missing.message, /Availability isn’t painted for Aria/);

  const group = sourceFor(data, 'p-group', MONDAY);
  const over = findTime.findTimeOpenings(data, group, MONDAY, { now: at('2026-12-14', 8 * 60) });
  assert.equal(over.kind, 'blocked');
  assert.equal(over.message, 'This week is over.');
});

test('no common time explains what was checked and suggests moving one student', () => {
  const data = makeFixture(MONDAY);
  const g3 = data.availability.find((r) => r.kind === 'grade' && r.grade === '3rd');
  paint(g3, 8 * 60, 15 * 60, 'class');
  const src = sourceFor(data, 'p-group', MONDAY);
  const res = findTime.findTimeOpenings(data, src, MONDAY, { now: at(MONDAY, 7 * 60) });
  assert.equal(res.kind, 'none');
  assert.equal(res.message, 'No shared opening this week.');
  assert.match(res.detail, /move one student/);
  assert.equal(res.days[0].note, 'No shared opening');
});

// The panel reads the real clock, so render a week safely in the future.
const futureMonday = () => dates.addDaysISO(dates.toISO(dates.mondayOf(new Date())), 14);

test('panel renders the picker, inline segmented times per day and accessible names', () => {
  const monday = futureMonday();
  const data = makeFixture(monday);
  const events = week(data, monday, dates.toISO(new Date()));
  const groupEvent = events.find((e) => e.planId === 'p-group' && e.planDate === monday);
  const html = renderToStaticMarkup(
    h(ui.CalendarFindTime, { data, events, monday, initialEventId: groupEvent.id, onPreview() {}, onChoose() {}, onClose() {} }),
  );
  assert.match(html, /<section class="cft" aria-labelledby="[^"]+" aria-describedby="[^"]+">/);
  assert.match(html, /<h2 class="cft-title"[^>]*>.*Find a time<\/h2>/);
  assert.match(html, /<label class="cft-sr" for="[^"]+">Session to move<\/label>/);
  assert.match(html, /role="status"/);
  assert.match(html, /12 shared openings this week/);
  assert.equal((html.match(/role="group"/g) ?? []).length, 4);
  assert.match(html, /aria-label="Move to [^"]+ at 8:30–9:00"/);
  assert.match(html, /is-tentative/);
  assert.match(html, /Group of 2 · 30 min · Pull-Out · this date only/);
  assert.match(html, /aria-label="Close Find a time"/);
});

test('panel explains an empty week and resolves sibling event ids to the same occurrence', () => {
  const monday = futureMonday();
  const data = makeFixture(monday);
  const empty = renderToStaticMarkup(
    h(ui.CalendarFindTime, { data, events: [], monday, onPreview() {}, onChoose() {}, onClose() {} }),
  );
  assert.match(empty, /No scheduled sessions to move this week\./);
  assert.doesNotMatch(empty, /<select/);

  const events = week(data, monday, dates.toISO(new Date()));
  const sources = findTime.listFindTimeSources(data, events, monday);
  const sibling = { ...events.find((e) => e.planId === 'p-aria'), id: 'another-view-of-aria' };
  const resolved = ui.resolveFindTimeSource(sources, [...events, sibling], sibling.id);
  assert.equal(resolved?.source.sourcePlanId, 'p-aria');
  assert.equal(ui.resolveFindTimeSource(sources, events, 'nope'), undefined);
});
