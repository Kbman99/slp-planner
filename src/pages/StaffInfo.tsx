import { useState } from 'react';
import { Mail } from 'lucide-react';
import { DataTable, type Column } from '../components/DataTable';
import { useDiscardGuard } from '../components/discardGuard';
import { FormDrawer } from '../components/FormDrawer';
import { Page } from '../components/Page';
import { uid } from '../lib/defaults';
import { useNav } from '../lib/nav';
import { openLink, useStore } from '../lib/store';
import type { Staff } from '../lib/types';

const COLUMNS: Column<Staff>[] = [
  { key: 'name', header: 'Name', kind: 'text', width: 220, sticky: true },
  { key: 'position', header: 'Position', kind: 'text', width: 200 },
  { key: 'room', header: 'Room', kind: 'text', width: 100 },
  { key: 'building', header: 'Building', kind: 'text', width: 140 },
  { key: 'phone', header: 'Phone', kind: 'text', width: 145 },
  { key: 'ext', header: 'Phone ext.', kind: 'text', width: 90 },
  { key: 'email', header: 'Email', kind: 'email', width: 260 },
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

type StaffDraft = Omit<Staff, 'id'>;

function AddStaff({ onSave, onCancel }: { onSave: (staff: StaffDraft) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [dirty, setDirty] = useState(false);
  const requestCancel = useDiscardGuard(dirty, onCancel, 'staff member');
  const save = (form: HTMLFormElement) => {
    const fields = new FormData(form);
    const value = (key: string) => String(fields.get(key) ?? '').trim();
    onSave({
      name: name.trim(), position: value('position'), email: value('email'), phone: value('phone'),
      ext: value('ext'), room: value('room'), building: value('building'),
    });
  };
  return (
    <FormDrawer title="Add staff member" onCancel={requestCancel} onSubmit={save} submit={{ label: 'Save staff member', disabled: !name.trim() }}>
      <div
        className="drawer-fields"
        onInput={(e) => {
          const form = e.currentTarget.closest('form');
          if (!form) return;
          setDirty([...new FormData(form).values()].some((v) => String(v).trim() !== ''));
        }}
      >
        <label className="field">Name<input name="name" value={name} onChange={(e) => setName(e.target.value)} required data-initial-focus /></label>
        <label className="field">Position<input name="position" /></label>
        <label className="field">Email<input name="email" type="email" /></label>
        <div className="drawer-field-pair">
          <label className="field">Phone<input name="phone" type="tel" /></label>
          <label className="field">Extension<input name="ext" type="tel" /></label>
        </div>
        <div className="drawer-field-pair">
          <label className="field">Room<input name="room" /></label>
          <label className="field">Building<input name="building" /></label>
        </div>
      </div>
    </FormDrawer>
  );
}

export default function StaffInfo() {
  const { data, add, patch, remove } = useStore();
  const nav = useNav();
  const [adding, setAdding] = useState(false);
  return (
    <Page
      title="Staff Contact Info"
      actions={
        <>
          <button type="button" className="btn" onClick={() => nav.go('staffLog')}>
            Staff contact log
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
            Add staff
          </button>
        </>
      }
    >
      {adding && (
        <AddStaff
          onCancel={() => setAdding(false)}
          onSave={(staff) => {
            add('staff', { id: uid(), ...staff });
            setAdding(false);
          }}
        />
      )}
      <DataTable
        rows={data.staff}
        columns={COLUMNS}
        onPatch={(id, p) => patch('staff', id, p)}
        onDelete={(r) => remove('staff', r.id, `Deleted ${r.name || 'staff member'}`)}
        rowLabel={(r) => r.name}
        rowNoun="contact info"
        defaultSort={{ key: 'name', dir: 1 }}
        emptyText="No staff added yet. Use Add staff for the teachers you work with most."
      />
    </Page>
  );
}
