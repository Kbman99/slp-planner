// Upgrading: a file saved by the previous release (before the AISD ARD rules, REED results, role-based internal due
// dates, peer-review ask dates and sound positions) must load, and every due date the app works out from it must be a
// real date or blank: never undefined, NaN or "Invalid Date" on a list, the dashboard, the calendar or a form.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTestLoader } from './viteLoader.mjs';

let loader, defaults, backup, evals, dashboard, calendar, ceAgenda, ieAgenda, iepAgenda, tracker, pip, ceForm, ieForm, dialog, nav;

before(async () => {
  loader = await createTestLoader();
  [defaults, backup, evals, dashboard, calendar, ceAgenda, ieAgenda, iepAgenda, tracker, pip, ceForm, ieForm, dialog, nav] = await Promise.all(
    [
      'lib/defaults.ts',
      'lib/backupFile.ts',
      'lib/evals.ts',
      'lib/dashboard.ts',
      'lib/calendarEvents.ts',
      'lib/caseloadEvalAgenda.ts',
      'lib/initialEvalAgenda.ts',
      'lib/iepAgenda.ts',
      'lib/tracker.ts',
      'lib/pip.ts',
      'components/CaseloadEvalForm.tsx',
      'components/InitialEvalForm.tsx',
      'components/Dialog.tsx',
      'lib/nav.tsx',
    ].map((f) => loader.load(`/src/${f}`)),
  );
});

after(() => loader.close());

const TODAY = '2026-12-14';
const NOW = new Date(2026, 11, 14);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const BAD = /undefined|NaN|Invalid Date|null/;

/** Strip keys the previous release never wrote, as its saved file would look. */
function asOldRecord(rec, keys) {
  const out = { ...rec };
  for (const k of keys) delete out[k];
  return out;
}

/** A file as the previous release saved it: synthetic students, evals, meetings and logs at every stage. */
function previousReleaseFile() {
  const d = defaults.emptyData();
  d.settings.tracker = {
    ...d.settings.tracker,
    firstMonday: '2026-08-17',
    lastDay: '2027-05-27',
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: ['2026-11-23', '2026-12-21', '2026-12-28'],
    noSchoolDays: ['2027-01-18'],
  };
  // The old defaults: 30-day initial ARD, a consent + 40 initial eval target, no revision ARD setting.
  d.settings.initialIepDays = 30;
  d.settings.initialEvalDays = 40;
  delete d.settings.reevalArdDays;

  const student = (id, over = {}) => ({
    ...defaults.newStudent(),
    id,
    firstName: id.toUpperCase(),
    lastName: 'Test',
    sessionsPerPeriod: 2,
    perPeriod: 'Weekly',
    dateAdded: '2026-08-17',
    annualDue: '2027-03-01',
    triennialDue: '2027-02-10',
    ...over,
  });
  d.students = [
    student('s1', { speechOnly: true }),
    student('s2'),
    student('s3', { triennialDue: '', annualDue: '' }),
    asOldRecord(student('s4'), ['speechOnly']),
  ];

  const ce = (id, over = {}) => {
    const ev = { ...defaults.newCaseloadEval(), id, studentId: 's1', reasons: ['Triennial'], ...over };
    ev.checklist = { ...ev.checklist, ...(over.checklist ?? {}) };
    return asOldRecord(ev, ['reedOutcome']);
  };
  d.caseloadEvals = [
    ce('ce-new'), // nothing entered yet
    ce('ce-consent', { consentDate: '2026-11-02', checklist: { consent: true } }),
    ce('ce-typed-peer', { studentId: 's2', consentDate: '2026-10-01', peerReviewBy: '2026-11-20', checklist: { consent: true } }),
    ce('ce-locked', { studentId: 's2', consentDate: '2026-09-15', reportDate: '2026-11-10', checklist: { consent: true, report: true } }),
    ce('ce-reed', { studentId: 's4', reedDate: '2026-12-01' }),
    ce('ce-bad', { studentId: 's3', consentDate: '2026-02-30', reportDate: 'soon', peerReviewBy: '' }),
    ce('ce-gone', { studentId: 'missing-student', consentDate: '2026-11-02' }),
  ];

  const ie = (id, over = {}) => {
    const ev = { ...defaults.newInitialEval(), id, firstName: id, lastName: 'Ref', ...over };
    ev.checklist = { ...ev.checklist, ...(over.checklist ?? {}) };
    return asOldRecord(ev, ['speechOnly']);
  };
  d.initialEvals = [
    ie('ie-referral', { referralDate: '2026-11-01' }),
    ie('ie-consent', { consentDate: '2026-10-05', checklist: { consent: true } }),
    ie('ie-typed', { consentDate: '2026-09-21', evalDue: '2026-10-31', peerReviewBy: '2026-10-25' }),
    ie('ie-written', { consentDate: '2026-09-08', reportDate: '2026-11-05', checklist: { consent: true, report: true } }),
    ie('ie-spring', { consentDate: '2027-04-06' }),
    ie('ie-bad', { consentDate: '2026-13-01', evalDue: '2026-02-30' }),
  ];

  const meeting = (id, over = {}) => ({ ...defaults.newIepMeeting(), id, ...over });
  d.iepMeetings = [
    meeting('m-annual', { person: 's1', meetingType: 'Annual', date: '2027-02-20' }),
    meeting('m-revision', { person: 's2', meetingType: 'Revision', date: '2026-12-08' }),
    meeting('m-initial', { person: 'ie-written', meetingType: 'Initial', date: '' }),
    meeting('m-undated', { person: 's4', meetingType: '', date: '' }),
    meeting('m-orphan', { person: 'nobody', meetingType: 'Annual', date: '2027-01-05' }),
  ];

  const log = (id, studentId, date, attendance) => {
    const l = { ...defaults.newSessionLog(), id, studentId, date, attendance, groupId: '', groupNotes: '' };
    l.goals = [{ goalId: '', score: '80%', level: 'Word', rating: '', support: '' }];
    return asOldRecord(l, ['billingNote']);
  };
  d.sessionLogs = [log('l1', 's1', '2026-12-07', 'Present'), log('l2', 's2', '2026-12-08', 'Student Absent')];
  return d;
}

