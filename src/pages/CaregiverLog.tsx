import { useMemo, useState } from 'react';
import { Plus, Printer, Search, Trash2 } from 'lucide-react';
import { DataTable, type Column } from '../components/DataTable';
import { Page, Stat } from '../components/Page';
import { ContactForm } from '../components/ContactForm';
import { Select, toOpts } from '../components/cells';
import { fmtDate, todayISO } from '../lib/dates';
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
  const [view, setView] = useState<'table' | 'feed'>('table');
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
          <div className="seg" role="group" aria-label="Contact log view">
            <button type="button" className={view === 'table' ? 'on' : ''} aria-pressed={view === 'table'} onClick={() => setView('table')}>
              Rows
            </button>
            <button type="button" className={view === 'feed' ? 'on' : ''} aria-pressed={view === 'feed'} onClick={() => setView('feed')}>
              Expanded
            </button>
          </div>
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
        <div className="clog-feed-wrap">
          <div className="clog-toolbar">
            <label className="goal-search">
              <Search size={15} strokeWidth={2.4} aria-hidden />
              <input
                type="search"
                className="search"
                placeholder="Search contacts and notes…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <Select value={who} options={people} onCommit={setWho} className="filter" placeholder="All students" />
            <Select value={typeFilter} options={types} onCommit={setTypeFilter} className="filter" placeholder="All types" />
          </div>
          {rows.length ? (
            <ul className="clog-feed">
              {rows.map((c) => {
                const name = personName(data, c.person) || 'Unknown student';
                const cg = caregiverNames(data, c.person);
                const isStudent = studentIds.has(c.person);
                return (
                  <li key={c.id} className="card clog-item">
                    <div className="clog-item-head">
                      <span className="clog-date">{fmtDate(c.date) || 'No date'}</span>
                      {isStudent ? (
                        <button
                          type="button"
                          className="link-btn clog-who"
                          onClick={() => nav.go('caseload', { studentId: c.person, tab: 'contacts' }, 'link')}
                        >
                          {name}
                        </button>
                      ) : (
                        <strong className="clog-who">{name}</strong>
                      )}
                      {cg && <span className="muted">({cg})</span>}
                      {c.contactType && <span className="snap-contact-type">{c.contactType}</span>}
                      <span className="spacer" />
                      <button
                        type="button"
                        className="icon-btn del"
                        title="Delete contact"
                        aria-label={`Delete contact for ${name}`}
                        onClick={() => remove('caregiverContacts', c.id, deletedLabel('caregiver contact', name))}
                      >
                        <Trash2 size={15} strokeWidth={2.2} aria-hidden />
                      </button>
                    </div>
                    {c.notes ? (
                      <p className="clog-note">{c.notes}</p>
                    ) : (
                      <p className="muted clog-note">No notes recorded.</p>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">No caregiver contacts match your filters.</p>
          )}
        </div>
      )}
    </Page>
  );
}
