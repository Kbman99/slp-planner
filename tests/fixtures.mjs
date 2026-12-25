// Shared synthetic school-year test fixtures.
export function schoolYear(over = {}) {
  return {
    firstMonday: '2026-08-17',
    lastDay: '2027-05-27',
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: [],
    ...over,
  };
}

export function plannerData(defaults, { tracker, progressDue } = {}) {
  const d = defaults.emptyData();
  d.settings.tracker = schoolYear(tracker);
  d.settings.progressDue = {
    q1: '2026-10-09',
    q2: '2026-12-18',
    q3: '2027-03-05',
    q4: '2027-05-27',
    ...progressDue,
  };
  return d;
}

const MOVE_STUDENTS = [
  { id: 's1', firstName: 'Maya', lastName: 'Sample', grade: '3', sessionsPerPeriod: 2 },
  { id: 's2', firstName: 'Owen', lastName: 'Tate', grade: '3', sessionsPerPeriod: 2 },
  { id: 's3', firstName: 'Nora', lastName: 'Vance', grade: '4', sessionsPerPeriod: 1 },
  { id: 's4', firstName: 'Leo', lastName: 'Park', grade: '4', sessionsPerPeriod: 1 },
];

export function moveStudents(defaults, overrides = {}, count = MOVE_STUDENTS.length) {
  return MOVE_STUDENTS.slice(0, count).map((s) => ({
    ...defaults.newStudent(),
    enrolled: true,
    dateAdded: '2026-08-17',
    perPeriod: 'Weekly',
    serviceMinutes: 30,
    ...s,
    ...overrides[s.id],
  }));
}

export function moveMathBase(defaults, schedule, { students = {}, count = 3 } = {}) {
  const d = defaults.emptyData();
  d.settings.schoolDay = { start: 8 * 60, end: 15 * 60 };
  d.settings.tracker = schoolYear({ lastDay: '2027-05-28', noSchoolDays: ['2026-12-09'] });
  d.availabilityCategories = [{ id: 'cat-math', name: 'Math', color: '#4c8fd6' }];
  const friSlots = schedule.blankSlots();
  friSlots[schedule.slotOf(13 * 60)] = 'cat-math';
  friSlots[schedule.slotOf(13 * 60 + 15)] = 'cat-math';
  d.availability = [
    { id: 'av-s1', kind: 'student', grade: '', studentId: 's1', slots: schedule.blankSlots(), days: { fri: friSlots } },
  ];
  d.students = moveStudents(defaults, students, count);
  return d;
}

export const day = (y, m, d) => new Date(y, m - 1, d);

export const reportOpts = () => ({
  who: [],
  from: '2026-08-01',
  to: '2027-06-30',
  initials: false,
  details: true,
  summary: true,
  chart: true,
  scores: true,
  groupNotes: false,
  contactType: '',
  rows: 6,
});

export function moveFixture({ defaults, schedule }, extraPlans = []) {
  const d = defaults.emptyData();
  d.settings.schoolDay = { start: 8 * 60, end: 15 * 60 };
  d.settings.tracker = schoolYear({ noSchoolWeeks: ['2026-12-21'], noSchoolDays: ['2026-12-11'] });
  const paint = (row, from, to, value) => {
    for (let i = schedule.slotOf(from); i < schedule.slotOf(to); i++) row.slots[i] = value;
  };
  d.students = [
    { ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', grade: '3rd', teacher: 'Ms. Rivera' },
    { ...defaults.newStudent(), id: 's2', firstName: 'Theo', lastName: 'Nguyen', grade: '3rd', teacher: 'Ms. Rivera' },
    { ...defaults.newStudent(), id: 's3', firstName: 'Aria', lastName: 'Patel', grade: '4th', teacher: 'Mr. Chen' },
    { ...defaults.newStudent(), id: 's-pending', firstName: 'Noah', lastName: 'Kim', grade: '3rd', enrolledDate: '2026-12-15' },
    { ...defaults.newStudent(), id: 's-dismissed', firstName: 'Eli', lastName: 'Brooks', grade: '4th', dismissed: true },
  ];
  d.dismissals = [
    { id: 'dis-1', studentId: 's-dismissed', date: '2026-12-10', reason: 'Dismissed from Speech', notes: '' },
  ];
  paint(d.availability.find((r) => r.kind === 'grade' && r.grade === '3rd'), 11 * 60 + 30, 12 * 60, 'lunch');
  paint(d.availability.find((r) => r.kind === 'grade' && r.grade === '4th'), 12 * 60, 12 * 60 + 30, 'lunch');
  d.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'p-group-mon',
      studentIds: ['s1', 's2'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon'],
      setting: 'Group',
      notes: 'Articulation group',
    },
    ...extraPlans,
  ];
  return d;
}

export function thisWeekPlanner(defaults, dates) {
  const data = defaults.emptyData();
  const monday = dates.toISO(dates.mondayOf(dates.today()));
  const [tue, wed, thu, fri] = [1, 2, 3, 4].map((n) => dates.addDaysISO(monday, n));
  data.settings.tutorialSeen = true;
  data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
  data.settings.schoolDay = { start: 8 * 60, end: 15 * 60 };
  data.settings.tracker = {
    ...data.settings.tracker,
    firstMonday: dates.addDaysISO(monday, -56),
    lastDay: dates.addDaysISO(monday, 140),
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: [],
  };
  const mkStudent = (id, firstName, lastName, grade) => ({
    ...defaults.newStudent(),
    id,
    firstName,
    lastName,
    grade,
    enrolled: true,
    dateAdded: data.settings.tracker.firstMonday,
    perPeriod: 'Weekly',
    sessionsPerPeriod: 2,
    serviceMinutes: 30,
  });
  return { data, monday, tue, wed, thu, fri, mkStudent };
}
