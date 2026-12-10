import { useMemo, useState } from 'react';
import { Plus, Printer, Search, Trash2 } from 'lucide-react';
import { DataTable, type Column } from '../components/DataTable';
import { Page, Stat } from '../components/Page';
import { ContactForm } from '../components/ContactForm';
import { Select, toOpts, type Opt } from '../components/cells';
import { fmtDate, todayISO } from '../lib/dates';
import { uid } from '../lib/defaults';
import { useNav } from '../lib/nav';
import { useStore } from '../lib/store';
import type { AppData, StaffContact } from '../lib/types';

function columns(data: AppData, staff: Opt[]): Column<StaffContact>[] {
  const name = (r: StaffContact) => data.staff.find((s) => s.id === r.staffId)?.name ?? '';
  return [
    { key: 'date', header: 'Date', kind: 'date' },
    { key: 'staffId', header: 'Name', kind: 'select', width: 325, options: staff, sortValue: name, searchText: name },
    { key: 'contactType', header: 'Contact type', kind: 'select', options: toOpts(data.settings.lists.contactType) },
    { key: 'notes', header: 'Notes', kind: 'longtext', width: 400 },
  ];
}

export default function StaffLog() {
  const { data, add, patch, remove } = useStore();
  const nav = useNav();
  const [who, setWho] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'table' | 'feed'>('table');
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
        if (typeFilter && c.contactType !== typeFilter) return false;
        if (view === 'feed' && q) {
          const st = staffById.get(c.staffId);
          const hay = `${c.date} ${st?.name ?? ''} ${st?.position ?? ''} ${c.contactType} ${c.notes}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }, [data.staffContacts, who, typeFilter, query, view, staffById]);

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
          <div className="seg" role="group" aria-label="Staff contact view">
            <button type="button" className={view === 'table' ? 'on' : ''} aria-pressed={view === 'table'} onClick={() => setView('table')}>
              Rows
            </button>
            <button type="button" className={view === 'feed' ? 'on' : ''} aria-pressed={view === 'feed'} onClick={() => setView('feed')}>
              Expanded
            </button>
          </div>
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
            emptyHint: 'Add a staff member in Staff contact info before logging a contact.',
          }}
          onCancel={() => setLogging(false)}
          onSave={(draft, staffId) => {
            add('staffContacts', { id: uid(), ...draft, staffId });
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
          defaultSort={{ key: 'date', dir: -1 }}
          toolbar={
            <>
              <Select value={who} options={staff} onCommit={setWho} className="filter" placeholder="All staff" />
              <Select value={typeFilter} options={types} onCommit={setTypeFilter} className="filter" placeholder="All types" />
            </>
          }
          emptyText="No staff contacts yet. Use Log contact after you talk with a teacher."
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
            <Select value={who} options={staff} onCommit={setWho} className="filter" placeholder="All staff" />
            <Select value={typeFilter} options={types} onCommit={setTypeFilter} className="filter" placeholder="All types" />
          </div>
          {rows.length ? (
            <ul className="clog-feed">
              {rows.map((c) => {
                const st = staffById.get(c.staffId);
                const name = st?.name || 'Unknown staff';
                return (
                  <li key={c.id} className="card clog-item">
                    <div className="clog-item-head">
                      <span className="clog-date">{fmtDate(c.date) || 'No date'}</span>
                      <strong className="clog-who">{name}</strong>
                      {st?.position && <span className="muted">({st.position})</span>}
                      {c.contactType && <span className="snap-contact-type">{c.contactType}</span>}
                      <span className="spacer" />
                      <button
                        type="button"
                        className="icon-btn del"
                        title="Delete contact"
                        aria-label={`Delete contact for ${name}`}
                        onClick={() => remove('staffContacts', c.id, 'Deleted staff contact')}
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
            <p className="muted">No staff contacts match your filters.</p>
          )}
        </div>
      )}
    </Page>
  );
}
