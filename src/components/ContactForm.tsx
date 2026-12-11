import { useState } from 'react';
import { FormDrawer } from './FormDrawer';
import { useDiscardGuard } from './discardGuard';
import { todayISO } from '../lib/dates';
import { useStore } from '../lib/store';
import { Select, toOpts, type Opt } from './cells';

type ContactDraft = { date: string; contactType: string; notes: string };

export function ContactForm({
  title,
  recipient,
  onSave,
  onCancel,
}: {
  title: string;
  recipient?: { label: string; options: Opt[]; initial?: string; emptyHint: string };
  onSave: (draft: ContactDraft, recipientId: string) => void;
  onCancel: () => void;
}) {
  const { data } = useStore();
  const [person, setPerson] = useState(recipient?.initial ?? '');
  const [initialDate] = useState(todayISO);
  const [date, setDate] = useState(initialDate);
  const [initialType] = useState(() => (recipient ? '' : data.settings.lists.contactType[0] ?? ''));
  const [contactType, setType] = useState(initialType);
  const [notes, setNotes] = useState('');
  const dirty = notes.trim() !== '' || date !== initialDate || contactType !== initialType || person !== (recipient?.initial ?? '');
  const requestCancel = useDiscardGuard(dirty, onCancel, 'contact');
  const noRecipients = recipient?.options.length === 0;
  const canSave = Boolean(date && (!recipient || person));
  const submit = noRecipients ? undefined : { label: 'Save contact', disabled: !canSave };

  return (
    <FormDrawer title={title} onCancel={requestCancel} onSubmit={() => onSave({ date, contactType, notes }, person)} submit={submit}>
      {noRecipients ? (
        <p className="muted">{recipient.emptyHint}</p>
      ) : (
        <div className="drawer-fields">
          {recipient && (
            <label className="field">
              {recipient.label}
              <select data-initial-focus={!person ? '' : undefined} required value={person} onChange={(e) => setPerson(e.target.value)}>
                <option value="">Choose {recipient.label.toLowerCase()}</option>
                {recipient.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          )}
          <div className="drawer-field-pair">
            <label className="field">
              Date
              <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="field">
              Contact type
              <Select className="" value={contactType} options={toOpts(data.settings.lists.contactType)} onCommit={setType} />
            </label>
          </div>
          <label className="field">
            Notes
            <textarea data-initial-focus={!recipient || recipient.initial ? '' : undefined} rows={6} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
        </div>
      )}
    </FormDrawer>
  );
}
