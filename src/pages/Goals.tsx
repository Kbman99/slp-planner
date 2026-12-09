import { useState } from 'react';
import { DataTable, type Column } from '../components/DataTable';
import { Page } from '../components/Page';
import { Select, toOpts } from '../components/cells';
import { newGoal } from '../lib/defaults';
import { personName, studentOptions } from '../lib/people';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { GOAL_NUMBERS, GOAL_STATUSES, type AppData, type Goal } from '../lib/types';

function columns(data: AppData): Column<Goal>[] {
  const name = (r: Goal) => personName(data, r.studentId);
  return [
    {
      key: 'studentId',
      header: 'Student',
      kind: 'select',
      width: 170,
      sticky: true,
      options: studentOptions(data),
      // Sort by student, then goal number.
      sortValue: (r) => `${name(r)}\u0000${r.goal}`,
      searchText: name,
    },
    { key: 'goal', header: 'Goal', kind: 'select', options: toOpts(GOAL_NUMBERS) },
    { key: 'nickname', header: 'Nickname', kind: 'text', width: 150 },
    { key: 'start', header: 'Start', kind: 'date' },
    { key: 'end', header: 'End', kind: 'date' },
    { key: 'fullGoal', header: 'Full goal', kind: 'longtext', width: 320 },
    { key: 'status', header: 'Status', kind: 'select', options: toOpts(GOAL_STATUSES) },
    { key: 'sessionWording', header: 'Wording for session notes', kind: 'longtext', width: 260 },
  ];
}

export default function Goals() {
  const { data, add, patch, remove } = useStore();
  const [who, setWho] = useState('');
  const rows = who ? data.goals.filter((g) => g.studentId === who) : data.goals;
  return (
    <Page title="Goals">
      <p className="muted">
        Tip: include the criterion in the full goal (e.g. “80%”), and write the session-note wording as a phrase
        like “producing /k/ and /g/ in the initial position of words”.
      </p>
      <DataTable
        rows={rows}
        columns={columns(data)}
        onPatch={(id, p) => patch('goals', id, p)}
        onAdd={() => add('goals', { ...newGoal(), studentId: who })}
        addLabel="Add goal"
        onDelete={(r) => remove('goals', r.id, deletedLabel('goal', personName(data, r.studentId)))}
        rowClass={(r) => (r.status === 'Mastered' || r.status === 'Discontinued' ? 'row-grey' : undefined)}
        defaultSort={{ key: 'studentId', dir: 1 }}
        toolbar={
          <Select value={who} options={studentOptions(data)} onCommit={setWho} className="filter" placeholder="All students" />
        }
        emptyText="No goals yet. Use Add goal to write the first one."
      />
    </Page>
  );
}
