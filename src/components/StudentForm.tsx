import { DueDate } from './DueDate';
import { cycleMark } from '../lib/dueMarks';
import { useState, type ReactNode } from 'react';
import { fmtDate, todayISO } from '../lib/dates';
import { speechOnlyFields } from '../lib/caseManager';
import { uid } from '../lib/defaults';
import { isTransfer, transferIepDue, transferIepEstimated } from '../lib/evals';
import { calendarNote } from '../lib/schoolDays';
import { useStore } from '../lib/store';
import { HOW_ADDED_OPTIONS, type Caregiver, type Student } from '../lib/types';
import { FormDrawer } from './FormDrawer';
import { useDiscardGuard } from './discardGuard';
import { MultiSelect } from './cells';

/** Parse an in-progress decimal string (`""`, `"1."`, `"1.5"`, `".5"`), returning null to reject invalid input. */
export function parseDecimalInput(raw: string): { text: string; value: number | null } | null {
  const t = raw.trim();
  if (!/^\d*\.?\d*$/.test(t)) return null;
  if (t === '' || t === '.') return { text: raw, value: null };
  const n = Number(t);
  return Number.isFinite(n) ? { text: raw, value: n } : null;
}

/** Right-side drawer form for one caseload student; changes apply on Save, and dirty drafts confirm before discarding. */
export function StudentForm({
  student,
  isNew = false,
  focusFrequency = false,
  onSave,
  onCancel,
  onDelete,
}: {
  student: Student;
  isNew?: boolean;
  focusFrequency?: boolean;
  onSave: (s: Student) => void;
  onCancel: () => void;
  /** Shown as "Delete student" when given. */
  onDelete?: () => void;
}) {
  const { data, add } = useStore();
  const l = data.settings.lists;
  const selfName = data.settings.userName.trim() || 'Me';
  const [d, setD] = useState<Student>(student);
  const [numText, setNumText] = useState<Record<'serviceMinutes' | 'sessionsPerPeriod', string>>({
    serviceMinutes: student.serviceMinutes == null ? '' : String(student.serviceMinutes),
    sessionsPerPeriod: student.sessionsPerPeriod == null ? '' : String(student.sessionsPerPeriod),
  });
  const set = (p: Partial<Student>) => setD((x) => ({ ...x, ...p }));
  const setCg = (which: 'caregiver1' | 'caregiver2', p: Partial<Caregiver>) =>
    setD((x) => ({ ...x, [which]: { ...x[which], ...p } }));

  const transferDue = transferIepDue(d, data.settings);
  const transferNote = calendarNote(data.settings.tracker, d.transferVerified ?? '', transferDue);
  const named = Boolean(d.firstName.trim() || d.lastName.trim());
  const dirty = JSON.stringify(d) !== JSON.stringify(student);

  const handleSave = () => {
    if (!named) return;
    const next = { ...d, ...speechOnlyFields(d, d.speechOnly, selfName) };
    if (!next.speechOnly) {
      const cmName = next.caseManager.trim();
      if (cmName) {
        const match = data.staff.find((st) => st.name.trim().toLowerCase() === cmName.toLowerCase());
        if (match) {
          next.caseManager = match.name;
          next.caseManagerStaffId = match.id;
        } else {
          // Auto-add new case manager to Staff Contact Info.
          const newId = uid();
          add('staff', { id: newId, name: cmName, position: 'Case manager', room: '', ext: '', email: '' });
          next.caseManager = cmName;
          next.caseManagerStaffId = newId;
        }
      } else {
        next.caseManagerStaffId = '';
      }
    }
    onSave(next);
  };

  const requestCancel = useDiscardGuard(dirty, onCancel, 'student');

  const text = (label: string, key: keyof Student, type = 'text', initialFocus = false) => (
    <Field label={label}>
      <input
        type={type}
        data-initial-focus={initialFocus ? '' : undefined}
        value={String(d[key] ?? '')}
        onChange={(e) => set({ [key]: e.target.value } as Partial<Student>)}
      />
    </Field>
  );
  const select = (label: string, key: keyof Student, options: readonly string[], initialFocus = false) => {
    const v = String(d[key] ?? '');
    return (
      <Field label={label}>
        <select
          data-initial-focus={initialFocus ? '' : undefined}
          value={v}
          onChange={(e) => set({ [key]: e.target.value } as Partial<Student>)}
        >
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
        value={numText[key]}
        onChange={(e) => {
          const parsed = parseDecimalInput(e.target.value);
          if (!parsed) return;
          setNumText((prev) => ({ ...prev, [key]: parsed.text }));
          set({ [key]: parsed.value });
        }}
        onBlur={() => setNumText((prev) => ({ ...prev, [key]: d[key] == null ? '' : String(d[key]) }))}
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
        <input type="text" inputMode="email" value={d[which].email} onChange={(e) => setCg(which, { email: e.target.value })} />
      </Field>
    </fieldset>
  );

  return (
    <FormDrawer
      title={isNew ? 'Add student' : 'Edit student'}
      onCancel={() => void requestCancel()}
      onSubmit={handleSave}
      submit={{ label: isNew ? 'Add student' : 'Save changes', disabled: !named }}
      footerStart={
        onDelete && (
          <button type="button" className="btn btn-danger" onClick={onDelete}>
            Delete student
          </button>
        )
      }
    >
      <div className="sf-drawer-body">
        {!named && <p className="field-hint">Enter a first or last name to save.</p>}
        <section className="sf-drawer-section">
          <h3>Student</h3>
          <div className="sf-grid">
            {text('First name', 'firstName', 'text', !focusFrequency)}
            {text('Last name', 'lastName')}
            {text('ID number', 'idNumber')}
            {text('Date of birth', 'dob', 'date')}
            {select('Grade', 'grade', l.grade)}
            {text('Teacher', 'teacher')}
          </div>
          <Field label="Notes">
            <textarea rows={3} value={d.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </section>

        <section className="sf-drawer-section">
          <h3>Services</h3>
          {focusFrequency && (
            <p className="field-hint">
              Use the frequency in the IEP. The weekly checklist shows Weekly and 3:1 Model only.
            </p>
          )}
          <div className="sf-grid">
            {num('Service minutes', 'serviceMinutes')}
            {select('Per period', 'perPeriod', l.perPeriod, focusFrequency)}
            {num('Sessions per period', 'sessionsPerPeriod')}
            {select('Primary eligibility', 'primaryEligibility', l.eligibility)}
            {select('Secondary eligibility', 'secondaryEligibility', l.eligibility)}
            {d.speechOnly ? (
              <Field label="Case manager">
                <input type="text" value={`${selfName} (Speech only)`} readOnly disabled />
              </Field>
            ) : (
              <Field label="Case manager (staff)">
                <input
                  type="text"
                  list="sf-staff-case-managers"
                  placeholder="Pick or type a name…"
                  value={d.caseManager}
                  onChange={(e) => set({ caseManager: e.target.value })}
                />
                <datalist id="sf-staff-case-managers">
                  {data.staff
                    .filter((st) => st.name.trim())
                    .map((st) => (
                      <option key={st.id} value={st.name} />
                    ))}
                </datalist>
              </Field>
            )}
            {text('Services', 'services')}
            <Field label="Data link">
              <input
                type="text"
                inputMode="url"
                value={d.dataLink}
                onChange={(e) => set({ dataLink: e.target.value })}
              />
            </Field>
          </div>
          {!d.speechOnly && (
            <p className="field-hint">
              The case manager sends ARD notices. New names are added to Staff automatically.
            </p>
          )}
          <div className="field sf-field">
            Goal areas
            <div className="sf-multi">
              <MultiSelect value={d.goalAreas} options={l.goalAreas} onCommit={(goalAreas) => set({ goalAreas })} ariaLabel="Goal areas" placeholder="Choose areas…" />
            </div>
            <span className="field-hint">These areas appear in Reports and fill in areas of concern on new re-evals.</span>
          </div>
          <label className="sf-check">
            <input
              type="checkbox"
              checked={d.speechOnly}
              onChange={(e) => set(speechOnlyFields(d, e.target.checked, selfName))}
            />
            Speech only · You’re the case manager
          </label>
          <div className="sf-enroll-box">
            <label className="sf-check">
              <input
                type="checkbox"
                checked={d.enrolled !== false}
                onChange={(e) => set({ enrolled: e.target.checked })}
              />
              Enrolled and receiving sessions
            </label>
            <div className="sf-grid">
              {text('Enrollment date (optional)', 'enrolledDate', 'date')}
            </div>
            {d.enrolled === false && (
              <p className="field-hint">
                Sessions won’t count as missed while the student is not enrolled. Meetings and evaluations stay on your lists.
                {' '}Know the start date? Check the box and enter that date.
              </p>
            )}
            {d.enrolled !== false && d.enrolledDate && (
              <p className="field-hint">
                {d.enrolledDate > todayISO() ? 'Session tracking starts automatically on that date. ' : ''}Sessions are expected from the first Monday on or after this date.
              </p>
            )}
          </div>
        </section>

        <section className="sf-drawer-section">
          <h3>IEP & dates</h3>
          <div className="sf-grid">
            {select('Meeting type this year', 'meetingType', l.meetingType)}
            <div>{text('Annual IEP due', 'annualDue', 'date')}
              {cycleMark(d, 'annual').target && <DueDate mark={cycleMark(d, 'annual')} both />}</div>
            <div>{text('Triennial IEP due', 'triennialDue', 'date')}
              {cycleMark(d, 'triennial').target && <DueDate mark={cycleMark(d, 'triennial')} both />}</div>
            {text('Date added', 'dateAdded', 'date')}
            {select('How added', 'howAdded', HOW_ADDED_OPTIONS)}
          </div>
          {isTransfer(d) && (
            <div className="sf-enroll-box">
              <div className="sf-grid">
                {text('Eligibility verified', 'transferVerified', 'date')}
                <Field label="Absences since verified">
                  <input
                    inputMode="numeric"
                    value={d.transferAbsences ?? ''}
                    onChange={(e) => {
                      const v = e.target.value.trim();
                      if (/^\d*$/.test(v)) set({ transferAbsences: v === '' ? null : Number(v) });
                    }}
                  />
                </Field>
                {text('IEP adopted or developed', 'transferIepDone', 'date')}
              </div>
              <p className="field-hint">
                {d.transferIepDone ? (
                  'Transfer complete. The deadline is off your lists.'
                ) : transferDue ? (
                  <>
                    IEP due <b>{fmtDate(transferDue)}</b>{transferIepEstimated(d, data.settings) && !transferNote ? ', estimated' : ''}: 20 school days after eligibility was verified
                    {(d.transferAbsences ?? 0) >= 3 ? `, plus ${d.transferAbsences} absences` : ''}. Out-of-state student who
                    needs a new evaluation? Track it in Initial Evals.
                    {transferNote && ` ${transferNote} Add them in Session Tracker.`}
                  </>
                ) : (
                  'Enter the day eligibility was verified to start the 20-school-day IEP deadline.'
                )}
              </p>
            </div>
          )}
        </section>

        <section className="sf-drawer-section">
          <h3>Family & language</h3>
          <div className="sf-grid">{text('Home language', 'homeLanguage')}</div>
          {check('Interpreter needed', 'interpreter')}
          {caregiver('Caregiver 1', 'caregiver1')}
          {caregiver('Caregiver 2', 'caregiver2')}
        </section>
      </div>
    </FormDrawer>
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
