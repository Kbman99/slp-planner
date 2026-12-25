// Electron behavioral tests for R08-01 through R08-12 (Snapshot, StaffLog, StaffInfo).
// Drives the built app in an invisible Electron window with invented data; the save bridge is a stand-in.
import { test } from 'node:test';
import { electronSkip, runElectron } from './electronRunner.mjs';
import { createTestLoader } from './viteLoader.mjs';

async function fixture() {
  const loader = await createTestLoader();
  try {
    const { defaults, dates, evals } = await loader.loadLibs(['defaults', 'dates', 'evals']);
    const today = dates.todayISO();
    const data = defaults.emptyData();
    data.settings.tutorialSeen = true;
    data.settings.gettingStarted = { calendarReviewed: true, hidden: true };

    // Student 1: active transfer student with a goal (fullGoal only, no nickname), a session on it, and a contact today.
    // Find a transferVerified date whose Transfer IEP due date lands on today (or tomorrow if run on a weekend).
    const probe = { ...defaults.newStudent(), howAdded: 'Transfer' };
    let transferVerified = '';
    for (const target of [today, dates.addDaysISO(today, 1), dates.addDaysISO(today, 2)]) {
      for (let back = 1; back <= 90; back++) {
        const cand = dates.addDaysISO(today, -back);
        if (evals.transferIepDue({ ...probe, transferVerified: cand }, data.settings) === target) {
          transferVerified = cand;
          break;
        }
      }
      if (transferVerified) break;
    }
    data.students.push(
      {
        ...defaults.newStudent(),
        id: 's-ada',
        firstName: 'Ada',
        lastName: 'Alpha',
        grade: '3',
        enrolled: true,
        howAdded: 'Transfer',
        transferVerified,
      },
      {
        ...defaults.newStudent(),
        id: 's-bo',
        firstName: 'Bo',
        lastName: 'Beta',
        grade: '4',
        enrolled: true,
      },
      {
        ...defaults.newStudent(),
        id: 's-vega',
        firstName: '',
        lastName: 'Vega',
        grade: '5',
        enrolled: true,
        dismissed: true,
      },
    );

    // Goal with full text but blank nickname (R08-04, R08-05)
    data.goals.push({
      ...defaults.newGoal(),
      id: 'g-ada-1',
      studentId: 's-ada',
      goal: 'Goal 1',
      nickname: '',
      fullGoal: 'Produce initial /r/ in single words with eighty percent accuracy across three sessions.',
      status: 'Active',
    });

    // Session log targeting that goal
    data.sessionLogs.push({
      ...defaults.newSessionLog(),
      id: 'log-ada-1',
      date: today,
      studentId: 's-ada',
      attendance: 'Present',
      setting: 'Individual',
      minutes: 30,
      goals: [{ goalId: 'g-ada-1', score: '80%', level: 'Word', rating: '', support: 'Minimal' }],
    });

    // Caregiver contact today (R08-07)
    data.caregiverContacts.push({
      id: 'cc-ada-1',
      date: today,
      person: 's-ada',
      contactType: 'Phone',
      notes: 'Quick check-in today',
    });

    // Eligible initial eval ready to Add to caseload -> "Add IEP dates" opens Snapshot with edit=1 (R08-03)
    data.initialEvals.push({
      ...defaults.newInitialEval(),
      id: 'ev-cora',
      firstName: 'Cora',
      lastName: 'Gamma',
      grade: '4',
      consentDate: today,
      qualifies: 'Yes - my caseload',
    });

    // Staff members (including one with a blank name)
    data.staff.push(
      { id: 'st-1', name: 'Ms. Rivera', position: 'Teacher', room: '101', building: 'Main', phone: '', ext: '', email: '' },
      { id: 'st-2', name: 'Mr. Chen', position: 'Counselor', room: '102', building: 'Main', phone: '', ext: '', email: '' },
      { id: 'st-blank', name: '', position: 'Aide', room: '', building: '', phone: '', ext: '', email: '' },
    );

    // Start with zero staffContacts so we can test R08-10 empty Expanded view first,
    // then add orphan/real contacts or test them via a second fixture state?
    // Even simpler: include contacts in a second JSON file or seed zero contacts first, verify empty state,
    // then log contacts, and include a deleted-staff contact in data2.json or delete a staff member in-app!
    // Deleting a staff member in-app (via StaffInfo) naturally creates an orphan staffContact AND tests R08-12!
    return data;
  } finally {
    await loader.close();
  }
}

test('Snapshot, StaffLog, and StaffInfo interactions (R08-01..R08-12)', {
  timeout: 120_000,
  skip: electronSkip,
}, async (t) => {
  await runElectron(t, 'snapshotAndStaffR08', {
    envVar: 'SLP_R08_TEST_DIR',
    prefix: 'slp-r08-',
    data: await fixture(),
    match: /all r08 checks passed/,
  });
});
