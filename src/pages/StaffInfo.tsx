import { Mail } from 'lucide-react';
import { DataTable, type Column } from '../components/DataTable';
import { Page } from '../components/Page';
import { uid } from '../lib/defaults';
import { useNav } from '../lib/nav';
import { openLink, useStore } from '../lib/store';
import type { Staff } from '../lib/types';

const COLUMNS: Column<Staff>[] = [
  { key: 'name', header: 'Name', kind: 'text', width: 160, sticky: true },
  { key: 'position', header: 'Position', kind: 'text', width: 150 },
  { key: 'room', header: 'Room number', kind: 'text', width: 90 },
  { key: 'ext', header: 'Phone ext.', kind: 'text', width: 90 },
  { key: 'email', header: 'Email', kind: 'email', width: 220 },
  {
    key: 'mail',
    header: '',
    kind: 'computed',
    width: 40,
    render: (r) =>
      r.email ? (
        <button type="button" className="icon-btn" title={`Email ${r.email}`} onClick={() => openLink(`mailto:${r.email}`)}>
          <Mail size={16} strokeWidth={2.2} />
        </button>
      ) : null,
  },
];

export default function StaffInfo() {
  const { data, add, patch, remove } = useStore();
  const nav = useNav();
  return (
    <Page
      title="Staff Contact Info"
      actions={
        <button type="button" className="btn" onClick={() => nav.go('staffLog')}>
          Staff contact log
        </button>
      }
    >
      <DataTable
        rows={data.staff}
        columns={COLUMNS}
        onPatch={(id, p) => patch('staff', id, p)}
        onAdd={() => add('staff', { id: uid(), name: '', position: '', room: '', ext: '', email: '' })}
        addLabel="Add staff"
        onDelete={(r) => remove('staff', r.id, `Deleted ${r.name || 'staff member'}`)}
        defaultSort={{ key: 'name', dir: 1 }}
        emptyText="No staff added yet. Use Add staff for the teachers you work with most."
      />
    </Page>
  );
}
