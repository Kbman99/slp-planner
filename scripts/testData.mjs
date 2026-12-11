// A made-up caseload: mostly students on track, plus one or two of every deadline, status and awkward case.
// Dates are worked out from today, so "due in 9 days" stays true whenever it is built.
// One weekly timetable makes both the planned sessions and the logs of the ones already held, so the two always agree.
// `npm run app:test` opens it in its own data folder; `npm run test-data` writes it as a backup file to restore.
// Add `-- --edge` to either for a timetable with clashes put in on purpose.

/**
 * Every person, school and phone number here is invented.
 * `edge` adds double-booked and lunch-time plans from this week on; without it nothing overlaps.
 */
export function buildTestData({ defaults, dates, schoolDays, schedule, tracker }, { edge = false } = {}) {
  const { addDaysISO, mondayOf, parseISO, toISO, todayISO, weekdayMon0 } = dates;
  const now = todayISO();
  const inDays = (n) => addDaysISO(now, n);
  /** The same, moved off a weekend (earlier for past dates, later for coming ones). */
  const weekday = (n) => {
    let d = inDays(n);
    while (weekdayMon0(parseISO(d)) > 4) d = addDaysISO(d, n < 0 ? -1 : 1);
    return d;
  };
  const thisMonday = toISO(mondayOf(parseISO(now)));
  /** Born `y` years ago, with the birthday `offset` days from today. */
  const born = (y, offset = 0) => {
    const d = parseISO(inDays(offset));
    return toISO(new Date(d.getFullYear() - y, d.getMonth(), d.getDate()));
  };
  // Repeatable "random" so two builds on the same day match.
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  const data = defaults.emptyData();
  const { settings } = data;

  // ----- School year: breaks, single days off and an indirect week every fifth week -----
  const t = settings.tracker;
  const y = Number(t.firstMonday.slice(0, 4));
  const mondayISO = (year, month, day) => toISO(mondayOf(new Date(year, month - 1, day)));
  const nthMonday = (year, month, nth) => {
    const d = new Date(year, month - 1, 1);
    while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
    d.setDate(d.getDate() + 7 * (nth - 1));
    return toISO(d);
  };
  t.sessionDays = 5;
  t.noSchoolWeeks = [mondayISO(y, 11, 26), mondayISO(y, 12, 24), mondayISO(y, 12, 31), mondayISO(y + 1, 3, 17)];
  t.noSchoolDays = [nthMonday(y, 9, 1), nthMonday(y, 10, 2), nthMonday(y + 1, 1, 3), nthMonday(y + 1, 2, 3)];
  t.indirectWeeks = tracker
    .trackerWeeks(data)
    .filter((w, i) => i % 5 === 4 && w.type !== 'No School')
    .map((w) => w.monday);
  settings.userName = 'Sam Rowe';
  settings.reportHeader = 'Juniper Creek Elementary · Sample ISD';
  settings.tutorialSeen = true;
  settings.gettingStarted = { calendarReviewed: true, hidden: true };
  const school = (from, n) => schoolDays.addSchoolDays(t, from, n);

  // ----- Staff: complete, partly filled in, and name only -----
  data.staff = [
    { id: 'staff-ortiz', name: 'Marisol Ortiz', position: 'Special education teacher', room: '14', ext: '114', email: 'marisol.ortiz@example.com', phone: '(555) 010-0114', building: 'Main' },
    { id: 'staff-finch', name: 'Harper Finch', position: 'Diagnostician', room: 'Office B', ext: '120', email: 'harper.finch@example.com', phone: '', building: 'Annex' },
    { id: 'staff-vance', name: 'Dr. Leona Vance-Whitfield', position: 'Principal', room: '1', ext: '101', email: 'leona.vance-whitfield@example.com' },
    { id: 'staff-ng', name: 'Robin Ng', position: 'Occupational therapist', room: '', ext: '', email: 'robin.ng@example.com' },
    { id: 'staff-sub', name: 'Substitute, room 9', position: '', room: '', ext: '', email: '' },
  ];
  data.staffContacts = [
    { staffId: 'staff-ortiz', date: weekday(-2), contactType: 'In-Person', notes: 'Agreed on push-in time during centers.' },
    { staffId: 'staff-finch', date: weekday(-9), contactType: 'Email', notes: 'Asked for the latest cognitive scores before the triennial.' },
    { staffId: 'staff-vance', date: weekday(-30), contactType: 'Google chat', notes: '' },
    { staffId: 'staff-ng', date: weekday(-45), contactType: 'Phone', notes: 'Co-treating on Thursdays.\nBring the sensory bin.\nCheck back after the break.' },
  ].map((c, i) => ({ id: `staffcontact-${i + 1}`, ...c }));

  // ----- Students -----
  const adult = (name, phone = '', email = '') => ({ name, phone, email });
  const student = (id, firstName, lastName, over) =>
    data.students.push({
      ...defaults.newStudent(), id, firstName, lastName, idNumber: String(400100 + data.students.length * 37),
      grade: '2nd', teacher: 'Ms. Alder', dob: born(8, -100), meetingType: 'Annual', annualDue: inDays(150), triennialDue: inDays(520),
      serviceMinutes: 30, perPeriod: 'Weekly', sessionsPerPeriod: 1, primaryEligibility: 'SI', speechOnly: true,
      caseManager: 'Sam Rowe', services: 'Speech therapy', goalAreas: ['Artic/Phono'], howAdded: 'Returning',
      caregiver1: adult(`Parent of ${firstName}`, '(555) 010-0199', 'family@example.com'), ...over,
    });
  const managedBy = (staffId) => ({
    speechOnly: false, services: 'Speech and special education',
    caseManager: data.staff.find((s) => s.id === staffId).name, caseManagerStaffId: staffId,
  });

  // Everyday students: seen every week, nothing urgent.
  const everyday = [
    ['aiden', 'Aiden', 'Foster', 'K', 'Ms. Bloom', 5, 'Artic/Phono', 'final consonants'],
    ['bella', 'Bella', 'Nguyen', '1st', 'Mr. Ruiz', 6, 'Language', 'answering yes/no questions'],
    ['carter', 'Carter', 'Hughes', '1st', 'Mr. Ruiz', 7, 'Artic/Phono', '/f/ in words'],
    ['delilah', 'Delilah', 'Simmons', '2nd', 'Ms. Alder', 8, 'Language', 'using pronouns'],
    ['ezra', 'Ezra', 'Goldberg', '2nd', 'Ms. Alder', 7, 'Artic/Phono', '/l/ blends'],
    ['farah', 'Farah', 'Aziz', '3rd', 'Mrs. Okoye', 9, 'Pragmatics', 'starting a conversation'],
    ['gabriel', 'Gabriel', 'Santos', '3rd', 'Mrs. Okoye', 8, 'Language', 'sequencing a story'],
    ['harlow', 'Harlow', 'Jensen', '4th', 'Mr. Tran', 10, 'Artic/Phono', '/r/ in words'],
    ['ibrahim', 'Ibrahim', 'Yusuf', '5th', 'Mr. Tran', 10, 'Language', 'context clues'],
    ['june', 'June', 'Holloway', '5th', 'Mr. Tran', 11, 'Fluency', 'using a slow rate'],
  ];
  everyday.forEach(([id, first, last, grade, teacher, age, area], i) =>
    student(id, first, last, { grade, teacher, dob: born(age, -35 - i * 23), goalAreas: [area], annualDue: inDays(70 + i * 24), triennialDue: inDays(260 + i * 70) }),
  );

  // One of each special case.
  student('ana', 'Ana', 'Reyes', {
    annualDue: inDays(9), homeLanguage: 'Spanish', interpreter: true, caregiver1: adult('Rosa Reyes', '(555) 010-0101', 'rosa.reyes@example.com'),
    caregiver2: adult('Luis Reyes', '(555) 010-0102'), goalAreas: ['Artic/Phono', 'Language'], notes: 'Annual is close and no meeting is booked.',
  });
  student('marcus', 'Marcus', 'Bell', { ...managedBy('staff-ortiz'), grade: '4th', teacher: 'Mr. Tran', dob: born(10, -40), annualDue: inDays(-2), primaryEligibility: 'SLD', secondaryEligibility: 'SI', goalAreas: ['Language'], notes: 'Annual just went overdue. The case manager sends the notice, not the SLP.' });
  student('priya', 'Priya', 'Raman', { grade: '3rd', teacher: 'Mrs. Okoye', dob: born(9, -60), meetingType: 'Triennial', annualDue: inDays(75), triennialDue: inDays(75), homeLanguage: 'Tamil', goalAreas: ['Fluency'], notes: 'Triennial coming up with no re-eval started.' });
  student('jose', 'José', "O'Neil", { grade: '1st', teacher: 'Mr. Ruiz', dob: born(7, 90), meetingType: 'Triennial', annualDue: inDays(16), triennialDue: inDays(16), primaryEligibility: 'DD', homeLanguage: 'Spanish', goalAreas: ['Language', 'Pragmatics'] });
  student('zoe', 'Zoë', 'Lindqvist', { ...managedBy('staff-finch'), grade: '5th', teacher: 'Mr. Tran', dob: born(11, -12), meetingType: 'Triennial', annualDue: inDays(60), triennialDue: inDays(-4), primaryEligibility: 'OHI', goalAreas: ['Pragmatics'] });
  student('theo', 'Theo', 'Nakamura', { grade: 'K', teacher: 'Ms. Bloom', dob: born(5, -200), triennialDue: inDays(100), goalAreas: ['Artic/Phono', 'Voice'] });
  student('lila', 'Lila', 'Haddad', { grade: '3rd', teacher: 'Mrs. Okoye', dob: born(9, -30), meetingType: 'Triennial', annualDue: inDays(361), triennialDue: inDays(1080), homeLanguage: 'Arabic', interpreter: true, goalAreas: ['Language'] });
  student('devon', 'Devon', 'Carter', { howAdded: 'Transfer - Out of District', dateAdded: weekday(-24), transferVerified: school(now, -15), transferAbsences: 4, annualDue: inDays(45), grade: '4th', teacher: 'Mr. Tran', dob: born(10, -30), goalAreas: ['Language'], notes: 'Transfer IEP still open, with 4 absences extending it.' });
  student('wren', 'Wren', 'Kowalski', { howAdded: 'Transfer - In District', dateAdded: weekday(-55), transferVerified: weekday(-50), transferIepDone: weekday(-35), annualDue: inDays(330), grade: '1st', teacher: 'Mr. Ruiz', dob: born(7, -10), homeLanguage: 'Polish' });
  student('max', 'Maximiliano', 'Álvarez-Quintanilla de la Cruz', {
    perPeriod: '3:1 Model', sessionsPerPeriod: 2, grade: '5th', teacher: 'Mrs. Montgomery-Fitzsimmons', dob: born(11, -90), annualDue: inDays(28), homeLanguage: 'Spanish',
    goalAreas: ['Artic/Phono', 'Language', 'Pragmatics', 'Fluency'], caregiver1: adult('Guadalupe Álvarez-Quintanilla', '(555) 010-0145 ext. 22', 'guadalupe.alvarez.quintanilla.family@example.com'),
    notes: 'Long names and long notes, to check wrapping.\n\nPrefers to start with the game board. Works best before lunch. Bring the visual schedule, and give a two-minute warning before switching activities. Glasses stay on during articulation work so the mirror is useful.',
  });
  student('grace', 'Grace', 'Okafor', { ...managedBy('staff-ortiz'), perPeriod: 'Monthly', sessionsPerPeriod: 2, serviceMinutes: 60, grade: 'Preschool', teacher: 'Ms. Bloom', dob: born(4, -20), primaryEligibility: 'AU', secondaryEligibility: 'ID', goalAreas: ['AAC'], homeLanguage: 'Igbo' });
  student('isaiah', 'Isaiah', 'Brooks', { perPeriod: 'Yearly', sessionsPerPeriod: 10, serviceMinutes: 300, grade: '5th', teacher: 'Mr. Tran', dob: born(10, -170), goalAreas: ['Hearing'], primaryEligibility: 'HI' });
  student('nora', 'Nora', 'Fitzgerald', { perPeriod: 'Consult only', sessionsPerPeriod: null, serviceMinutes: 15, grade: '4th', teacher: 'Mr. Tran', dob: born(10, -120), goalAreas: ['Voice'] });
  student('owen', 'Owen', 'Park', { perPeriod: '', sessionsPerPeriod: null, serviceMinutes: null, dob: born(8, -60), notes: 'Session schedule not set up.' });
  student('sofia', 'Sofia', 'Marchetti', { enrolled: false, grade: 'Preschool', teacher: '', dob: born(3, -25), howAdded: 'My Initial Eval', dateAdded: weekday(-25), notes: 'Qualified, waiting to enroll. No date yet.' });
  student('caleb', 'Caleb', 'Dunn', { enrolledDate: weekday(12), grade: 'K', teacher: 'Ms. Bloom', dob: born(5, -20), howAdded: 'Other Evaluator', dateAdded: weekday(-8), notes: 'Enrollment date is in the future.' });
  student('amara', 'Amara', 'Diallo', { enrolledDate: weekday(-30), howAdded: 'My Initial Eval', dateAdded: weekday(-32), grade: '1st', teacher: 'Mr. Ruiz', dob: born(6, -80), annualDue: inDays(330), triennialDue: inDays(1060), homeLanguage: 'French', caregiver1: adult('Fatou Diallo', '(555) 010-0117', 'fatou.diallo@example.com') });
  student('emma2', 'Emma', 'Garcia', { dob: born(8, -30), sessionsPerPeriod: 2, notes: 'Same name as a 5th grader.' });
  student('emma5', 'Emma', 'Garcia', { grade: '5th', teacher: 'Mr. Tran', dob: born(11, -45), goalAreas: ['Fluency'], notes: 'Same name as a 2nd grader.' });
  student('jonah', 'Jonah', 'Weiss', { grade: '3rd', teacher: 'Mrs. Okoye', dob: born(9, -150), sessionsPerPeriod: 2, goalAreas: ['Language'], notes: 'The one student who is well behind.' });
  student('hana', 'Hana', 'Suzuki', { dob: born(8), goalAreas: ['Language'], homeLanguage: 'Japanese', notes: 'Birthday is today. Absent often.' });
  student('eli', 'Eli', 'Thompson', { grade: '4th', teacher: 'Mr. Tran', dob: born(10, 3), annualDue: inDays(21), notes: 'Goals all mastered; being considered for dismissal.' });
  student('dante', 'Dante', 'Rossi', { ...managedBy('staff-ng'), grade: '7th', teacher: 'Coach Pell', dob: born(13, -70), goalAreas: ['Fluency'], annualDue: inDays(3) });
  // Only a first name, as when a student is added in a hurry.
  student('kai', 'Kai', '', { idNumber: '', dob: '', teacher: '', grade: '', meetingType: '', annualDue: '', triennialDue: '', serviceMinutes: null, perPeriod: '', sessionsPerPeriod: null, primaryEligibility: '', speechOnly: false, caseManager: '', services: '', goalAreas: [], howAdded: '', caregiver1: adult('') });
  student('ruby', 'Ruby', 'Castillo', { dismissed: true, dob: born(9, -15), grade: '3rd', teacher: 'Mrs. Okoye' });
  student('felix', 'Felix', 'Moreau', { dismissed: true, dob: born(7, -120), grade: '1st', teacher: 'Mr. Ruiz' });
  student('ivy', 'Ivy', 'Chen', { dismissed: true, dob: born(10, -18), grade: '4th', teacher: 'Mr. Tran', notes: 'Dismissed, but not logged on the Dismissals page.' });
  data.dismissals = [
    { id: 'dismissal-1', studentId: 'ruby', date: weekday(-40), reason: 'Dismissed from Speech', notes: 'Met all goals.' },
    { id: 'dismissal-2', studentId: 'felix', date: weekday(-70), reason: 'Moved / Withdrew', notes: 'Moved out of district. Records sent.' },
  ];
  const find = (id) => data.students.find((s) => s.id === id);

  // ----- Evals -----
  const ticked = (blank, keys) => Object.fromEntries(Object.keys(blank).map((k) => [k, keys === 'all' || keys.includes(k)]));
  const initial = (id, firstName, lastName, { done = [], ...over }) => {
    const blank = defaults.newInitialEval();
    data.initialEvals.push({
      ...blank, id, firstName, lastName, reason: 'CST Request', grade: '1st', teacher: 'Mr. Ruiz', dob: born(6, -50), referrer: 'Teacher',
      areasOfConcern: ['Artic/Phono'], caregiver1: adult(`Parent of ${firstName}`, '(555) 010-0188'), ...over, checklist: ticked(blank.checklist, done),
    });
  };
  const STARTED = ['consent', 'caseHistory', 'sendCaregiverInput', 'sendTeacherInput'];
  const TESTED = [...STARTED, 'caregiverInput', 'teacherInput', 'observation', 'testing'];
  initial('ie-consent', 'Milo', 'Ferrari', { referralDate: weekday(-6), reason: 'Caregiver Request', referrer: 'Parent', notes: 'Waiting on consent.' });
  initial('ie-active', 'Saanvi', 'Patel', { referralDate: weekday(-18), consentDate: weekday(-10), assessmentDate: weekday(6), peerReviewBy: weekday(13), done: STARTED, areasOfConcern: ['Language', 'Pragmatics'], notes: 'In progress, on time.' });
  initial('ie-target', 'Beckett', 'Lowe', { referralDate: weekday(-52), consentDate: weekday(-43), assessmentDate: weekday(-12), done: TESTED, notes: 'Past the district target but inside the legal limit.' });
  initial('ie-overdue', 'Juno', 'Abernathy', { referralDate: weekday(-95), consentDate: weekday(-88), assessmentDate: weekday(-30), peerReviewBy: weekday(-15), done: TESTED, notes: 'Past the legal limit.' });
  initial('ie-absent', 'Rafael', 'Mendes', { referralDate: weekday(-60), consentDate: weekday(-50), absences: 6, done: STARTED, notes: '6 absences extend the deadline.' });
  initial('ie-notenrolled', 'Poppy', 'Hale', { grade: 'Preschool', teacher: '', dob: born(3, -40), referralDate: weekday(-30), consentDate: weekday(-20), absences: 6, notEnrolled: true, done: STARTED, notes: 'Not enrolled, so absences change nothing.' });
  initial('ie-override', 'Nico', 'Baptiste', { referralDate: weekday(-25), consentDate: weekday(-15), evalDue: weekday(4), done: ['consent'], notes: 'Due date typed in by hand.' });
  initial('ie-report', 'Tessa', 'Lindgren', { referralDate: weekday(-60), consentDate: weekday(-48), assessmentDate: weekday(-20), reportDate: weekday(-5), done: [...TESTED, 'report'], notes: 'Report finished; the parent still needs a copy before the ARD.' });
  initial('ie-decide', 'Gus', 'Whitaker', { referralDate: weekday(-70), consentDate: weekday(-60), assessmentDate: weekday(-25), reportDate: weekday(-10), reportSentDate: weekday(-9), ready: true, done: 'all', notes: 'Everything is done except the decision.' });
  initial('ie-add', 'Imani', 'Wells', { referralDate: weekday(-80), consentDate: weekday(-65), reportDate: weekday(-14), reportSentDate: weekday(-13), done: 'all', qualifies: 'Yes - my caseload', notes: 'Qualified but not on the caseload yet.' });
  initial('ie-added', 'Amara', 'Diallo', { referralDate: weekday(-100), consentDate: weekday(-85), reportDate: weekday(-45), reportSentDate: weekday(-43), done: 'all', qualifies: 'Yes - my caseload', addedStudentId: 'amara' });
  initial('ie-other', 'Silas', 'Grant', { referralDate: weekday(-95), consentDate: weekday(-80), reportDate: weekday(-35), reportSentDate: weekday(-34), done: 'all', qualifies: 'Yes - not mine', areasOfConcern: ['Hearing'] });
  initial('ie-no', 'Clara', 'Novak', { referralDate: weekday(-90), consentDate: weekday(-78), reportDate: weekday(-38), reportSentDate: weekday(-36), done: 'all', qualifies: 'No' });
  initial('ie-blank', 'Rory', '', { reason: '', grade: '', teacher: '', dob: '', referrer: '', areasOfConcern: [], caregiver1: adult('') });

  const reeval = (id, studentId, { done = [], ...over }) => {
    const blank = defaults.newCaseloadEval();
    data.caseloadEvals.push({ ...blank, id, studentId, reasons: ['Triennial'], areasOfConcern: [...find(studentId).goalAreas], ...over, checklist: ticked(blank.checklist, done) });
  };
  reeval('re-soon', 'jose', { reedDate: weekday(-60), consentDate: weekday(-44), peerReviewBy: weekday(5), assessmentDate: weekday(-9), done: TESTED });
  reeval('re-overdue', 'zoe', { reedDate: weekday(-90), consentDate: weekday(-72), peerReviewBy: weekday(-14), assessmentDate: weekday(-25), done: ['consent', 'sendTeacherInput', 'testing'], notes: 'Waiting on the diagnostician.' });
  reeval('re-consent', 'theo', { reasons: ['Triennial', 'Caregiver Request'] });
  reeval('re-active', 'eli', { reasons: ['Dismissal'], consentDate: weekday(-7), assessmentDate: weekday(8), done: ['consent', 'sendCaregiverInput'] });
  reeval('re-done', 'lila', { reedDate: weekday(-80), consentDate: weekday(-60), assessmentDate: weekday(-30), reportDate: weekday(-18), ready: true, done: 'all' });
  reeval('re-early', 'grace', { reasons: ['Caregiver Request'], consentDate: weekday(-3), done: ['consent'] });

  // ----- IEP meetings -----
  const meeting = (person, meetingType, date, { prep = [], ...over } = {}) => {
    const blank = defaults.newIepMeeting();
    data.iepMeetings.push({ ...blank, id: `meeting-${data.iepMeetings.length + 1}`, person, meetingType, date, status: 'Confirmed', ...over, checklist: ticked(blank.checklist, prep) });
  };
  const SENT = ['sentNotice', 'sendCaregiverInput', 'sendTeacherInput'];
  meeting('dante', 'Annual', now, { prep: 'all', ready: true, notes: 'Meeting is today.' });
  meeting('jose', 'Triennial', weekday(1), { prep: [...SENT, 'caregiverInput'], notes: 'Meeting at 2:30.' });
  meeting('ie-report', 'Initial', school(now, 6), { prep: ['sentNotice'] });
  meeting('eli', 'Annual', school(now, 7), { status: 'Tentative', prep: ['sendCaregiverInput'], notes: 'Notice still has to go out.' });
  meeting('max', 'Annual', weekday(40), { status: 'Tentative', notes: 'Booked after the due date.' });
  meeting('marcus', 'Annual', weekday(-3), { prep: SENT, notes: 'Date has passed but it was never marked done.' });
  meeting('theo', 'Revision', '', { status: '', notes: 'No date picked yet.' });
  meeting('lila', 'Triennial', weekday(-4), { done: true, ready: true, prep: 'all', finalizedDate: weekday(-2), notes: 'The parent still needs the finished IEP.' });
  meeting('amara', 'Initial', weekday(-35), { done: true, ready: true, prep: 'all', finalizedDate: weekday(-34), iepSentDate: weekday(-33), iepSentHow: 'Parent portal' });
  meeting('wren', 'Revision', weekday(-35), { done: true, ready: true, prep: 'all', finalizedDate: weekday(-34), iepSentDate: weekday(-31), iepSentHow: 'Sent home with student' });
  meeting('june', 'Revision', weekday(-60), { done: true, prep: SENT });
  meeting('ie-no', 'Initial', weekday(-20), { done: true, prep: 'all' });
  meeting('ruby', 'REED', weekday(-40), { done: true, prep: 'all' });

  // ----- Goals. `plan` says how the scores move; it is only used here, to write the sessions. -----
  const plans = [];
  const goal = (studentId, n, nickname, plan, over = {}) => {
    const rec = {
      ...defaults.newGoal(), id: `goal-${studentId}-${n}`, studentId, goal: `Goal ${n}`, nickname, sessionWording: nickname, createdAt: t.firstMonday,
      start: addDaysISO(t.firstMonday, -60), end: find(studentId).annualDue,
      fullGoal: `By the next annual review, ${find(studentId).firstName} will work on ${nickname} with 80% accuracy across 3 consecutive sessions.`, ...over,
    };
    data.goals.push(rec);
    plans.push({ rec, plan });
  };
  const part = (id, text, over = {}) => ({ id, text, notes: '', status: 'Active', createdAt: t.firstMonday, ...over });
  everyday.forEach(([id, , , , , , , nickname], i) => goal(id, 1, nickname, i % 3 === 1 ? 'steady' : 'climbing'));
  goal('ezra', 2, 'following two-step directions', 'steady');
  goal('harlow', 2, 'retelling a story', 'climbing');
  goal('ana', 1, '/s/ in words', 'climbing', {
    objectives: [part('obj-ana-1', '/s/ at the start of words', { status: 'Mastered' }), part('obj-ana-2', '/s/ at the end of words', { timeframe: 'By the end of Q3' }), part('obj-ana-3', '/s/ blends', { notes: 'Start with "st" and "sp".' })],
  });
  goal('ana', 2, 'WH questions', 'steady');
  goal('marcus', 1, 'main idea of a story', 'dipping', { notes: 'The goal ended with the overdue annual.' });
  goal('marcus', 2, 'multi-step directions', 'climbing', { end: inDays(200) });
  goal('priya', 1, 'easy onset in conversation', 'atTarget');
  goal('jose', 1, 'two-word phrases', 'climbing');
  goal('jose', 2, 'taking turns', 'early', { start: inDays(-20) });
  goal('zoe', 1, 'staying on topic', 'steady');
  goal('zoe', 2, 'reading facial expressions', 'stale');
  goal('theo', 1, '/k/ and /g/', 'steady', { objectives: [part('obj-theo-1', '/k/ in syllables'), part('obj-theo-2', '/g/ in syllables', { status: 'Discontinued' })] });
  goal('lila', 1, 'past tense verbs', 'climbing');
  goal('devon', 1, 'describing objects', 'early');
  goal('wren', 1, '/l/ in phrases', 'climbing');
  ['/r/ in sentences', 'figurative language', 'asking for help', 'slow speech rate', 'retelling events'].forEach((g, i) => goal('max', i + 1, g, ['climbing', 'steady', 'dipping', 'atTarget', 'unscored'][i]));
  goal('grace', 1, 'requesting on the AAC device', 'steady', { fullGoal: 'Grace will make 5 requests per session on the AAC device.', notes: 'No percentage in this goal.' });
  goal('isaiah', 1, 'self-advocacy with hearing aids', 'steady');
  goal('amara', 1, 'plural endings', 'climbing', { start: weekday(-30) });
  goal('emma2', 1, '/th/ in words', 'climbing');
  goal('emma5', 1, 'smooth speech while reading', 'steady');
  goal('jonah', 1, 'comparing and contrasting', 'dipping');
  goal('jonah', 2, '', 'unscored', { sessionWording: '', fullGoal: 'Jonah will define grade-level vocabulary words using category and function with 75% accuracy.' });
  goal('hana', 1, 'answering "why" questions', 'steady');
  goal('eli', 1, '/sh/ in conversation', 'atTarget', { status: 'Mastered', masteredOn: weekday(-25) });
  goal('eli', 2, '/ch/ in conversation', 'atTarget', { status: 'Mastered', masteredOn: weekday(-12) });
  goal('eli', 3, '/j/ in conversation', 'stale', { status: 'Discontinued' });
  goal('dante', 1, 'pausing and phrasing', 'climbing');
  goal('caleb', 1, 'final consonants', 'unscored', { start: weekday(12) });

  // ----- Availability: grade schedules, a day that differs, student exceptions and a leftover name -----
  const paint = (row, from, to, value, day) => {
    const slots = day ? (row.days[day] ??= schedule.blankSlots()) : row.slots;
    for (let i = schedule.slotOf(from); i < schedule.slotOf(to); i++) slots[i] = value;
  };
  data.availability.forEach((row, i) => {
    const lunch = 10 * 60 + 45 + i * 15;
    paint(row, 8 * 60, 8 * 60 + 45, 'essential');
    paint(row, lunch, lunch + 30, 'lunch');
    paint(row, lunch + 30, lunch + 60, 'recess');
    if (i < 2) paint(row, 13 * 60, 14 * 60, 'nap');
  });
  paint(data.availability.find((r) => r.grade === '3rd'), 14 * 60, 14 * 60 + 45, 'intervention', 'fri');
  const exception = (studentId, studentName) => {
    const row = { id: `avail-${studentId || 'leftover'}`, kind: 'student', grade: '', studentId, slots: schedule.blankSlots(), days: {}, ...(studentName ? { studentName } : {}) };
    data.availability.push(row);
    return row;
  };
  paint(exception('ana'), 13 * 60, 13 * 60 + 45, 'intervention');
  paint(exception('emma2'), 8 * 60, 8 * 60 + 30, schedule.FREE_SLOT);
  paint(exception('max'), 9 * 60, 9 * 60 + 30, 'intervention', 'thu');
  paint(exception('', 'Old Student'), 9 * 60, 10 * 60, 'lunch');

  // ----- Session logs -----
  const weeks = tracker.trackerWeeks(data).filter((w) => w.monday <= thisMonday && w.type !== 'No School');
  const total = Math.max(1, weeks.length);
  /** Which school week a date is in, counting from the first. */
  const weekAt = (date) => weeks.findLastIndex((w) => w.monday <= date);
  const percent = (plan, i) => {
    const at = i / total;
    const base = { climbing: 45 + 33 * at, dipping: 82 - 34 * at, atTarget: 80 + 12 * at, early: 55, stale: 60 }[plan] ?? 66;
    return Math.min(100, Math.max(5, Math.round(base + rnd() * 8 - 4)));
  };
  // Scores get typed many ways; all of them have to read the same.
  let typed = 0;
  const scoreText = (p) => [`${p}%`, `${Math.round(p / 10)}/10`, String(p), (p / 100).toFixed(2)][typed++ % 4];
  const LEVELS = ['Syllable', 'Word', 'Phrase', 'Sentence', 'Structured Conversation', 'Conversation'];
  const scored = ({ rec, plan }, i) => {
    const p = percent(plan, i);
    const parts = (rec.objectives ?? []).filter((o) => o.status === 'Active');
    return {
      goalId: rec.id, score: scoreText(p), level: LEVELS[Math.min(5, Math.floor((i / total) * 4) + 1)],
      rating: p >= 80 ? 'Nearly Mastered' : p >= 55 ? 'Progressing' : 'Emerging',
      support: p >= 80 ? 'Independent' : p >= 65 ? 'Minimal' : p >= 50 ? 'Moderate' : 'Maximal',
      ...(i % 6 === 2 ? { notes: 'Needed a model for the first few.' } : {}),
      ...(parts.length && i % 2 ? { objectives: parts.map((o) => ({ objectiveId: o.id, score: scoreText(Math.max(5, p - 5)), notes: '' })) } : {}),
    };
  };
  const goalsFor = (studentId, date, i) =>
    plans
      .filter(({ rec, plan }) => {
        if (rec.studentId !== studentId || plan === 'unscored' || date < rec.start || date > rec.end) return false;
        if (plan === 'stale' && date > inDays(-35)) return false;
        if (plan === 'early' && date < inDays(-14)) return false;
        return !(rec.masteredOn && date > rec.masteredOn);
      })
      .map((p) => scored(p, i));
  const log = (studentId, date, attendance, over = {}) =>
    data.sessionLogs.push({ ...defaults.newSessionLog(), id: `log-${data.sessionLogs.length + 1}`, date, studentId, attendance, billed: date < inDays(-21), ...over });

  // ----- Timetable: 8:00 to 2:45, Fridays light, with lunch kept clear and gaps left for makeups -----
  const at = (h, m = 0) => h * 60 + m;
  const LUNCH = { start: at(11, 30), end: at(12, 15) };
  const DAY = ['mon', 'tue', 'wed', 'thu', 'fri'];
  const firstDayFor = (studentId) => {
    const s = find(studentId);
    return [t.firstMonday, s.enrolledDate || s.dateAdded || ''].sort().at(-1);
  };
  /**
   * Attendance other than Present, by plan and then by how many school weeks ago (0 = this week): one word for the
   * whole session, or a word per student. 'skip' leaves the session unlogged.
   */
  const misses = {};
  /** A weekly plan from the day its first student started, plus how its past sessions went. */
  const plan = (id, studentIds, day, start, { from = firstDayFor(studentIds[0]), missed = {}, ...over } = {}) => {
    let date = from;
    while (weekdayMon0(parseISO(date)) !== day) date = addDaysISO(date, 1);
    data.plannedSessions.push({
      ...defaults.newPlannedSession(), id, studentIds, start, date, weekdays: [DAY[day]], setting: studentIds.length > 1 ? 'Group' : 'Individual', ...over,
    });
    misses[id] = missed;
  };
  const [MON, TUE, WED, THU, FRI] = [0, 1, 2, 3, 4];

  plan('plan-aiden', ['aiden'], MON, at(8, 45));
  plan('plan-theo', ['theo'], MON, at(9, 15), { minutes: 15, missed: { 6: 'Early Release' } });
  plan('plan-ezra', ['ezra'], MON, at(9, 45));
  plan('plan-ibrahim', ['ibrahim'], MON, at(10, 15), { missed: { 5: 'SLP Unavailable' } });
  // The last two on a Monday: the SLP went home sick that afternoon.
  plan('plan-jose', ['jose'], MON, at(13), { missed: { 1: 'SLP Absent' } });
  plan('plan-jonah', ['jonah'], MON, at(13, 30), { missed: { 1: 'SLP Absent', 2: 'skip', 4: 'SLP Unavailable', 5: 'skip', 7: 'skip' } });

  plan('plan-group', ['ana', 'emma2'], TUE, at(9), {
    notes: 'Meet at the library table.', missed: Object.fromEntries(weeks.flatMap((_, i) => (i % 7 === 3 ? [[weeks.length - 1 - i, { emma2: 'Student Absent' }]] : []))),
  });
  plan('plan-bella', ['bella'], TUE, at(9, 30), { missed: { 3: 'Student Absent' } });
  plan('plan-marcus', ['marcus'], TUE, at(10), { missed: { 2: 'Student Testing', 5: 'Student Absent' } });
  plan('plan-amara', ['amara'], TUE, at(10, 30));
  plan('plan-twice', ['max'], TUE, at(13, 15), { weekdays: ['tue', 'wed'], missed: { 2: 'School Event' } });
  plan('plan-hana', ['hana'], TUE, at(13, 45), { missed: { 1: 'Student Absent', 2: 'Student Absent', 4: 'Student Unavailable', 6: 'Early Release', 8: 'Student Absent' } });

  // Emma's class is busy this early; her own schedule marks it free.
  plan('plan-emma2', ['emma2'], WED, at(8), { minutes: 20 });
  plan('plan-carter', ['carter'], WED, at(8, 45));
  plan('plan-third-grade', ['farah', 'gabriel', 'jonah', 'lila'], WED, at(9, 15), { notes: 'Story retell group.', missed: { 2: { gabriel: 'Student Absent' }, 3: { lila: 'Student Unavailable' } } });
  plan('plan-biweekly', ['grace'], WED, at(9, 45), { everyWeeks: 2, minutes: 60, setting: 'Push-In' });
  plan('plan-june', ['june'], WED, at(14));

  plan('plan-delilah', ['delilah'], THU, at(8, 45), { setting: 'Push-In', missed: { 6: 'School Event' } });
  plan('plan-harlow', ['harlow'], THU, at(9, 15), { setting: 'Push-In' });
  plan('plan-priya', ['priya'], THU, at(9, 45), { minutes: 20, setting: 'Push-In', missed: { 3: 'School Event' } });
  plan('plan-zoe', ['zoe'], THU, at(10, 15), { missed: { 3: 'SLP Unavailable', 5: 'skip' } });
  plan('plan-devon', ['devon'], THU, at(10, 45));
  plan('plan-isaiah', ['isaiah'], THU, at(13, 15), { everyWeeks: 3 });
  plan('plan-starts-later', ['wren', 'caleb'], THU, at(14), { notes: 'Caleb joins once enrolled.' });

  plan('plan-eli', ['eli'], FRI, at(9));
  plan('plan-dante', ['dante'], FRI, at(10, 30), { minutes: 45, setting: 'Push-In' });
  // One Emma moved from Fridays to Tuesdays last week (or in the last full week, once school is out).
  const lastWeek = [thisMonday, toISO(mondayOf(parseISO(t.lastDay)))].sort()[0];
  const moved = [t.firstMonday, addDaysISO(lastWeek, -7)].sort().at(-1);
  if (moved > t.firstMonday) plan('plan-ended', ['emma5'], FRI, at(9, 45), { until: addDaysISO(moved, -3), missed: { 2: 'Student Absent' } });
  plan('plan-emma5', ['emma5'], TUE, at(14, 15), { from: moved });

  // The 3:1 Model has no direct sessions in an indirect week, so those dates are left off the plan.
  const threeToOne = data.plannedSessions.find((p) => p.id === 'plan-twice');
  threeToOne.participantExceptions = Object.fromEntries(
    t.indirectWeeks.flatMap((monday) => [TUE, WED].map((d) => [addDaysISO(monday, d), { remove: ['max'] }])),
  );

  // ----- Unfinished sessions: the latest group and the latest one-on-one that came due -----
  const latest = (planId) => {
    for (let d = now; d >= t.firstMonday; d = addDaysISO(d, -1)) {
      const p = schedule.plansOn(data, d, now).find((x) => x.id === planId);
      if (p) return { plan: p, date: d };
    }
    return null;
  };
  const occurrenceRef = (p, date) => ({ planId: p.id, date, start: p.start });
  const settingFor = (p) => (p.setting === 'Push-In' ? p.setting : p.studentIds.length > 1 ? 'Group' : 'Individual');
  const entry = (studentId, date) => ({
    logId: null, billed: false, studentId, attendance: 'Present', notes: '',
    goals: data.goals.filter((g) => g.studentId === studentId && g.status === 'Active' && g.start <= date && g.end >= date).map((g) => defaults.emptyGoalScore(g.id)),
  });
  const drafted = new Set();
  const draft = (id, planId, over = () => ({})) => {
    const due = latest(planId);
    if (!due) return; // nothing to have started before the first day of school
    const { plan: p, date } = due;
    const { removed = [], first = {}, ...body } = over(date);
    const entries = p.studentIds.map((s) => entry(s, date));
    if (entries[0].goals[0]) Object.assign(entries[0].goals[0], first);
    drafted.add(`${p.id} ${date}`);
    data.sessionDrafts.push({
      id, activeIdx: 0, skippedGoals: [], skippedObjectives: [], removed,
      draft: { groupId: '', date, startMinute: p.start, setting: settingFor(p), minutes: p.minutes, groupNotes: '', originalIds: [], entries, plannedOccurrence: occurrenceRef(p, date), ...body },
    });
  };
  draft('draft-group', 'plan-group', (date) => ({
    groupId: 'group-draft', groupNotes: 'Picture cards.', first: { score: '7/10', level: 'Word' }, removed: [{ entry: entry('hana', date), index: 2, name: 'Hana Suzuki' }],
  }));
  draft('draft-solo', 'plan-starts-later');

  // ----- Logs: one for every planned session before today, then makeups and one-offs in the gaps -----
  /** What else the SLP's day holds besides the plans: makeups and evaluations, already placed. */
  const extras = [];
  const overlaps = (a, b) => a.start < b.end && b.start < a.end;
  /** The first time on `date` that suits the SLP and everyone in `people` ({ id, grade }); null when there is none. */
  const openStart = (people, date, minutes, prefer = []) => {
    if (!schoolDays.isSchoolDay(t, date) || data.sessionLogs.some((l) => l.date === date && l.attendance === 'SLP Absent')) return null;
    const taken = [LUNCH, ...extras.filter((x) => x.date === date), ...schedule.plansOn(data, date, now).map((p) => ({ start: p.start, end: p.start + p.minutes }))];
    const busy = people.map((p) => schedule.studentDay(data, p, schedule.weekdayOf(date)).slots);
    const starts = [...prefer];
    for (let m = at(8, 45); m + minutes <= settings.schoolDay.end; m += schedule.SLOT_MIN) starts.push(m);
    return starts.find((start) => {
      const end = start + minutes;
      if (taken.some((x) => overlaps({ start, end }, x))) return false;
      return busy.every((slots) => !slots.slice(schedule.slotOf(start), schedule.slotOf(end - 1) + 1).some(Boolean));
    }) ?? null;
  };
  const place = (date, start, minutes) => extras.push({ date, start, end: start + minutes });

  const GROUP_NOTES = { 'plan-group': 'Board game with the group; each turn needed a target word.', 'plan-third-grade': 'Read a short story, then took turns retelling it.' };
  const toMakeUp = [];
  weeks.forEach((w, i) => {
    const back = weeks.length - 1 - i;
    DAY.forEach((_, day) => {
      const date = addDaysISO(w.monday, day);
      // Today and later this week stay open, so there is someone left to see.
      if (date >= now) return;
      // A holiday takes the sessions off that day, so they are made up later.
      if (t.noSchoolDays.includes(date)) {
        data.plannedSessions
          .filter((p) => schedule.occursOn(p, date, t.noSchoolWeeks, t.lastDay))
          .forEach((p) => toMakeUp.push({ studentIds: schedule.effectivePlanStudentIds(data, p, date, now), date, minutes: p.minutes }));
        return;
      }
      for (const p of schedule.plansOn(data, date, now)) {
        // A student seen twice a week misses only the first one.
        const missed = day === schedule.planDays(p).map((d) => DAY.indexOf(d))[0] ? misses[p.id][back] : undefined;
        if (missed === 'skip' || drafted.has(`${p.id} ${date}`)) continue;
        const grouped = p.studentIds.length > 1;
        p.studentIds.forEach((id) => {
          const attendance = (typeof missed === 'object' ? missed[id] : missed) ?? 'Present';
          const came = attendance === 'Present';
          log(id, date, attendance, {
            startMinute: p.start, plannedOccurrence: occurrenceRef(p, date), setting: settingFor(p), minutes: p.minutes,
            ...(grouped ? { groupId: `group-${p.id}-${date}`, groupNotes: GROUP_NOTES[p.id] ?? '' } : {}),
            goals: came ? goalsFor(id, date, i) : [],
            notes: attendance.startsWith('SLP') ? 'Needs a makeup.' : !came ? '' : id === 'ana' ? (i % 3 === 0 ? 'Worked hard today, ready for sentences next.' : '') : (i + day) % 4 === 1 ? 'Stayed focused the whole time.' : '',
          });
        });
        // Most sessions the SLP missed are still owed; Ibrahim's was made up.
        if (p.id === 'plan-ibrahim' && missed) toMakeUp.push({ studentIds: p.studentIds, date, minutes: p.minutes });
      }
    });
  });

  /** The school day nearest `wanted` with room for a long session; nothing before the first day of school or after yesterday. */
  const evaluation = (person, wanted, minutes, notes = '') => {
    for (let n = 0; n <= 14; n++) {
      for (const date of n ? [addDaysISO(wanted, -n), addDaysISO(wanted, n)] : [wanted]) {
        if (date < t.firstMonday || date >= now) continue;
        const start = openStart([person], date, minutes);
        if (start === null) continue;
        place(date, start, minutes);
        log(person.id, date, 'Present', { startMinute: start, setting: 'Evaluation', minutes, notes });
        return date;
      }
    }
    return wanted;
  };
  const target = data.initialEvals.find((e) => e.id === 'ie-target');
  target.assessmentDate = evaluation(target, target.assessmentDate, 75, 'Finished the articulation test.');
  const joseEval = data.caseloadEvals.find((e) => e.id === 're-soon');
  joseEval.assessmentDate = evaluation(find('jose'), joseEval.assessmentDate, 60);

  /** A makeup in the first gap from `from` on, at most two extra sessions a day; still owed when no gap has come up yet. */
  const makeup = (studentIds, from, minutes, over = {}) => {
    for (let n = 0, date = from; n < 21 && date < now; n++, date = addDaysISO(date, 1)) {
      if (extras.filter((x) => x.date === date).length >= 2) continue;
      if (schedule.plansOn(data, date, now).some((p) => p.studentIds.some((id) => studentIds.includes(id)))) continue;
      const start = openStart(studentIds.map(find), date, minutes);
      if (start === null) continue;
      place(date, start, minutes);
      studentIds.forEach((id) => log(id, date, 'Makeup', { startMinute: start, setting: 'Individual', minutes, goals: goalsFor(id, date, weekAt(date)), ...over }));
      return;
    }
  };
  toMakeUp.forEach((m) => m.studentIds.forEach((id) => makeup([id], addDaysISO(m.date, 1), m.minutes)));
  const goBack = (n) => school(now, -n);
  if (goBack(4) >= t.firstMonday) {
    makeup(['grace'], goBack(4), 30, { goals: [{ ...defaults.emptyGoalScore('goal-grace-1'), score: '4 requests, 1 prompt', support: 'Moderate' }], notes: 'Device battery died halfway through, so we used the paper board. Pressed "more" & laughed.' });
  }
  // Left untimed on purpose: a makeup written down afterwards, whose goal was never picked, and a row left blank.
  if (goBack(11) >= t.firstMonday) log('ana', goBack(11), 'Makeup', { setting: 'Individual', minutes: 25, goals: [{ ...defaults.emptyGoalScore(), score: '80%', level: 'Word' }] });
  if (goBack(1) >= t.firstMonday) log('', goBack(1), '');
  data.sessionLogs.sort((a, b) => a.date.localeCompare(b.date) || (a.startMinute ?? 0) - (b.startMinute ?? 0));

  // One time only, in the first gap from today on that suits both.
  for (let n = 0, date = now; n < 120; n++, date = addDaysISO(date, 1)) {
    const start = openStart(['jose', 'theo'].map(find), date, 20, [at(14, 15)]);
    if (start === null) continue;
    data.plannedSessions.push({ ...defaults.newPlannedSession(), id: 'plan-today', studentIds: ['jose', 'theo'], start, minutes: 20, date, everyWeeks: 0, setting: 'Group', notes: 'One time only.' });
    break;
  }

  // ----- Edge scenario: clashes on purpose, from this week on -----
  if (edge) {
    const from = [t.firstMonday, thisMonday].sort().at(-1);
    ['bella', 'delilah', 'harlow'].forEach((id) => plan(`edge-booked-${id}`, [id], MON, at(9, 30), { from, notes: 'Three students booked at once.' }));
    plan('edge-lunch', ['jonah'], MON, at(11, 45), { from, weekdays: ['mon', 'wed'], notes: 'Runs into lunch.' });
    plan('edge-overlap', ['jonah', 'lila'], WED, at(12), { from, notes: "Overlaps Jonah's other session." });
  }

  // ----- Progress reports: past quarters finished (one never sent), this one part way -----
  const quarters = ['q1', 'q2', 'q3', 'q4'];
  const current = Math.max(0, quarters.findIndex((q) => settings.progressDue[q] >= now));
  data.students
    .filter((s) => !s.dismissed && s.enrolled !== false && s.lastName)
    .forEach((s, i) => {
      const marks = {};
      quarters.slice(0, current).forEach((q) => {
        if (s.dateAdded <= settings.progressDue[q]) marks[q] = { written: true, sent: s.id !== 'jonah', notes: s.id === 'jonah' ? 'Written but never sent.' : '' };
      });
      if (i % 3 !== 2) marks[quarters[current]] = { written: i % 3 === 0, sent: i % 6 === 0, notes: i === 1 ? 'Waiting on one more session of data.' : '' };
      data.progressReports[s.id] = marks;
    });

  // ----- Caregiver contacts: one of every kind, a long one, one for an eval; a few students have none -----
  const contact = (person, date, contactType, notes = '') => data.caregiverContacts.push({ id: `contact-${data.caregiverContacts.length + 1}`, person, date, contactType, notes });
  const KINDS = settings.lists.contactType;
  [...everyday.map(([id]) => id), 'ana', 'marcus', 'jose', 'lila', 'amara', 'emma2', 'wren', 'zoe', 'dante', 'eli'].forEach((id, i) =>
    contact(id, weekday(-2 - i * 2), KINDS[i % KINDS.length], i % 5 === 3 ? '' : ['Shared how therapy is going.', 'Sent home practice words.', 'Confirmed the session time.', 'Answered a question about goals.'][i % 4]),
  );
  contact('ana', weekday(-60), 'Phone', 'Talked through the new goals. Rosa will practice /s/ words at dinner.');
  contact('max', weekday(-25), 'In-Person', 'Long talk after school.\n\n1. Wants more practice at home.\n2. Asked about summer services.\n3. Will send the outside evaluation.\n\nFollow up once the report arrives, and bring a copy of the last progress report to the annual.');
  contact('ie-active', weekday(-9), 'Email', 'Sent the case history form.');
  contact('ruby', weekday(-40), 'In-Person', 'Celebrated dismissal.');

  data.ageCalc = [
    { id: 'age-1', dob: born(6, -50), evalDate: weekday(6) },
    { id: 'age-2', dob: `${y - 4 - (y % 4)}-02-29`, evalDate: now },
    { id: 'age-3', dob: '', evalDate: now },
  ];
  return data;
}

/** Load the app's own code and build the data with it, so it always matches the current shape. */
export async function loadTestData(use = (data) => data, options = {}) {
  const { createServer } = await import('vite');
  const server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  try {
    const load = (f) => server.ssrLoadModule(`/src/lib/${f}.ts`);
    const [defaults, dates, schoolDays, schedule, tracker] = await Promise.all(['defaults', 'dates', 'schoolDays', 'schedule', 'tracker'].map(load));
    return await use(buildTestData({ defaults, dates, schoolDays, schedule, tracker }, options), load);
  } finally {
    await server.close();
  }
}
