import { useMemo } from 'react';
import { Page, Stat } from '../components/Page';
import { DataTable, type Column } from '../components/DataTable';
import { toOpts } from '../components/cells';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { newCaseloadEval } from '../lib/defaults';
import { ageString, fmtDate, today } from '../lib/dates';
import { personName, studentOptions } from '../lib/people';
import { CASELOAD_EVAL_CHECKLIST_ITEMS, caseloadEvalIepDue, dueWithin, peerReviewDueCount, statusCounts } from '../lib/evals';
import { checklistColumns, progressColumn } from '../lib/evalColumns';
import type { CaseloadEval, CaseloadEvalChecklist } from '../lib/types';

export default function CaseloadEvals() {
  const { data, add, patch, remove } = useStore();
  const lists = data.settings.lists;
  const counts = statusCounts(data.caseloadEvals);
  const peerDue = peerReviewDueCount(data.caseloadEvals, today());

  const columns = useMemo((): Column<CaseloadEval>[] => {
    const studentsById = new Map(data.students.map((s) => [s.id, s]));
    const studentOf = (r: CaseloadEval) => studentsById.get(r.studentId);
    const now = today();
    const warn = (date: string) => (dueWithin(date, now, 30) ? 'warn-30' : undefined);
    const fromStudent = (key: 'dob' | 'annualDue' | 'triennialDue', header: string, flag: boolean): Column<CaseloadEval> => ({
      key,
      header,
      kind: 'computed',
      width: 100,
      render: (r) => fmtDate(studentOf(r)?.[key] ?? ''),
      sortValue: (r) => studentOf(r)?.[key] ?? '',
      cellClass: flag ? (r) => warn(studentOf(r)?.[key] ?? '') : undefined,
    });
    return [
      {
        key: 'studentId',
        header: 'Student',
        kind: 'select',
        width: 190,
        sticky: true,
        options: studentOptions(data),
        sortValue: (r) => personName(data, r.studentId),
        searchText: (r) => personName(data, r.studentId),
      },
      { key: 'status', header: 'Status', kind: 'select', width: 120, options: toOpts(lists.evalStatus) },
      { key: 'reasons', header: 'Reason(s) for evaluation', kind: 'multi', width: 170, multiOptions: lists.caseloadEvalReason },
      fromStudent('dob', 'DOB', false),
      { key: 'areasOfConcern', header: 'Area(s) of concern', kind: 'multi', width: 170, multiOptions: lists.areasOfConcern },
      fromStudent('annualDue', 'Annual IEP due', true),
      fromStudent('triennialDue', 'Triennial IEP due', true),
      { key: 'consentDate', header: 'Date consent received', kind: 'date', width: 130 },
      {
        key: 'iepDue',
        header: `IEP due date (${data.settings.caseloadEvalDays} days after consent)`,
        kind: 'computed',
        width: 120,
        render: (r) => fmtDate(caseloadEvalIepDue(r, data.settings)),
        sortValue: (r) => caseloadEvalIepDue(r, data.settings),
        cellClass: (r) => warn(caseloadEvalIepDue(r, data.settings)),
      },
      {
        key: 'peerReviewBy',
        header: 'Send to peer review by',
        kind: 'date',
        width: 130,
        cellClass: (r) => warn(r.peerReviewBy),
      },
      { key: 'assessmentDate', header: 'Date assessment administered', kind: 'date', width: 130 },
      {
        key: 'age',
        header: 'Age at assessment',
        kind: 'computed',
        width: 110,
        render: (r) => ageString(studentOf(r)?.dob ?? '', r.assessmentDate),
      },
      progressColumn<CaseloadEvalChecklist, CaseloadEval>(),
      ...checklistColumns<CaseloadEvalChecklist, CaseloadEval>('EVALUATION CHECKLIST', CASELOAD_EVAL_CHECKLIST_ITEMS),
      { key: 'notes', header: 'Notes', kind: 'longtext', width: 240 },
    ];
  }, [data, lists]);

  return (
    <Page
      title="Caseload Evals"
      icon="📋"
      stats={
        <>
          <Stat icon="🚨" label="Peer review due within 60 days" value={peerDue} color="var(--red)" />
          <Stat icon="⏳" label="Evals in progress" value={counts.inProgress} color="var(--yellow)" />
          <Stat icon="✅" label="Evals completed" value={counts.completed} color="var(--green)" />
          <Stat icon="💤" label="Evals not started" value={counts.notStarted} color="var(--purple)" />
        </>
      }
    >
      <DataTable
        rows={data.caseloadEvals}
        columns={columns}
        onPatch={(id, p) => patch('caseloadEvals', id, p)}
        onAdd={() => add('caseloadEvals', newCaseloadEval())}
        onDelete={(r) => remove('caseloadEvals', r.id, deletedLabel('re-evaluation', personName(data, r.studentId)))}
        addLabel="+ Add eval"
        emptyText="No caseload evals yet."
      />
    </Page>
  );
}
