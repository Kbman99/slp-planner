import { useMemo, useState } from 'react';
import { Plus, Printer } from 'lucide-react';
import { DataTable, type Column } from '../components/DataTable';
import { Page, Stat } from '../components/Page';
import { ContactForm } from '../components/ContactForm';
import { ContactFeed, ContactFeedItem, ContactViewToggle, type ContactLogView } from '../components/ContactLogParts';
import { Select, toOpts, type Opt } from '../components/cells';
import { todayISO } from '../lib/dates';
import { uid } from '../lib/defaults';
import { useNav } from '../lib/nav';
import { useStore } from '../lib/store';
import { contactTypesOf, type AppData, type StaffContact } from '../lib/types';

function columns(data: AppData, staff: Opt[]): Column<StaffContact>[] {
  const staffIds = new Set(staff.map((o) => o.value));
  const name = (r: StaffContact) => {
    const st = data.staff.find((s) => s.id === r.staffId);
    return st?.name || (r.staffId ? 'Unknown staff' : '');
  };
  return [
    { key: 'date', header: 'Date', kind: 'date' },
    {
      key: 'staffId',
      header: 'Name',
      kind: 'select',
      width: 325,
      narrowWidth: 170,
      options: (r) => (r.staffId && !staffIds.has(r.staffId) ? [{ value: r.staffId, label: 'Unknown staff' }, ...staff] : staff),
      sortValue: name,
      searchText: name,
    },
    {
      key: 'contactTypes',
      header: 'Contact type',
      kind: 'multi',
      width: 190,
      multiOptions: data.settings.lists.contactType,
      get: (r) => contactTypesOf(r),
      set: (v: string[]) => ({ contactTypes: v, contactType: v.join(', ') }),
      sortValue: (r) => contactTypesOf(r).join(', '),
      searchText: (r) => contactTypesOf(r).join(' '),
    },
    { key: 'notes', header: 'Notes', kind: 'longtext', width: 400, narrowWidth: 200 },
  ];
}

export default function StaffLog() {
  const { data, add, patch, remove } = useStore();
  const nav = useNav();
  const [who, setWho] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<ContactLogView>('table');
  const [logging, setLogging] = useState(false);

  const staff = useMemo(
    () =>
      data.staff
        .filter((s) => s.name)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((s) => ({ value: s.id, label: s.position ? `${s.name} (${s.position})` : s.name })),
    [data.staff],
  );
  const staffById = useMemo(() => new Map(data.staff.map((s) => [s.id, s])), [data.staff]);
  const types = toOpts(data.settings.lists.contactType);

  const thisMonth = todayISO().slice(0, 7);
  const monthCount = useMemo(
    () => data.staffContacts.filter((c) => c.date.startsWith(thisMonth)).length,
    [data.staffContacts, thisMonth],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.staffContacts
      .filter((c) => {
        if (who && c.staffId !== who) return false;
        if (typeFilter && !contactTypesOf(c).includes(typeFilter)) return false;
        if (view === 'feed' && q) {
          const st = staffById.get(c.staffId);
          const hay = `${c.date} ${st?.name ?? ''} ${st?.position ?? ''} ${contactTypesOf(c).join(' ')} ${c.notes}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }, [data.staffContacts, who, typeFilter, query, view, staffById]);

  const filters = (
    <>
      <Select value={who} options={staff} onCommit={setWho} className="filter" placeholder="All staff" ariaLabel="Filter by staff member" />
      <Select value={typeFilter} options={types} onCommit={setTypeFilter} className="filter" placeholder="All types" ariaLabel="Filter by contact type" />
    </>
  );

  return (
    <Page
      title="Staff Contact Log"
      stats={
        <>
          <Stat label={data.staffContacts.length === 1 ? 'contact' : 'contacts'} value={data.staffContacts.length} />
          <Stat label="this month" value={monthCount} />
        </>
      }
      actions={
        <>
          <ContactViewToggle view={view} onChange={setView} label="Staff contact view" />
          <button type="button" className="btn" onClick={() => nav.go('staffInfo')}>
            Staff contact info
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => nav.go('reports', { report: 'staffContacts', ...(who && { who }), ...(typeFilter && { type: typeFilter }) })}
          >
            <Printer size={16} strokeWidth={2.2} aria-hidden /> Print or export
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setLogging(true)}>
            <Plus size={16} strokeWidth={2.2} aria-hidden /> Log contact
          </button>
        </>
      }
    >
      {logging && (
        <ContactForm
          title="Log staff contact"
          recipient={{
            label: 'Staff member',
            options: staff,
            initial: who,
            emptyHint: 'First add a staff member in Staff contact info.',
          }}
          onCancel={() => setLogging(false)}
          onSave={(draft, staffId) => {
            add('staffContacts', { id: uid(), ...draft, staffId });
            if (who) setWho(staffId);
            setLogging(false);
          }}
        />
      )}

      {view === 'table' ? (
        <DataTable
          rows={rows}
          columns={columns(data, staff)}
          onPatch={(id, p) => patch('staffContacts', id, p)}
          onDelete={(r) => remove('staffContacts', r.id, 'Deleted staff contact')}
          rowLabel={(r) => staffById.get(r.staffId)?.name || 'Unknown staff'}
          rowNoun="staff contact"
          defaultSort={{ key: 'date', dir: -1 }}
          fitNarrow
          toolbar={filters}
          emptyText="No staff contacts yet. Use Log contact after you talk with a teacher."
        />
      ) : (
        <ContactFeed
          query={query}
          onQueryChange={setQuery}
          filters={filters}
          empty={!rows.length}
          emptyText={
            data.staffContacts.length
              ? 'No staff contacts match your filters.'
              : 'No staff contacts yet. Use Log contact after you talk with a teacher.'
          }
        >
          {rows.map((c) => {
            const st = staffById.get(c.staffId);
            const name = st?.name || 'Unknown staff';
            return (
              <ContactFeedItem
                key={c.id}
                date={c.date}
                name={name}
                aside={st?.position}
                contactTypes={contactTypesOf(c)}
                notes={c.notes}
                onDelete={() => remove('staffContacts', c.id, 'Deleted staff contact')}
              />
            );
          })}
        </ContactFeed>
      )}
    </Page>
  );
}
