import { useState, type ReactNode } from 'react';
import { useStore } from '../lib/store';
import { HOW_ADDED_OPTIONS, type Caregiver, type Student } from '../lib/types';
import { Card } from './Page';
import { MultiSelect } from './cells';
import { SaveGate } from './SaveGate';

/** Edit form for one caseload student; the same four sections as the student profile. Changes apply on Save. */
export function StudentForm({
  student,
  onSave,
  onCancel,
  onDelete,
}: {
  student: Student;
  onSave: (s: Student) => void;
  onCancel: () => void;
  /** Shown as "Delete student" when given. */
  onDelete?: () => void;
}) {
  const { data } = useStore();
  const l = data.settings.lists;
  const [d, setD] = useState<Student>(student);
  const set = (p: Partial<Student>) => setD((x) => ({ ...x, ...p }));
  const setCg = (which: 'caregiver1' | 'caregiver2', p: Partial<Caregiver>) =>
    setD((x) => ({ ...x, [which]: { ...x[which], ...p } }));

  const text = (label: string, key: keyof Student, type = 'text') => (
    <Field label={label}>
      <input type={type} value={String(d[key] ?? '')} onChange={(e) => set({ [key]: e.target.value } as Partial<Student>)} />
    </Field>
  );
  const select = (label: string, key: keyof Student, options: readonly string[]) => {
    const v = String(d[key] ?? '');
    return (
      <Field label={label}>
        <select value={v} onChange={(e) => set({ [key]: e.target.value } as Partial<Student>)}>
          <option value="" />
          {v && !options.includes(v) && <option value={v}>{v}</option>}
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </Field>
    );
  };
  const num = (label: string, key: 'serviceMinutes' | 'sessionsPerPeriod') => (
    <Field label={label}>
      <input
        inputMode="decimal"
        value={d[key] ?? ''}
        onChange={(e) => {
          const t = e.target.value.trim();
          const n = Number(t);
          if (t === '' || Number.isFinite(n)) set({ [key]: t === '' ? null : n });
        }}
      />
    </Field>
  );
  const check = (label: string, key: 'interpreter' | 'speechOnly') => (
    <label className="sf-check">
      <input type="checkbox" checked={d[key]} onChange={(e) => set({ [key]: e.target.checked })} />
      {label}
    </label>
  );
  const caregiver = (title: string, which: 'caregiver1' | 'caregiver2') => (
    <fieldset className="sf-cg">
      <legend>{title}</legend>
      <Field label="Name">
        <input value={d[which].name} onChange={(e) => setCg(which, { name: e.target.value })} />
      </Field>
      <Field label="Phone">
        <input type="tel" value={d[which].phone} onChange={(e) => setCg(which, { phone: e.target.value })} />
      </Field>
      <Field label="Email">
        <input type="email" value={d[which].email} onChange={(e) => setCg(which, { email: e.target.value })} />
      </Field>
    </fieldset>
  );

  const named = Boolean(d.firstName.trim() || d.lastName.trim());

  return (
    <form
      className="sf"
      onSubmit={(e) => {
        e.preventDefault();
        if (named) onSave(d);
      }}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <Card className="snap-profile">
        <section className="snap-section">
          <h3>Student</h3>
          <div className="sf-grid">
            {text('First name', 'firstName')}
            {text('Last name', 'lastName')}
            {text('ID number', 'idNumber')}
            {text('DOB', 'dob', 'date')}
            {select('Grade', 'grade', l.grade)}
            {text('Teacher', 'teacher')}
          </div>
          <Field label="Notes">
            <textarea rows={3} value={d.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </section>
        <section className="snap-section">
          <h3>IEP & dates</h3>
          <div className="sf-grid">
            {select('Meeting type this year', 'meetingType', l.meetingType)}
            {text('Annual IEP due', 'annualDue', 'date')}
            {text('Triennial IEP due', 'triennialDue', 'date')}
            {text('Date added', 'dateAdded', 'date')}
            {select('How added', 'howAdded', HOW_ADDED_OPTIONS)}
          </div>
        </section>
        <section className="snap-section">
          <h3>Services</h3>
          <div className="sf-grid">
            {num('Service minutes', 'serviceMinutes')}
            {select('Per period', 'perPeriod', l.perPeriod)}
            {num('Sessions per period', 'sessionsPerPeriod')}
            {select('Primary eligibility', 'primaryEligibility', l.eligibility)}
            {select('Secondary eligibility', 'secondaryEligibility', l.eligibility)}
            {text('Case manager', 'caseManager')}
            {text('Services', 'services')}
            {text('Data link', 'dataLink', 'url')}
          </div>
          <div className="field sf-field">
            Goal areas
            <div className="sf-multi">
              <MultiSelect value={d.goalAreas} options={l.goalAreas} onCommit={(goalAreas) => set({ goalAreas })} />
            </div>
          </div>
          {check('Speech only', 'speechOnly')}
        </section>
        <section className="snap-section">
          <h3>Family & language</h3>
          <div className="sf-grid">{text('Home language', 'homeLanguage')}</div>
          {check('Interpreter needed', 'interpreter')}
          {caregiver('Caregiver 1', 'caregiver1')}
          {caregiver('Caregiver 2', 'caregiver2')}
        </section>
      </Card>
      <div className="sf-actions">
        {onDelete && (
          <button type="button" className="btn btn-danger" onClick={onDelete}>
            Delete student
          </button>
        )}
        {!named && <span className="muted">Enter a first or last name to save.</span>}
        <span className="spacer" />
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <SaveGate form="student" missing={named ? null : "name"}>
          <button type="submit" className="btn btn-primary" disabled={!named}>
            Save changes
          </button>
        </SaveGate>
      </div>
    </form>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field sf-field">
      {label}
      {children}
    </label>
  );
}