const loadOld = () => backup.readBackup(JSON.stringify(previousReleaseFile()));
const okDate = (label, v) => assert.ok(v === '' || ISO.test(v), `${label}: ${JSON.stringify(v)}`);

test('the previous release\'s file restores, gains the new settings and keeps what was saved', () => {
  const d = loadOld();
  assert.equal(d.settings.reevalArdDays, 30, 'new revision ARD setting filled in');
  assert.equal(d.settings.initialIepDays, 20, 'old 30-day default moved to AISD 20');
  assert.equal(d.caseloadEvals.length, 7);
  assert.equal(d.initialEvals.length, 6);
  assert.equal(d.caseloadEvals.find((e) => e.id === 'ce-typed-peer').peerReviewBy, '2026-11-20', 'typed dates kept');
  assert.equal(d.initialEvals.find((e) => e.id === 'ie-typed').evalDue, '2026-10-31');
  // Missing new fields read as their "not set" meaning, not as errors.
  for (const ev of d.caseloadEvals) assert.equal(ev.reedOutcome ?? '', '');
  for (const ev of d.initialEvals) assert.equal(evals.initialEvalRole(ev), 'supportEvaluator');
});

test('every re-eval date from an old file is a real date or blank', () => {
  const d = loadOld();
  for (const ev of d.caseloadEvals) {
    const at = `re-eval ${ev.id}`;
    okDate(`${at} report due`, evals.caseloadEvalIepDue(ev, d, TODAY));
    okDate(`${at} federal`, evals.reevalFederalDue(ev, d, TODAY));
    okDate(`${at} internal`, evals.caseloadEvalInternalDue(ev, d, TODAY));
    okDate(`${at} peer`, evals.caseloadEvalPeerBy(ev, d, TODAY));
    okDate(`${at} lock`, evals.reevalLockDate(ev, TODAY));
    const ard = evals.reevalArd(d, ev.studentId, TODAY);
    if (ard) okDate(`${at} ARD`, ard.due);
  }
  // Behavior on the old records follows the new rules.
  const byId = (id) => d.caseloadEvals.find((e) => e.id === id);
  assert.equal(evals.caseloadEvalRole(byId('ce-consent'), d), 'reportManager', 'speech-only student');
  assert.equal(evals.caseloadEvalRole(byId('ce-reed'), d), 'supportEvaluator', 'student saved without speechOnly');
  assert.equal(evals.caseloadEvalPeerBy(byId('ce-typed-peer'), d, TODAY), '2026-11-20', 'a typed peer date still wins');
  assert.deepEqual(evals.reevalArdOwed(d, 's2', TODAY), { kind: 'reeval', evalId: 'ce-locked', lock: '2026-11-10', due: '2026-12-10' });
});

test('every initial eval and meeting date from an old file is a real date or blank', () => {
  const d = loadOld();
  for (const ev of d.initialEvals) {
    const at = `initial ${ev.id}`;
    okDate(`${at} due`, evals.initialEvalDue(ev, d.settings, TODAY));
    okDate(`${at} internal`, evals.initialEvalTarget(ev, d.settings));
    okDate(`${at} peer`, evals.initialEvalPeerBy(ev, d.settings));
    okDate(`${at} ARD`, evals.initialArdDue(ev, d.settings, TODAY));
  }
  for (const m of d.iepMeetings) {
    okDate(`meeting ${m.id} due`, evals.iepMeetingDue(d, m, TODAY));
    okDate(`meeting ${m.id} legal`, evals.iepMeetingStatutoryDue(d, m, TODAY));
  }
  // The initial ARD counts 20 days from the written report now (migrated setting), the legal 30 still stands.
  const written = d.initialEvals.find((e) => e.id === 'ie-written');
  assert.equal(evals.initialArdTarget(written, d.settings, TODAY), '2026-11-25');
  assert.equal(evals.initialArdLegal(written, d.settings, TODAY).date, '2026-12-05');
  assert.equal(evals.initialArdDue(written, d.settings, '2026-11-20'), '2026-11-25');
  // Once the 20-day target has passed, the legal date shows, so the real deadline is never hidden.
  assert.equal(evals.initialArdDue(written, d.settings, TODAY), '2026-12-05');
});

