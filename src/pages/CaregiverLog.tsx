import { useState } from 'react';
import { DataTable, type Column } from '../components/DataTable';
import { Page } from '../components/Page';
import { Select, toOpts } from '../components/cells';
import { uid } from '../lib/defaults';
import { todayISO } from '../lib/dates';
import { caregiverNames, personName, personOptions } from '../lib/people';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import type { AppData, CaregiverContact } from '../lib/types';

function columns(data: AppData): Column<CaregiverContact>[] {
  const name = (r: CaregiverContact) => personName(data, r.person);
  return [
    { key: 'date', header: 'Date', kind: 'date' },
    { key: 'person', header: 'Student', kind: 'select', width: 180, options: personOptions(data), sortValue: name, searchText: name },
    {
      key: 'caregiver',
      header: 'Caregiver name',
      kind: 'computed',
      width: 170,
      render: (r) => caregiverNames(data, r.person),
      sortValue: (r) => caregiverNames(data, r.person),
      searchText: (r) => caregiverNames(data, r.person),
    },
    { key: 'contactType', header: 'Contact type', kind: 'select', options: toOpts(data.settings.lists.contactType) },
    { key: 'notes', header: 'Notes', kind: 'longtext', width: 300 },
  ];
}

export default function CaregiverLog() {
  const { data, add, patch, remove } = useStore();
  const [who, setWho] = useState('');
  const rows = who ? data.caregiverContacts.filter((c) => c.person === who) : data.caregiverContacts;
  return (
    <Page title="Caregiver Contact Log">
      <DataTable
        rows={rows}
        columns={columns(data)}
        onPatch={(id, p) => patch('caregiverContacts', id, p)}
        onAdd={() => add('caregiverContacts', { id: uid(), date: todayISO(), person: who, contactType: '', notes: '' })}
        addLabel="Log contact"
        onDelete={(r) => remove('caregiverContacts', r.id, deletedLabel('caregiver contact', personName(data, r.person)))}
        defaultSort={{ key: 'date', dir: -1 }}
        toolbar={
          <Select value={who} options={personOptions(data)} onCommit={setWho} className="filter" placeholder="All students" />
        }
        emptyText="No caregiver contacts yet. Use Log contact after a call, email or note home."
      />
    </Page>
  );
}
