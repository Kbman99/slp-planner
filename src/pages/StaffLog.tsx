import { DataTable, type Column } from '../components/DataTable';
import { Page } from '../components/Page';
import { toOpts } from '../components/cells';
import { uid } from '../lib/defaults';
import { todayISO } from '../lib/dates';
import { useNav } from '../lib/nav';
import { useStore } from '../lib/store';
import type { AppData, StaffContact } from '../lib/types';

function columns(data: AppData): Column<StaffContact>[] {
  const name = (r: StaffContact) => data.staff.find((s) => s.id === r.staffId)?.name ?? '';
  const opts = [...data.staff]
    .filter((s) => s.name)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => ({ value: s.id, label: s.position ? `${s.name} (${s.position})` : s.name }));
  return [
    { key: 'date', header: 'Date', kind: 'date' },
    { key: 'staffId', header: 'Name', kind: 'select', width: 200, options: opts, sortValue: name, searchText: name },
    { key: 'contactType', header: 'Contact type', kind: 'select', options: toOpts(data.settings.lists.contactType) },
    { key: 'notes', header: 'Notes', kind: 'longtext', width: 320 },
  ];
}

export default function StaffLog() {
  const { data, add, patch, remove } = useStore();
  const nav = useNav();
  return (
    <Page
      title="Staff Contact Log"
      actions={
        <button type="button" className="btn" onClick={() => nav.go('staffInfo')}>
          Staff contact info
        </button>
      }
    >
      <DataTable
        rows={data.staffContacts}
        columns={columns(data)}
        onPatch={(id, p) => patch('staffContacts', id, p)}
        onAdd={() => add('staffContacts', { id: uid(), date: todayISO(), staffId: '', contactType: '', notes: '' })}
        addLabel="Log contact"
        onDelete={(r) => remove('staffContacts', r.id, 'Deleted staff contact')}
        defaultSort={{ key: 'date', dir: -1 }}
        emptyText="No staff contacts yet. Use Log contact after you talk with a teacher."
      />
    </Page>
  );
}
