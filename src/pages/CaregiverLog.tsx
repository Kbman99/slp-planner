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
import { createPersonIndex, listName, personOptions, type PersonIndex } from '../lib/people';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { contactTypesOf, type AppData, type CaregiverContact } from '../lib/types';

function resolvedName(data: AppData, index: PersonIndex, personId: string): string {
  const p = index.find(personId);
  return p ? listName(data, p.rec) : '';
}

function resolvedCaregivers(index: PersonIndex, personId: string): string {
  const p = index.find(personId);
  if (!p) return '';
  const a = p.rec.caregiver1.name;
  const b = p.rec.caregiver2.name;
  if (!a && !b) return 'No caregiver found';
  return a && b ? `${a} or ${b}` : a || b;
}

export function filterCaregiverContacts(
  data: AppData,
  opts: { who: string; typeFilter: string; query: string; view: ContactLogView; index?: PersonIndex },
): CaregiverContact[] {
  const index = opts.index ?? createPersonIndex(data);
  const q = opts.query.trim().toLowerCase();
  return data.caregiverContacts
    .filter((c) => {
      if (opts.who && !index.samePerson(c.person, opts.who)) return false;
      if (opts.typeFilter && !contactTypesOf(c).includes(opts.typeFilter)) return false;
      if (opts.view === 'feed' && q) {
        const hay = `${c.date} ${resolvedName(data, index, c.person)} ${resolvedCaregivers(index, c.person)} ${contactTypesOf(c).join(' ')} ${c.notes}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

function columns(data: AppData, people: ReturnType<typeof personOptions>, index: PersonIndex): Column<CaregiverContact>[] {
  const name = (r: CaregiverContact) => resolvedName(data, index, r.person);
  const caregivers = (r: CaregiverContact) => resolvedCaregivers(index, r.person);
  return [
    { key: 'date', header: 'Date', kind: 'date' },
    {
      key: 'person',
      header: 'Student',
      kind: 'select',
      width: 240,
      narrowWidth: 150,
      get: (r) => index.canonicalId(r.person),
      options: people,
      sortValue: name,
      searchText: name,
    },
    {
      key: 'caregiver',
      header: 'Caregiver name',
      kind: 'computed',
      width: 170,
      narrowWidth: 110,
      render: caregivers,
      sortValue: caregivers,
      searchText: caregivers,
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
    { key: 'notes', header: 'Notes', kind: 'longtext', width: 420, narrowWidth: 180 },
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

  const personIndex = useMemo(() => createPersonIndex(data), [data.students, data.initialEvals]);
  const people = useMemo(() => personOptions(data), [data.students, data.initialEvals]);
  const types = toOpts(data.settings.lists.contactType);
  const thisMonth = todayISO().slice(0, 7);
  const monthCount = useMemo(
    () => data.caregiverContacts.filter((c) => c.date.startsWith(thisMonth)).length,
    [data.caregiverContacts, thisMonth],
  );

  const rows = useMemo(
    () => filterCaregiverContacts(data, { who, typeFilter, query, view, index: personIndex }),
    [data, who, typeFilter, query, view, personIndex],
  );

  const filters = (
    <>
      <Select value={who} options={people} onCommit={setWho} className="filter" placeholder="All students" ariaLabel="Filter by student" />
      <Select value={typeFilter} options={types} onCommit={setTypeFilter} className="filter" placeholder="All types" ariaLabel="Filter by contact type" />
    </>
  );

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
            emptyHint: 'First add a student in Caseload or Initial Evals.',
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
          columns={columns(data, people, personIndex)}
          onPatch={(id, p) => patch('caregiverContacts', id, p)}
          onDelete={(r) => remove('caregiverContacts', r.id, deletedLabel('caregiver contact', resolvedName(data, personIndex, r.person)))}
          rowLabel={(r) => resolvedName(data, personIndex, r.person) || 'Unknown student'}
          rowNoun="caregiver contact"
          defaultSort={{ key: 'date', dir: -1 }}
          fitNarrow
          toolbar={filters}
          emptyText="No caregiver contacts yet. Use Log contact after a call, email or note home."
        />
      ) : (
        <ContactFeed
          query={query}
          onQueryChange={setQuery}
          filters={filters}
          empty={!rows.length}
          emptyText={
            data.caregiverContacts.length
              ? 'No caregiver contacts match your filters.'
              : 'No caregiver contacts yet. Use Log contact after a call, email or note home.'
          }
        >
          {rows.map((c) => {
            const name = resolvedName(data, personIndex, c.person) || 'Unknown student';
            const studentId = personIndex.studentId(c.person);
            return (
              <ContactFeedItem
                key={c.id}
                date={c.date}
                name={name}
                onOpen={studentId ? () => nav.go('caseload', { studentId, tab: 'contacts' }, 'link') : undefined}
                aside={resolvedCaregivers(personIndex, c.person)}
                contactTypes={contactTypesOf(c)}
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
