import { useState } from 'react';
import { Check } from 'lucide-react';
import { FormDrawer } from './FormDrawer';
import { useDiscardGuard } from './discardGuard';
import { todayISO } from '../lib/dates';
import { useStore } from '../lib/store';
import type { Opt } from './cells';

type ContactDraft = { date: string; contactType: string; contactTypes: string[]; notes: string };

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
  const [initialTypes] = useState<string[]>(() => (recipient ? [] : data.settings.lists.contactType[0] ? [data.settings.lists.contactType[0]] : []));
  const [contactTypes, setContactTypes] = useState<string[]>(initialTypes);
  const [notes, setNotes] = useState('');
  const dirty =
    notes.trim() !== '' ||
    date !== initialDate ||
    contactTypes.join('|') !== initialTypes.join('|') ||
    person !== (recipient?.initial ?? '');
  const requestCancel = useDiscardGuard(dirty, onCancel, 'contact');
  const noRecipients = recipient?.options.length === 0;
  const canSave = Boolean(date && (!recipient || person));
  const submit = noRecipients ? undefined : { label: 'Save contact', disabled: !canSave };
  const toggleType = (t: string) =>
    setContactTypes((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));

  return (
    <FormDrawer
      title={title}
      onCancel={requestCancel}
      onSubmit={() => onSave({ date, contactType: contactTypes.join(', '), contactTypes, notes }, person)}
      submit={submit}
    >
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
          <label className="field">
            Date
            <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <fieldset className="ce-chips">
            <legend>Contact type</legend>
            <div>
              {data.settings.lists.contactType.map((t) => {
                const on = contactTypes.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    className={`ce-chip${on ? ' on' : ''}`}
                    aria-pressed={on}
                    onClick={() => toggleType(t)}
                  >
                    {on && <Check size={14} strokeWidth={2.6} aria-hidden />}
                    {t}
                  </button>
                );
              })}
            </div>
            <span className="field-hint">Select one or more (e.g. Email, Phone, and DocuSign).</span>
          </fieldset>
          <label className="field">
            Notes
            <textarea data-initial-focus={!recipient || recipient.initial ? '' : undefined} rows={6} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
        </div>
      )}
    </FormDrawer>
  );
}