test('dashboard, calendar, agendas and Pip read an old file without broken dates or text', () => {
  const d = loadOld();
  const dash = dashboard.computeDashboard(d, NOW);
  for (const a of dash.attention) {
    assert.ok(ISO.test(a.date), `attention date ${JSON.stringify(a)}`);
    assert.doesNotMatch(a.text, BAD, a.text);
  }
  assert.ok(Number.isFinite(dash.makeupsLeft));
  const line = pip.pipGreeting(dash, 5, NOW).line;
  assert.doesNotMatch(line, BAD, line);

  const events = calendar.collectCalendarEvents(d, NOW);
  assert.ok(events.length > 0);
  for (const e of events) {
    assert.ok(ISO.test(e.date), `event date ${JSON.stringify(e)}`);
    assert.doesNotMatch(e.summary, BAD, e.summary);
  }
  assert.ok(events.some((e) => /^Ask for peer review/.test(e.summary)), 'peer review asks appear for old evals');

  const okMark = (label, m) => {
    if (!m) return;
    okDate(`${label}.shown`, m.shown);
    okDate(`${label}.legal`, m.legal);
    okDate(`${label}.target`, m.target);
    for (const text of [m.legalRule, m.targetRule]) {
      if (text) assert.doesNotMatch(text, BAD, `${label}: ${text}`);
    }
  };

  const ce = ceAgenda.buildCaseloadEvalAgenda(d, TODAY);
  for (const item of [...ce.overdue, ...ce.soon, ...ce.consent, ...ce.active, ...ce.done]) {
    okDate(`ce ${item.ev.id} due`, item.due);
    assert.doesNotMatch(item.name, BAD, item.name);
  }
  for (const n of ce.needs) {
    okDate(`ce need ${n.student.id} due`, n.due);
    okDate(`ce need ${n.student.id} reedBy`, n.reedBy);
  }

  const ie = ieAgenda.buildInitialEvalAgenda(d.initialEvals, d.settings, TODAY);
  for (const item of [...ie.urgent, ...ie.consent, ...ie.active, ...ie.decision, ...ie.decided]) {
    okDate(`ie ${item.ev.id} due`, item.due);
    okMark(`ie ${item.ev.id} mark`, item.mark);
    assert.doesNotMatch(item.basis, BAD, item.basis);
  }

  const iep = iepAgenda.buildIepAgenda(d, TODAY);
  for (const n of iep.scheduling) {
    okDate(`iep scheduling ${n.person} due`, n.due);
    okMark(`iep scheduling ${n.person} mark`, n.mark);
    if (n.note) assert.doesNotMatch(n.note, BAD, n.note);
  }
  for (const f of iep.attention) okDate(`iep attention ${f.meeting.id} due`, f.due);
  for (const c of iep.copies) okDate(`iep copy ${c.meeting.id} due`, c.due);
  for (const s of d.students) {
    const marks = iepAgenda.reevalDueMarks(d, s.id);
    if (marks) {
      okMark(`reevalDueMarks ${s.id} report`, marks.report);
      okMark(`reevalDueMarks ${s.id} triennial`, marks.triennial);
    }
  }

  const t = tracker.computeTracker(d, NOW);
  for (const r of t.rows) assert.ok(Number.isInteger(r.makeupsLeft) && r.makeupsLeft >= 0, JSON.stringify(r));
});

test('both eval forms open on old records without broken text', () => {
  const d = loadOld();
  const h = React.createElement;
  const noop = () => {};
  const render = (el) =>
    renderToStaticMarkup(h(dialog.DialogProvider, null, h(nav.NavCtx.Provider, { value: { page: 'caseloadEvals', params: {}, go: noop } }, el)));
  for (const ev of d.caseloadEvals) {
    const html = render(h(ceForm.CaseloadEvalForm, { data: d, initial: ev, editing: true, onSave: noop, onCancel: noop }));
    assert.doesNotMatch(html.replace(/<[^>]+>/g, ' '), BAD, `re-eval form ${ev.id}`);
    assert.match(html, /REED result/);
  }
  for (const ev of d.initialEvals) {
    const html = render(h(ieForm.InitialEvalForm, {
      data: d, initial: ev, editing: true, onSave: noop, onCancel: noop, onDelete: noop, onAddToCaseload: noop, onLogContact: noop, onOpenStudent: noop,
    }));
    assert.doesNotMatch(html.replace(/<[^>]+>/g, ' '), BAD, `initial eval form ${ev.id}`);
    assert.match(html, /Speech only/);
  }
});
