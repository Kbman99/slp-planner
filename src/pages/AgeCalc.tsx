import { DataTable, type Column } from '../components/DataTable';
import { Page } from '../components/Page';
import { uid } from '../lib/defaults';
import { ageString, todayISO } from '../lib/dates';
import { useStore } from '../lib/store';
import type { AgeCalcRow } from '../lib/types';

const COLUMNS: Column<AgeCalcRow>[] = [
  { key: 'dob', header: 'Date of birth', kind: 'date' },
  { key: 'evalDate', header: 'Evaluation date', kind: 'date' },
  {
    key: 'age',
    header: 'Age',
    kind: 'computed',
    width: 140,
    render: (r) => (r.dob && r.evalDate ? ageString(r.dob, r.evalDate) : ''),
  },
];

export default function AgeCalc() {
  const { data, add, patch, remove } = useStore();
  return (
    <Page title="Age Calculator" icon="🎂">
      <DataTable
        rows={data.ageCalc}
        columns={COLUMNS}
        searchable={false}
        onPatch={(id, p) => patch('ageCalc', id, p)}
        onAdd={() => add('ageCalc', { id: uid(), dob: '', evalDate: todayISO() })}
        onDelete={(r) => remove('ageCalc', r.id, 'Deleted age calculation')}
        emptyText="Add a row and enter a date of birth."
      />
    </Page>
  );
}
