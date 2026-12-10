import { useState } from 'react';
import { DataTable, type Column } from '../components/DataTable';
import { Page } from '../components/Page';
import { ContactForm } from '../components/ContactForm';
import { Select, toOpts } from '../components/cells';
import { uid } from '../lib/defaults';
import { caregiverNames, personName, personOptions } from '../lib/people';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import type { AppData, CaregiverContact } from '../lib/types';

function columns(data: AppData, people: ReturnType<typeof personOptions>): Column<CaregiverContact>[] {
  const name = (r: CaregiverContact) => personName(data, r.person);
  return [
    { key: 'date', header: 'Date', kind: 'date' },
    { key: 'person', header: 'Student', kind: 'select', width: 180, options: people, sortValue: name, searchText: name },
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
  const [logging, setLogging] = useState(false);
  const people = personOptions(data);
  const rows = who ? data.caregiverContacts.filter((c) => c.person === who) : data.caregiverContacts;
  return (
    <Page
      title="Caregiver Contact Log"
      actions={
        <button type="button" className="btn btn-primary" onClick={() => setLogging(true)}>
          Log contact
        </button>
      }
    >
      {logging && (
        <ContactForm
          title="Log caregiver contact"
          recipient={{ label: 'Student', options: people, initial: who, emptyHint: 'Add a student to your caseload or initial evaluations before logging a contact.' }}
          onCancel={() => setLogging(false)}
          onSave={(draft, person) => {
            add('caregiverContacts', { id: uid(), ...draft, person });
            if (who) setWho(person);
            setLogging(false);
          }}
        />
      )}
      <DataTable
        rows={rows}
        columns={columns(data, people)}
        onPatch={(id, p) => patch('caregiverContacts', id, p)}
        onDelete={(r) => remove('caregiverContacts', r.id, deletedLabel('caregiver contact', personName(data, r.person)))}
        defaultSort={{ key: 'date', dir: -1 }}
        toolbar={
          <Select value={who} options={people} onCommit={setWho} className="filter" placeholder="All students" />
        }
        emptyText="No caregiver contacts yet. Use Log contact after a call, email or note home."
      />
    </Page>
  );
}
