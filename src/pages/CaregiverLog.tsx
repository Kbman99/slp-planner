import { useMemo, useState } from 'react';
import { Plus, Printer } from 'lucide-react';
import { DataTable, type Column } from '../components/DataTable';
import { Page, Stat } from '../components/Page';
import { ContactForm } from '../components/ContactForm';
import { ContactFeed, ContactFeedItem, ContactViewToggle, type ContactLogView } from '../components/ContactLogParts';
import { Select, toOpts } from '../components/cells';
import { todayISO } from '../lib/dates';
import { uid } from '../lib/defaults';
import { useNav } from '../lib/nav';
import { caregiverNames, personName, personOptions } from '../lib/people';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import type { AppData, CaregiverContact } from '../lib/types';

function columns(data: AppData, people: ReturnType<typeof personOptions>): Column<CaregiverContact>[] {
  const name = (r: CaregiverContact) => personName(data, r.person);
  return [
    { key: 'date', header: 'Date', kind: 'date' },
    { key: 'person', header: 'Student', kind: 'select', width: 240, options: people, sortValue: name, searchText: name },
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
    { key: 'notes', header: 'Notes', kind: 'longtext', width: 420 },
  ];
}

export default function CaregiverLog() {
  const { data, add, patch, remove } = useStore();
  const nav = useNav();
  const [who, setWho] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<ContactLogView>('table');
  const [logging, setLogging] = useState(false);

  const people = personOptions(data);
  const types = toOpts(data.settings.lists.contactType);
  const thisMonth = todayISO().slice(0, 7);
  const monthCount = useMemo(
    () => data.caregiverContacts.filter((c) => c.date.startsWith(thisMonth)).length,
    [data.caregiverContacts, thisMonth],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.caregiverContacts
      .filter((c) => {
        if (who && c.person !== who) return false;
        if (typeFilter && c.contactType !== typeFilter) return false;
        if (view === 'feed' && q) {
          const hay = `${c.date} ${personName(data, c.person)} ${caregiverNames(data, c.person)} ${c.contactType} ${c.notes}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }, [data, who, typeFilter, query, view]);

  const studentIds = useMemo(() => new Set(data.students.map((s) => s.id)), [data.students]);

  return (
    <Page
      title="Caregiver Contact Log"
      stats={
        <>
          <Stat label={data.caregiverContacts.length === 1 ? 'contact' : 'contacts'} value={data.caregiverContacts.length} />
          <Stat label="this month" value={monthCount} />
        </>
      }
      actions={
        <>
          <ContactViewToggle view={view} onChange={setView} label="Contact log view" />
          <button
            type="button"
            className="btn"
            onClick={() => nav.go('reports', { report: 'caregiverContacts', ...(who && { who }), ...(typeFilter && { type: typeFilter }) })}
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
          title="Log caregiver contact"
          recipient={{
            label: 'Student',
            options: people,
            initial: who,
            emptyHint: 'Add a student to your caseload or initial evaluations before logging a contact.',
          }}
          onCancel={() => setLogging(false)}
          onSave={(draft, person) => {
            add('caregiverContacts', { id: uid(), ...draft, person });
            if (who) setWho(person);
            setLogging(false);
          }}
        />
      )}

      {view === 'table' ? (
        <DataTable
          rows={rows}
          columns={columns(data, people)}
          onPatch={(id, p) => patch('caregiverContacts', id, p)}
          onDelete={(r) => remove('caregiverContacts', r.id, deletedLabel('caregiver contact', personName(data, r.person)))}
          defaultSort={{ key: 'date', dir: -1 }}
          toolbar={
            <>
              <Select value={who} options={people} onCommit={setWho} className="filter" placeholder="All students" />
              <Select value={typeFilter} options={types} onCommit={setTypeFilter} className="filter" placeholder="All types" />
            </>
          }
          emptyText="No caregiver contacts yet. Use Log contact after a call, email or note home."
        />
      ) : (
        <ContactFeed
          query={query}
          onQueryChange={setQuery}
          filters={
            <>
              <Select value={who} options={people} onCommit={setWho} className="filter" placeholder="All students" />
              <Select value={typeFilter} options={types} onCommit={setTypeFilter} className="filter" placeholder="All types" />
            </>
          }
          empty={!rows.length}
          emptyText="No caregiver contacts match your filters."
        >
          {rows.map((c) => {
            const name = personName(data, c.person) || 'Unknown student';
            return (
              <ContactFeedItem
                key={c.id}
                date={c.date}
                name={name}
                onOpen={studentIds.has(c.person) ? () => nav.go('caseload', { studentId: c.person, tab: 'contacts' }, 'link') : undefined}
                aside={caregiverNames(data, c.person)}
                contactType={c.contactType}
                notes={c.notes}
                onDelete={() => remove('caregiverContacts', c.id, deletedLabel('caregiver contact', name))}
              />
            );
          })}
        </ContactFeed>
      )}
    </Page>
  );
}
