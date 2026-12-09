import { useMemo } from 'react';
import { Page, Stat } from '../components/Page';
import { DataTable, type Column } from '../components/DataTable';
import { DateInput, toOpts } from '../components/cells';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { useNav } from '../lib/nav';
import { newInitialEval, newStudent } from '../lib/defaults';
import { ageString, fmtDate, today, todayISO } from '../lib/dates';
import { fullName } from '../lib/people';
import { dueWithin, initialEvalDue, peerReviewDueCount, statusCounts } from '../lib/evals';
import { caregiverColumns, checklistColumns, progressColumn } from '../lib/evalColumns';
import { QUALIFIES_OPTIONS, type InitialEval, type InitialEvalChecklist, type Student } from '../lib/types';

const MY_CASELOAD = 'Yes - my caseload';

export default function InitialEvals() {
  const { data, setData, add, patch, remove } = useStore();
  const nav = useNav();
  const lists = data.settings.lists;
  const counts = statusCounts(data.initialEvals);
  const peerDue = peerReviewDueCount(data.initialEvals, today());
  const qualified = data.initialEvals.filter((e) => e.qualifies === MY_CASELOAD).length;

  const columns = useMemo((): Column<InitialEval>[] => {
    const now = today();
    const studentIds = new Set(data.students.map((s) => s.id));

    const addToCaseload = (ev: InitialEval) => {
      const student: Student = {
        ...newStudent(),
        firstName: ev.firstName,
        lastName: ev.lastName,
        dob: ev.dob,
        teacher: ev.teacher,
        grade: ev.grade,
        caregiver1: { ...ev.caregiver1 },
        caregiver2: { ...ev.caregiver2 },
        goalAreas: [...ev.areasOfConcern],
        howAdded: 'My Initial Eval',
        dateAdded: todayISO(),
      };
      setData((d) => ({
        ...d,
        students: [...d.students, student],
        initialEvals: d.initialEvals.map((e) => (e.id === ev.id ? { ...e, addedStudentId: student.id } : e)),
      }));
    };

    return [
      { key: 'firstName', header: 'First name', kind: 'text', width: 120, sticky: true },
      { key: 'lastName', header: 'Last name', kind: 'text', width: 120, sticky: true },
      { key: 'status', header: 'Status', kind: 'select', width: 120, options: toOpts(lists.evalStatus) },
      { key: 'reason', header: 'Reason for evaluation', kind: 'select', width: 150, options: toOpts(lists.initialEvalReason) },
      { key: 'dob', header: 'DOB', kind: 'date', width: 130 },
      { key: 'teacher', header: 'Teacher', kind: 'text', width: 120 },
      { key: 'grade', header: 'Grade', kind: 'select', width: 90, options: toOpts(lists.grade) },
      { key: 'referrer', header: 'Referrer', kind: 'text', width: 110 },
      { key: 'areasOfConcern', header: 'Area(s) of concern', kind: 'multi', width: 170, multiOptions: lists.areasOfConcern },
      { key: 'referralDate', header: 'Referral date', kind: 'date', width: 130 },
      { key: 'consentDate', header: 'Date consent received', kind: 'date', width: 130 },
      {
        key: 'peerReviewBy',
        header: 'Send for peer review',
        kind: 'date',
        width: 130,
        cellClass: (r) => (r.status !== 'Completed' && dueWithin(r.peerReviewBy, now, 30) ? 'warn-30' : undefined),
      },
      {
        key: 'evalDue',
        header: `Eval due date (${data.settings.initialEvalDays} days)`,
        kind: 'computed',
        width: 140,
        render: (r) => {
          const auto = !r.evalDue;
          return (
            <span
              className={auto ? 'auto-date' : undefined}
              title={auto ? `Consent + ${data.settings.initialEvalDays} days (pick a date to override)` : 'Clear to use consent + days'}
            >
              <DateInput value={initialEvalDue(r, data.settings)} onCommit={(v) => patch('initialEvals', r.id, { evalDue: v })} />
            </span>
          );
        },
        sortValue: (r) => initialEvalDue(r, data.settings),
        searchText: (r) => fmtDate(initialEvalDue(r, data.settings)),
      },
      { key: 'assessmentDate', header: 'Date assessment administered', kind: 'date', width: 130 },
      {
        key: 'age',
        header: 'Age at assessment',
        kind: 'computed',
        width: 110,
        render: (r) => ageString(r.dob, r.assessmentDate),
      },
      progressColumn<InitialEvalChecklist, InitialEval>('Progress'),
      ...checklistColumns<InitialEvalChecklist, InitialEval>('EVALUATION CHECKLIST', [
        ['consent', 'Consent to eval'],
        ['sendCaregiverInput', 'Send caregiver input'],
        ['sendTeacherInput', 'Send teacher input'],
        ['caseHistory', 'Case history'],
        ['caregiverInput', 'Caregiver input'],
        ['teacherInput', 'Teacher input'],
        ['observation', 'Classroom observation'],
        ['testing', 'Complete testing'],
        ['report', 'Write report'],
        ['draftIep', 'Write draft IEP'],
      ]),
      { key: 'qualifies', header: 'Qualifies for speech', kind: 'select', width: 150, options: toOpts(QUALIFIES_OPTIONS) },
      {
        key: 'caseload',
        header: 'Caseload',
        kind: 'computed',
        width: 130,
        render: (r) =>
          r.addedStudentId && studentIds.has(r.addedStudentId) ? (
            <button
              type="button"
              className="btn btn-small on-caseload"
              title="Open student snapshot"
              onClick={() => nav.go('caseload', { studentId: r.addedStudentId })}
            >
              On caseload ✓
            </button>
          ) : r.qualifies === MY_CASELOAD ? (
            <button
              type="button"
              className="btn btn-small btn-primary"
              disabled={!fullName(r)}
              title={fullName(r) ? undefined : 'Enter a name first'}
              onClick={() => addToCaseload(r)}
            >
              + Add to caseload
            </button>
          ) : null,
        sortValue: (r) => (r.addedStudentId ? 2 : r.qualifies === MY_CASELOAD ? 1 : 0),
      },
      ...caregiverColumns<InitialEval>('caregiver1', 1),
      ...caregiverColumns<InitialEval>('caregiver2', 2),
      { key: 'notes', header: 'Notes', kind: 'longtext', width: 240 },
    ];
  }, [data, lists, nav, patch, setData]);

  return (
    <Page
      title="Initial Evals"
      icon="🆕"
      stats={
        <>
          <Stat icon="🚨" label="Peer review due within 60 days" value={peerDue} color="var(--red)" />
          <Stat
            icon="🗣️"
            label="Qualifies for speech (added to caseload this year)"
            value={qualified}
            color="var(--pink)"
          />
          <Stat icon="⏳" label="Evals in progress" value={counts.inProgress} color="var(--yellow)" />
          <Stat icon="✅" label="Evals completed" value={counts.completed} color="var(--green)" />
          <Stat icon="💤" label="Evals not started" value={counts.notStarted} color="var(--purple)" />
        </>
      }
      actions={
        <button type="button" className="btn" onClick={() => nav.go('caregiverLog')}>
          🔗 Caregiver contact log
        </button>
      }
    >
      <DataTable
        rows={data.initialEvals}
        columns={columns}
        onPatch={(id, p) => patch('initialEvals', id, p)}
        onAdd={() => add('initialEvals', newInitialEval())}
        onDelete={(r) => remove('initialEvals', r.id, deletedLabel('initial eval', fullName(r)))}
        addLabel="+ Add initial eval"
        emptyText="No initial evals yet."
      />
    </Page>
  );
}
