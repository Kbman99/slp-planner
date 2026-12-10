import { useState } from 'react';
import { DataTable, type Column } from '../components/DataTable';
import { Page } from '../components/Page';
import { ContactForm } from '../components/ContactForm';
import { toOpts, type Opt } from '../components/cells';
import { uid } from '../lib/defaults';
import { useNav } from '../lib/nav';
import { useStore } from '../lib/store';
import type { AppData, StaffContact } from '../lib/types';

function columns(data: AppData, staff: Opt[]): Column<StaffContact>[] {
  const name = (r: StaffContact) => data.staff.find((s) => s.id === r.staffId)?.name ?? '';
  return [
    { key: 'date', header: 'Date', kind: 'date' },
    { key: 'staffId', header: 'Name', kind: 'select', width: 200, options: staff, sortValue: name, searchText: name },
    { key: 'contactType', header: 'Contact type', kind: 'select', options: toOpts(data.settings.lists.contactType) },
    { key: 'notes', header: 'Notes', kind: 'longtext', width: 320 },
  ];
}

export default function StaffLog() {
  const { data, add, patch, remove } = useStore();
  const nav = useNav();
  const [logging, setLogging] = useState(false);
  const staff = data.staff
    .filter((s) => s.name)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => ({ value: s.id, label: s.position ? `${s.name} (${s.position})` : s.name }));
  return (
    <Page
      title="Staff Contact Log"
      actions={
        <>
          <button type="button" className="btn" onClick={() => nav.go('staffInfo')}>
            Staff contact info
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setLogging(true)}>
            Log contact
          </button>
        </>
      }
    >
      {logging && (
        <ContactForm
          title="Log staff contact"
          recipient={{ label: 'Staff member', options: staff, emptyHint: 'Add a staff member in Staff contact info before logging a contact.' }}
          onCancel={() => setLogging(false)}
          onSave={(draft, staffId) => {
            add('staffContacts', { id: uid(), ...draft, staffId });
            setLogging(false);
          }}
        />
      )}
      <DataTable
        rows={data.staffContacts}
        columns={columns(data, staff)}
        onPatch={(id, p) => patch('staffContacts', id, p)}
        onDelete={(r) => remove('staffContacts', r.id, 'Deleted staff contact')}
        defaultSort={{ key: 'date', dir: -1 }}
        emptyText="No staff contacts yet. Use Log contact after you talk with a teacher."
      />
    </Page>
  );
}
