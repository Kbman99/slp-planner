import { AlertTriangle, CalendarPlus, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { AvailabilityBrushes, catColor, catName, RESET_BRUSH } from '../components/AvailabilityBrushes';
import { AvailabilityCalendar } from '../components/AvailabilityCalendar';
import { useDialogs } from '../components/Dialog';
import { EmptyState } from '../components/Mascot';
import { Page } from '../components/Page';
import { PlanSessionDrawer } from '../components/PlanSessionDrawer';
import { addDays, fmtDowMD, fmtMD, toISO, today, todayISO, validISO, weekdayMon0 } from '../lib/dates';
import { newPlannedSession, uid } from '../lib/defaults';
import { activeStudents, canHaveSessions, listName, listShortName } from '../lib/people';
import { isSchoolDay } from '../lib/schoolDays';
import {
  blankSlots,
  conflictLines,
  daySlots,
  DEFAULT_SCHOOL_DAY,
  fmtClock,
  fmtRange,
  FREE_SLOT,
  gradeDay,
  gradeRowFor,
  hasAvailabilityInfo,
  minOf,
  planConflicts,
  planDays,
  plansOn,
  recurringPlanWarnings,
  SLOT_MIN,
  slotOf,
  studentDay,
  studentRowFor,
  WEEKDAY_LABEL,
  weekdayOf,
  type Layer,
} from '../lib/schedule';
import { useStore } from '../lib/store';
import { track } from '../lib/telemetry';
import { WEEKDAYS, type AppData, type AvailabilityRow, type PlannedSession, type Student, type Weekday } from '../lib/types';
import './availabilityEditor.css';

type Day = Weekday | 'all';

/** Who a stroke writes to: a grade row, or a student's exception row (its id made up front when it doesn't exist yet). */
type Target = { kind: 'grade'; rowId: string } | { kind: 'student'; rowId: string; studentId: string };

/** One paintable row as shown for the viewed day. */
interface GridRow {
  key: string;
  kind: 'grade' | 'student';
  /** "3rd grade", "Theo Nguyen" */
  name: string;
  row?: AvailabilityRow;
  student?: Student;
  target: Target;
  /** The effective schedule: category id or '' (free), per stored slot. */
  eff: string[];
  /** Where each slot's value comes from. */
  src: (Layer | 'own')[];
  /** The layer being edited says "free" on purpose here. */
  ownFree: boolean[];
}

interface Stroke {
  r: number;
  anchor: number;
  cur: number;
  pointerId: number;
  left: number;
  width: number;
}

const SS = 'slp.availability.';

/** Page state that survives leaving and coming back in this session. */
function useSessionState<T>(key: string, init: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = sessionStorage.getItem(SS + key);
      return raw ? (JSON.parse(raw) as T) : init;
    } catch {
      return init;
    }
  });
  const set = (next: T) => {
    setV(next);
    sessionStorage.setItem(SS + key, JSON.stringify(next));
  };
  return [v, set];
}


function gradeTitle(g: string): string {
  if (/^\d+$/.test(g)) return `Grade ${g}`;
  if (/^\d+(st|nd|rd|th)$/i.test(g)) return `${g} grade`;
  return g || 'Unnamed grade';
}

/** The next date (today or later) falling on `day`. */
function nextDate(day: Weekday): string {
  const want = WEEKDAYS.indexOf(day);
  const t = today();
  for (let k = 0; k < 7; k++) {
    const d = addDays(t, k);
    if (weekdayMon0(d) === want) return toISO(d);
  }
  return todayISO();
}

/** Today, or the next Monday on a weekend. */
function nextSchoolDay(): string {
  const t = today();
  const wd = weekdayMon0(t);
  return toISO(wd > 4 ? addDays(t, 7 - wd) : t);
}

const hasPaint = (r: AvailabilityRow) => r.slots.some(Boolean) || Object.values(r.days).some((s) => s?.some(Boolean));

/** Write `value` into slots [from, to] of the target's layer for `day`. Returns `d` itself when nothing changes. */
function applyPaint(d: AppData, target: Target, from: number, to: number, value: string, day: Day): AppData {
  const existing = d.availability.find((r) => r.id === target.rowId);
  if (!existing && (target.kind !== 'student' || value === '')) return d;
  const row: AvailabilityRow = existing ?? { id: target.rowId, kind: 'student', grade: '', studentId: target.kind === 'student' ? target.studentId : '', slots: blankSlots(), days: {} };
  const layer = (day === 'all' ? row.slots : row.days[day]) ?? blankSlots();
  const next = blankSlots().map((_, i) => layer[i] ?? '');
  let changed = false;
  for (let i = from; i <= to; i++) {
    if (next[i] === value) continue;
    next[i] = value;
    changed = true;
  }
  if (!changed) return d;
  let updated: AvailabilityRow;
  if (day === 'all') updated = { ...row, slots: next };
  else {
    const days = { ...row.days };
    if (next.some(Boolean)) days[day] = next;
    else delete days[day];
    updated = { ...row, days };
  }
  if (!existing) return { ...d, availability: [...d.availability, updated] };
  // A student back to following their grade everywhere keeps no exception row.
  if (updated.kind === 'student' && updated.studentId && !hasPaint(updated))
    return { ...d, availability: d.availability.filter((r) => r !== existing) };
  return { ...d, availability: d.availability.map((r) => (r === existing ? updated : r)) };
}

/** What the active brush writes on a row: Free is '' on a grade's every-day layer (the bottom), else "free on purpose". */
function brushValue(brush: string, kind: GridRow['kind'], day: Day): string {
  if (brush === RESET_BRUSH) return '';
  if (brush === FREE_SLOT) return kind === 'grade' && day === 'all' ? '' : FREE_SLOT;
  return brush;
}

/** Contiguous runs of `true` in `flags`, as [start, end) slot pairs. */
function runs(flags: boolean[], offset: number): [number, number][] {
  const out: [number, number][] = [];
  flags.forEach((f, c) => {
    if (!f) return;
    const last = out[out.length - 1];
    if (last && last[1] === c + offset) last[1]++;
    else out.push([c + offset, c + offset + 1]);
  });
  return out;
}

export default function Availability() {
  const { data, setData, add, patch, remove } = useStore();
  const { confirm } = useDialogs();
  const cats = data.availabilityCategories;
  const catById = useMemo(() => new Map(cats.map((c) => [c.id, c])), [cats]);
  // Category names as shown on this page, for the warning lines.
  const named = useMemo(() => ({ ...data, availabilityCategories: cats.map((c) => ({ ...c, name: catName(c) })) }), [data, cats]);

  const [daySaved, setDay] = useSessionState<Day>('day', 'all');
  const day: Day = daySaved === 'all' || WEEKDAYS.includes(daySaved) ? daySaved : 'all';
  const [viewModeSaved, setViewMode] = useSessionState<'editor' | 'calendar'>('view', 'editor');
  const viewMode: 'editor' | 'calendar' = viewModeSaved === 'calendar' ? 'calendar' : 'editor';
  const [calDate, setCalDate] = useSessionState<string>('calDate', todayISO());
  const [brushSaved, setBrush] = useSessionState<string>('brush', cats[0]?.id ?? FREE_SLOT);
  const brush = brushSaved === FREE_SLOT || brushSaved === RESET_BRUSH || catById.has(brushSaved) ? brushSaved : FREE_SLOT;
  const [pickedSaved, setPicked] = useSessionState<string[]>('picked', []);

  const [drawer, setDrawer] = useState<{ plan: PlannedSession; isNew: boolean } | null>(null);
  const [stroke, setStroke] = useState<Stroke | null>(null);
  const strokeRef = useRef<Stroke | null>(null);
  const [focus, setFocus] = useState({ r: 0, c: 0 });
  const [anchor, setAnchor] = useState<{ r: number; c: number } | null>(null);
  const moved = useRef(false);
  const table = useRef<HTMLTableElement>(null);
  const [freshGrade, setFreshGrade] = useState('');

  const { from, to } = daySlots(data);
  const n = to - from;
  const cols = Array.from({ length: n }, (_, c) => from + c);
  const iso = day === 'all' ? '' : nextDate(day);
  const dayName = day === 'all' ? 'every day' : WEEKDAY_LABEL[day];

  const students = activeStudents(data);
  const picked = pickedSaved.filter((id) => students.some((s) => s.id === id));
  const gradeRows = data.availability.filter((r) => r.kind === 'grade');
  const orphans = data.availability.filter((r) => r.kind === 'student' && !r.studentId);

  const buildRows = (d: AppData): GridRow[] => {
    const out: GridRow[] = gradeRows.map((g) => {
      const row = d.availability.find((r) => r.id === g.id) ?? g;
      const eff = gradeDay(row, day);
      const own = day === 'all' ? row.slots : (row.days[day] ?? blankSlots());
      return {
        key: `g:${g.id}`,
        kind: 'grade',
        name: gradeTitle(g.grade),
        row,
        target: { kind: 'grade', rowId: g.id },
        eff,
        src: eff.map((_, i) => (day === 'all' || own[i] ? 'own' : eff[i] ? 'grade' : '')),
        ownFree: own.map((v) => day !== 'all' && v === FREE_SLOT),
      };
    });
    for (const s of students) {
      const row = studentRowFor(d.availability, s.id);
      const { slots, from: layers } = studentDay(d, s, day);
      const own = day === 'all' ? row?.slots : row?.days[day];
      const mine: Layer = day === 'all' ? 'student' : 'studentDay';
      out.push({
        key: `s:${s.id}`,
        kind: 'student',
        name: listName(d, s),
        row,
        student: s,
        target: { kind: 'student', rowId: row?.id ?? `new-${s.id}`, studentId: s.id },
        eff: slots,
        src: layers.map((l) => (l === mine ? 'own' : l)),
        ownFree: slots.map((_, i) => own?.[i] === FREE_SLOT),
      });
    }
    return out;
  };

  // While a stroke is in progress, show it on a draft; one change (and one Undo) lands on release.
  const baseRows = buildRows(data);
  const strokeRow = stroke ? baseRows[stroke.r] : undefined;
  const view =
    stroke && strokeRow
      ? applyPaint(data, strokeRow.target, from + Math.min(stroke.anchor, stroke.cur), from + Math.max(stroke.anchor, stroke.cur), brushValue(brush, strokeRow.kind, day), day)
      : data;
  const rows = view === data ? baseRows : buildRows(view);
  const gradeCount = gradeRows.length;

  // Overlay bookings for the date shown in the grid, while painted layers remain weekday templates.
  const now = todayISO();
  const schoolOpen = day === 'all' || isSchoolDay(data.settings.tracker, iso);
  const dayPlans = day === 'all' ? [] : plansOn(data, iso);
  const planWarn = day === 'all' ? new Map<string, string[]>() : new Map(
    dayPlans.map((p) => [p.id, conflictLines(named, planConflicts(data, p, day, iso))]),
  );

  const names = (ids: string[]) =>
    ids.map((id) => data.students.find((s) => s.id === id)).map((s) => (s ? listShortName(data, s) : 'Unknown student')).join(', ');

  // ----- group finder -----
  const pickedRows = rows.filter((r): r is GridRow & { student: Student } => !!r.student && picked.includes(r.student.id));
  const pickedSet = new Set(picked);
  const groupLimits = new Map(pickedRows.map(({ student: s }) => [
    s.id,
    iso && !canHaveSessions(s, iso) ? 'Not enrolled on this date' : !hasAvailabilityInfo(view, s) ? 'Schedule not set up' : '',
  ]));
  const groupUnconfirmed = Array.from(groupLimits.values()).some(Boolean);
  const busyAt = cols.map((i) =>
    pickedRows.flatMap((r) => {
      const s = r.student;
      const why: string[] = [];
      const limit = groupLimits.get(s.id);
      if (limit) why.push(limit);
      const categoryId = r.eff[i];
      if (categoryId) {
        const category = catById.get(categoryId);
        why.push(category ? catName(category) : 'Busy');
      }
      for (const p of dayPlans)
        if (p.studentIds.includes(s.id) && slotOf(p.start) <= i && i <= slotOf(p.start + p.minutes - 1)) why.push(`Planned ${fmtRange(p.start, p.minutes)}`);
      return why.length ? [`${listShortName(data, s)}: ${why.join(', ')}`] : [];
    }),
  );
  const clinicianBusyAt = cols.map((i) =>
    dayPlans
      .filter((p) => !p.studentIds.some((id) => pickedSet.has(id)) && slotOf(p.start) <= i && i <= slotOf(p.start + p.minutes - 1))
      .map((p) => `Clinician booked (${names(p.studentIds)}) ${fmtRange(p.start, p.minutes)}`),
  );
  const freeRanges = picked.length && schoolOpen ? runs(cols.map((_, c) => !busyAt[c]!.length && !clinicianBusyAt[c]!.length), from) : [];

  // ----- painting -----
  const write = (targets: { row: GridRow; a: number; b: number }[], value: (row: GridRow) => string, label: string) => {
    const fn = (d: AppData) => targets.reduce((acc, t) => applyPaint(acc, materialize(t.row.target), t.a, t.b, value(t.row), day), d);
    if (fn(data) === data) return;
    setData(fn, label);
  };
  /** Exception rows are created with a real id when they are first written. */
  const ids = useRef(new Map<string, string>());
  const materialize = (t: Target): Target => {
    if (t.kind !== 'student' || !t.rowId.startsWith('new-')) return t;
    if (!ids.current.has(t.studentId)) ids.current.set(t.studentId, uid());
    return { ...t, rowId: ids.current.get(t.studentId)! };
  };

  const strokeLabel = (rowsTouched: GridRow[], a: number, b: number) =>
    `Painted ${rowsTouched.length === 1 ? rowsTouched[0]!.name : `${rowsTouched.length} rows`}${day === 'all' ? '' : `, ${WEEKDAY_LABEL[day]}`} ${fmtRange(minOf(a), (b - a + 1) * SLOT_MIN)}`;

  const endStroke = (commit: boolean) => {
    const s = strokeRef.current;
    strokeRef.current = null;
    setStroke(null);
    const row = s && baseRows[s.r];
    if (!s || !row || !commit) return;
    const a = from + Math.min(s.anchor, s.cur);
    const b = from + Math.max(s.anchor, s.cur);
    write([{ row, a, b }], (r) => brushValue(brush, r.kind, day), strokeLabel([row], a, b));
    track('feature', 'availability', 'paint');
  };

  const onPointerDown = (e: PointerEvent<HTMLTableElement>) => {
    const el = e.target as HTMLElement;
    const cell = el.closest<HTMLElement>('td[data-c]');
    if (!cell || e.button !== 0 || el.closest('.av-plan')) return;
    e.preventDefault();
    const r = Number(cell.dataset.r);
    const c = Number(cell.dataset.c);
    const tr = cell.parentElement!;
    const first = tr.querySelector('td[data-c="0"]')!.getBoundingClientRect();
    const last = tr.querySelector(`td[data-c="${n - 1}"]`)!.getBoundingClientRect();
    cell.setPointerCapture(e.pointerId);
    const s = { r, anchor: c, cur: c, pointerId: e.pointerId, left: first.left, width: (last.right - first.left) / n };
    strokeRef.current = s;
    setStroke(s);
    setFocus({ r, c });
    setAnchor(null);
    cell.focus({ preventScroll: true });
  };

  const onPointerMove = (e: PointerEvent<HTMLTableElement>) => {
    const s = strokeRef.current;
    if (!s || e.pointerId !== s.pointerId) return;
    // Released outside the window: finish the stroke.
    if (!(e.buttons & 1)) return endStroke(true);
    const c = Math.min(n - 1, Math.max(0, Math.floor((e.clientX - s.left) / s.width)));
    if (c === s.cur) return;
    const next = { ...s, cur: c };
    strokeRef.current = next;
    setStroke(next);
  };

  // ----- keyboard -----
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    table.current?.querySelector<HTMLElement>(`td[data-r="${focus.r}"][data-c="${focus.c}"]`)?.focus();
  }, [focus]);

  const r0 = rows.length ? Math.min(focus.r, rows.length - 1) : 0;
  const c0 = Math.min(focus.c, n - 1);
  const sel = anchor
    ? { r1: Math.min(anchor.r, r0), r2: Math.max(anchor.r, r0), c1: Math.min(anchor.c, c0), c2: Math.max(anchor.c, c0) }
    : { r1: r0, r2: r0, c1: c0, c2: c0 };

  const paintSelection = (erase: boolean) => {
    const touched = rows.slice(sel.r1, sel.r2 + 1);
    const a = from + sel.c1;
    const b = from + sel.c2;
    write(
      touched.map((row) => ({ row, a, b })),
      (r) => (erase ? '' : brushValue(brush, r.kind, day)),
      strokeLabel(touched, a, b),
    );
    track('feature', 'availability', 'paint_key');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTableElement>) => {
    if (!(e.target as HTMLElement).matches('td[data-c]')) return;
    const moves: Record<string, [number, number]> = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
    let to: { r: number; c: number } | null = null;
    if (moves[e.key]) to = { r: r0 + moves[e.key]![0], c: c0 + moves[e.key]![1] };
    else if (e.key === 'Home') to = { r: e.ctrlKey ? 0 : r0, c: 0 };
    else if (e.key === 'End') to = { r: e.ctrlKey ? rows.length - 1 : r0, c: n - 1 };
    if (to) {
      e.preventDefault();
      if (e.shiftKey && !anchor) setAnchor({ r: r0, c: c0 });
      if (!e.shiftKey) setAnchor(null);
      moved.current = true;
      setFocus({ r: Math.max(0, Math.min(rows.length - 1, to.r)), c: Math.max(0, Math.min(n - 1, to.c)) });
      return;
    }
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      paintSelection(false);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      paintSelection(true);
    } else if (e.key === 'Escape' && anchor) setAnchor(null);
  };

  // ----- rows -----
  const addGrade = () => {
    const id = uid();
    setData((d) => ({ ...d, availability: [...d.availability, { id, kind: 'grade', grade: '', studentId: '', slots: blankSlots(), days: {} }] }));
    setFreshGrade(id);
  };

  const removeGrade = async (r: AvailabilityRow) => {
    const title = gradeTitle(r.grade);
    if (hasPaint(r) && !(await confirm({ title: `Remove ${title}?`, message: 'Its painted times are removed too. Its students will show no grade times.', confirmLabel: 'Remove', danger: true }))) return;
    remove('availability', r.id, `Removed ${title}`);
  };

  const useGrade = (row: AvailabilityRow, s: Student) => remove('availability', row.id, `${listName(data, s)} back to grade times`);

  const linkOrphan = (r: AvailabilityRow, studentId: string) => {
    const s = students.find((x) => x.id === studentId);
    if (!s) return;
    setData((d) => {
      // Sheet rows hold the whole day; keep only where it differs from the student's grade.
      const g = gradeDay(gradeRowFor(d.availability, s.grade), 'all');
      const slots = r.slots.map((v, i) => (v === g[i] ? '' : v === '' ? FREE_SLOT : v));
      const linked: AvailabilityRow = { id: r.id, kind: 'student', grade: '', studentId: s.id, slots, days: r.days };
      return {
        ...d,
        availability: hasPaint(linked) ? d.availability.map((x) => (x.id === r.id ? linked : x)) : d.availability.filter((x) => x.id !== r.id),
      };
    }, `Linked ${r.studentName || 'row'} to ${listName(data, s)}`);
  };

  const removeOrphan = async (r: AvailabilityRow) => {
    if (hasPaint(r) && !(await confirm({ title: `Remove ${r.studentName || 'this row'}?`, message: 'Its painted times are removed too.', confirmLabel: 'Remove', danger: true }))) return;
    remove('availability', r.id, `Removed ${r.studentName || 'unmatched row'}`);
  };

  const togglePick = (id: string, on: boolean) => {
    setPicked(on ? [...picked, id] : picked.filter((x) => x !== id));
    if (on) track('feature', 'availability', 'group_pick');
  };

  // ----- planned sessions -----
  const schoolDay = data.settings.schoolDay ?? DEFAULT_SCHOOL_DAY;
  const openPlan = (prefill: Partial<PlannedSession> = {}) => {
    const plan = { ...newPlannedSession(), date: iso || nextSchoolDay(), weekdays: day === 'all' ? [] : [day], start: Math.max(9 * 60, schoolDay.start), ...prefill };
    setDrawer({ plan, isNew: true });
  };
  const planFromGroup = () => {
    const first = iso && freeRanges
      .map(([a, b]) => ({ start: Math.max(minOf(a), schoolDay.start), end: Math.min(minOf(b), schoolDay.end) }))
      .find(({ start, end }) => end - start >= 30);
    openPlan({
      studentIds: picked,
      ...(first ? { start: first.start } : {}),
    });
  };
  const editPlan = (plan: PlannedSession) => {
    const original = data.plannedSessions.find((p) => p.id === plan.id) ?? plan;
    setDrawer({ plan: original, isNew: false });
  };
  const savePlan = (plan: PlannedSession, isNew: boolean) => {
    if (isNew) add('plannedSessions', plan);
    else patch('plannedSessions', plan.id, plan);
    track('feature', 'plan_session', isNew ? 'add' : 'edit');
    setDrawer(null);
  };
  const deletePlan = async (plan: PlannedSession) => {
    if (!(await confirm({ title: 'Delete this planned session?', message: 'It comes off the schedule and Sessions.', confirmLabel: 'Delete', danger: true }))) return;
    remove('plannedSessions', plan.id, 'Deleted planned session');
    setDrawer(null);
  };

  const plans = useMemo(
    () => [...data.plannedSessions].sort(
      (a, b) => WEEKDAYS.indexOf(planDays(a)[0] ?? 'mon') - WEEKDAYS.indexOf(planDays(b)[0] ?? 'mon') || a.start - b.start,
    ),
    [data.plannedSessions],
  );
  const planListWarnings = useMemo(
    () => viewMode === 'calendar' ? new Map<string, string[]>() : new Map(plans.map((p) => [p.id,
      p.everyWeeks > 0
        ? recurringPlanWarnings(named, p, now)
        : planDays(p).flatMap((wd) => conflictLines(named, planConflicts(named, p, wd, p.date))),
    ])),
    [named, now, plans, viewMode],
  );

  // ----- rendering helpers -----
  const changedDays = new Set(WEEKDAYS.filter((wd) => data.availability.some((r) => r.days[wd]?.some(Boolean))));
  const hours: { label: string; span: number }[] = [];
  for (const i of cols) {
    const m = minOf(i);
    const last = hours[hours.length - 1];
    if (m % 60 === 0 || !last) hours.push({ label: m % 60 === 0 ? fmtClock(m) : '', span: 1 });
    else last.span++;
  }
  const tableWidth = `calc(var(--av-label) + var(--av-pick) + var(--slot) * ${n})`;

  const srcText = (r: GridRow, i: number) => {
    const s = r.src[i];
    if (s === 'own') return r.kind === 'student' ? (r.ownFree[i] ? 'free, exception' : 'exception') : day === 'all' ? '' : r.ownFree[i] ? `free on ${WEEKDAY_LABEL[day]}` : `${WEEKDAY_LABEL[day]} change`;
    if (s === 'grade') return r.kind === 'grade' ? 'every day' : 'from grade';
    if (s === 'gradeDay') return `from grade, ${day === 'all' ? '' : WEEKDAY_LABEL[day]}`;
    if (s === 'student') return 'exception, every day';
    return '';
  };

  const slotCells = (r: GridRow, ri: number) => {
    const out = [];
    for (let c = 0; c < n; c++) {
      const i = from + c;
      const cat = catById.get(r.eff[i] ?? '');
      const own = r.src[i] === 'own';
      const marked = own && (r.kind === 'student' || day !== 'all');
      // Name a category inside runs of 3 or more slots.
      let runLen = 0;
      if (cat && r.eff[i - 1] !== r.eff[i] || (cat && c === 0)) while (c + runLen < n && r.eff[i + runLen] === r.eff[i]) runLen++;
      const what = cat ? catName(cat) : 'Free';
      const src = srcText(r, i);
      const label = `${r.name}, ${dayName} ${fmtClock(minOf(i))}, ${what}${src ? ` (${src})` : ''}`;
      const inSel = ri >= sel.r1 && ri <= sel.r2 && c >= sel.c1 && c <= sel.c2 && !!anchor;
      const plansHere = r.student ? dayPlans.filter((p) => p.studentIds.includes(r.student!.id) && slotOf(p.start) === i) : [];
      out.push(
        <td
          key={c}
          role="gridcell"
          data-r={ri}
          data-c={c}
          tabIndex={ri === r0 && c === c0 ? 0 : -1}
          aria-selected={inSel || undefined}
          aria-label={label}
          title={`${fmtClock(minOf(i))} · ${what}${src ? ` · ${src}` : ''}`}
          className={`av-cell${cat ? ' busy' : ''}${cat && !own ? ' inherited' : ''}${marked ? ' own' : ''}${r.ownFree[i] ? ' own-free' : ''}${minOf(i) % 60 === 0 ? ' hr' : ''}${inSel ? ' sel' : ''}`}
          style={cat ? ({ '--cat': catColor(cat) } as CSSProperties) : undefined}
        >
          {runLen >= 3 && (
            <span className="av-run" style={{ width: `calc(var(--slot) * ${runLen})` }} aria-hidden>
              {what}
            </span>
          )}
          {plansHere.map((p) => {
            const warn = planWarn.get(p.id) ?? [];
            return (
              <button
                key={p.id}
                type="button"
                tabIndex={-1}
                className={`av-plan${warn.length ? ' warn' : ''}`}
                style={{ left: `calc(var(--slot) * ${(p.start - minOf(i)) / SLOT_MIN})`, width: `calc(var(--slot) * ${Math.min(p.minutes, minOf(to) - p.start) / SLOT_MIN})` }}
                aria-label={`Planned session ${fmtRange(p.start, p.minutes)} with ${names(p.studentIds)}`}
                aria-describedby={warn.length ? `av-plan-warn-${p.id}` : undefined}
                title={[`Planned ${fmtRange(p.start, p.minutes)}: ${names(p.studentIds)}`, ...warn].join('\n')}
                onClick={() => editPlan(p)}
              >
                {warn.length > 0 && <AlertTriangle size={12} strokeWidth={2.4} aria-hidden />}
                <span>{fmtClock(p.start)}</span>
              </button>
            );
          })}
        </td>,
      );
    }
    return out;
  };

  const section = (label: string) => (
    <tr className="av-section">
      <th scope="colgroup" colSpan={n + 2}>
        <span>{label}</span>
      </th>
    </tr>
  );

  return (
    <Page
      title="Availability"
      subtitle={
        viewMode === 'calendar'
          ? 'See planned sessions, ARDs, evaluations, and deadlines by week.'
          : 'Set grade schedules, add student exceptions, or find a time for a group.'
      }
      actions={
        <>
          <div className="seg" role="group" aria-label="Availability view">
            <button
              type="button"
              className={viewMode === 'editor' ? 'on' : undefined}
              aria-pressed={viewMode === 'editor'}
              onClick={() => {
                setViewMode('editor');
                track('feature', 'availability', 'view_editor');
              }}
            >
              Edit schedules
            </button>
            <button
              type="button"
              className={viewMode === 'calendar' ? 'on' : undefined}
              aria-pressed={viewMode === 'calendar'}
              onClick={() => {
                setViewMode('calendar');
                track('feature', 'availability', 'view_calendar');
              }}
            >
              Calendar
            </button>
          </div>
          {viewMode === 'editor' && (
            <div className="seg av-days" role="group" aria-label="Day">
              {(['all', ...WEEKDAYS] as Day[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={day === d ? 'on' : undefined}
                  aria-pressed={day === d}
                  title={d !== 'all' && changedDays.has(d) ? `${WEEKDAY_LABEL[d]} has changes from every day` : undefined}
                  onClick={() => {
                    setDay(d);
                    setAnchor(null);
                    track('feature', 'availability', 'day');
                  }}
                >
                  {d === 'all' ? 'Every day' : WEEKDAY_LABEL[d]}
                  {d !== 'all' && changedDays.has(d) && <span className="av-day-dot" aria-label="(has changes)" />}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              if (viewMode === 'editor') return openPlan();
              const date = validISO(calDate) || nextSchoolDay();
              const weekday = weekdayOf(date);
              openPlan({ date, weekdays: weekday ? [weekday] : [] });
            }}
          >
            <CalendarPlus size={17} strokeWidth={2.2} aria-hidden /> Plan session
          </button>
        </>
      }
    >
      {viewMode === 'calendar' ? (
        <AvailabilityCalendar
          data={named}
          anchorDate={calDate}
          onAnchorChange={setCalDate}
          onOpenPlan={(dateISO, wd) => openPlan({ date: dateISO, weekdays: [wd] })}
          onEditPlan={editPlan}
        />
      ) : (
      <>
      <div className="av-toolbar">
        <AvailabilityBrushes brush={brush} onBrush={setBrush} resetLabel={day === 'all' ? 'Use grade' : 'Same as every day'} />
        <details className="av-layer-help">
          <summary>How schedules work</summary>
          <p><strong>Every day</strong> sets the usual schedule. Use a weekday tab for times that vary.</p>
          <p>Students follow their grade schedule. Paint a student row only where that student needs a different schedule.</p>
          <p>Tick students in the <strong>Group</strong> column, then choose a weekday to see conflicts with sessions already booked on that date.</p>
        </details>
        {picked.length > 0 && (
          <div className="av-group-bar" data-area="group">
            <p role="status">
              <strong>{picked.length}</strong> picked ·{' '}
              {!schoolOpen ? `no school on ${fmtDowMD(iso)}` : groupUnconfirmed ? 'some students need a schedule or enrollment check' : freeRanges.length ? (
                <>
                  {day === 'all' ? 'open in the usual schedule ' : 'open '}
                  {freeRanges.map(([a, b], k) => (
                    <span key={a}>
                      {k > 0 && ', '}
                      <strong>{fmtRange(minOf(a), (b - a) * SLOT_MIN)}</strong>
                    </span>
                  ))}
                </>
              ) : (
                'no time when all are free'
              )}
              {schoolOpen && !groupUnconfirmed && day !== 'all' && ` on ${fmtDowMD(iso)}`}
            </p>
            <button type="button" className="btn btn-quiet btn-small" onClick={planFromGroup}>
              <CalendarPlus size={15} strokeWidth={2.2} aria-hidden /> {day === 'all' ? 'Check dates' : 'Plan group session'}
            </button>
            <button type="button" className="btn btn-subtle btn-small" onClick={() => setPicked([])}>
              Clear
            </button>
          </div>
        )}
      </div>

      <div className="av-scroll" data-area="grid">
        <table
          ref={table}
          className="av-grid"
          role="grid"
          aria-label={`Schedule, ${dayName}`}
          style={{ width: tableWidth }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => strokeRef.current?.pointerId === e.pointerId && endStroke(true)}
          onPointerCancel={() => endStroke(false)}
          onKeyDown={onKeyDown}
        >
          <colgroup>
            <col className="av-col-label" />
            <col className="av-col-pick" />
            {cols.map((i) => <col key={i} className="av-col-slot" />)}
          </colgroup>
          <thead>
            <tr className="av-hours">
              <th scope="col" className="av-label">
                {day === 'all' ? 'Every day' : `${WEEKDAY_LABEL[day]} · plans for ${fmtMD(iso)}`}
              </th>
              <th scope="col" className="av-pick" title="Pick students to find a time they are all free">
                Group
              </th>
              {hours.map((h, k) => (
                <th key={k} scope="colgroup" colSpan={h.span} className="av-hour">
                  {h.span >= 2 ? h.label : ''}
                </th>
              ))}
            </tr>
            <tr className="av-ticks" aria-hidden>
              <th className="av-label" />
              <th className="av-pick" />
              {cols.map((i) => <th key={i} className={minOf(i) % 60 === 0 ? 'hr' : undefined} />)}
            </tr>
            {picked.length > 0 && (
              <tr className="av-open">
                <th scope="row" className="av-label">
                  Open for all {picked.length}
                </th>
                <th className="av-pick">
                  <button type="button" className="icon-btn" aria-label="Clear picked students" title="Clear" onClick={() => setPicked([])}>
                    <X size={15} strokeWidth={2.2} aria-hidden />
                  </button>
                </th>
                {cols.map((i, c) => {
                  const busy = busyAt[c]!;
                  const clinBusy = clinicianBusyAt[c]!;
                  const free = picked.length - busy.length;
                  const allFree = !busy.length && !clinBusy.length;
                  const reasons = [...busy, ...clinBusy];
                  const tip = `${fmtClock(minOf(i))} · ${
                    allFree
                      ? 'everyone and clinician are free'
                      : busy.length
                        ? `free for ${free} of ${picked.length}\n${reasons.join('\n')}`
                        : `clinician booked\n${clinBusy.join('\n')}`
                  }`;
                  return (
                    <td key={i} className={`${allFree ? 'all' : ''}${minOf(i) % 60 === 0 ? ' hr' : ''}`} title={tip} aria-label={tip}>
                      {busy.length ? (picked.length < 10 ? `${free}/${picked.length}` : free) : clinBusy.length ? '·' : ''}
                    </td>
                  );
                })}
              </tr>
            )}
          </thead>

          <tbody>
            {section('Grades')}
            {rows.slice(0, gradeCount).map((r, ri) => {
              const g = r.row!;
              const count = students.filter((s) => gradeRowFor(data.availability, s.grade)?.id === g.id).length;
              return (
                <tr key={r.key} className="av-row">
                  <th scope="row" className="av-label">
                    <div className="av-label-in">
                      <GradeName value={g.grade} focus={freshGrade === g.id} onCommit={(grade) => patch('availability', g.id, { grade })} />
                      <span className="av-sub">
                        {count} {count === 1 ? 'student' : 'students'}
                      </span>
                    </div>
                    <span className="av-row-actions">
                      <button type="button" className="icon-btn del" aria-label={`Remove ${r.name}`} title="Remove grade" onClick={() => void removeGrade(g)}>
                        <Trash2 size={15} strokeWidth={2.2} aria-hidden />
                      </button>
                    </span>
                  </th>
                  <td className="av-pick" />
                  {slotCells(r, ri)}
                </tr>
              );
            })}
            <tr className="av-add">
              <th scope="row" className="av-label">
                <button type="button" className="btn btn-quiet btn-small" onClick={addGrade}>
                  <Plus size={15} strokeWidth={2.2} aria-hidden /> Add grade
                </button>
              </th>
              <td colSpan={n + 1} className="av-add-note">
                {!gradeCount && 'Add a grade, then paint its lunch, recess and specials.'}
              </td>
            </tr>

            {section('Students')}
            {rows.slice(gradeCount).map((r, k) => {
              const ri = gradeCount + k;
              const s = r.student!;
              const on = picked.includes(s.id);
              const grade = gradeRowFor(data.availability, s.grade);
              return (
                <tr key={r.key} className={`av-row${on ? ' picked' : ''}`}>
                  <th scope="row" className="av-label">
                    <div className="av-label-in">
                      <span className="av-name">{r.name}</span>
                      <span className={`av-sub${s.grade && !grade ? ' warn' : ''}`}>
                        {!s.grade ? 'No grade set' : grade ? `Grade ${s.grade}` : `No grade row for '${s.grade}'`}
                        {s.teacher && ` · ${s.teacher}`}
                      </span>
                    </div>
                    {r.row && (
                      <span className="av-row-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Use grade times for ${r.name}`}
                          title="Use grade times (clear this student's changes)"
                          onClick={() => useGrade(r.row!, s)}
                        >
                          <RotateCcw size={15} strokeWidth={2.2} aria-hidden />
                        </button>
                      </span>
                    )}
                  </th>
                  <td className="av-pick">
                    <input type="checkbox" checked={on} aria-label={`Pick ${r.name} for a group`} onChange={(e) => togglePick(s.id, e.target.checked)} />
                  </td>
                  {slotCells(r, ri)}
                </tr>
              );
            })}
            {!students.length && (
              <tr>
                <td colSpan={n + 2} className="av-empty">
                  <EmptyState title="No students on your caseload yet">
                    Add students on the Caseload page; they show up here with their grade's times.
                  </EmptyState>
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {dayPlans.map((p) =>
          planWarn.get(p.id)?.length ? (
            <span key={p.id} id={`av-plan-warn-${p.id}`} hidden>
              {planWarn.get(p.id)!.join('. ')}
            </span>
          ) : null,
        )}
      </div>

      {orphans.length > 0 && (
        <section className="av-orphans" aria-labelledby="av-orphans-h">
          <h2 id="av-orphans-h" className="av-h2">Not matched to a student</h2>
          <p className="av-note">These rows came from your sheet with a name that isn't on your caseload. Link each to a student or remove it.</p>
          <ul className="av-list">
            {orphans.map((r) => {
              const free = students.filter((s) => !studentRowFor(data.availability, s.id));
              const painted = r.slots.filter((v) => v && v !== FREE_SLOT).length;
              return (
                <li key={r.id} className="av-orphan">
                  <span className="av-name">{r.studentName || 'Unnamed row'}</span>
                  <span className="av-sub">
                    <strong>{painted}</strong> busy {painted === 1 ? 'slot' : 'slots'}
                  </span>
                  <span className="spacer" />
                  <select className="filter" aria-label={`Link ${r.studentName || 'row'} to a student`} value="" onChange={(e) => e.target.value && linkOrphan(r, e.target.value)}>
                    <option value="">Link to a student…</option>
                    {free.map((s) => <option key={s.id} value={s.id}>{listName(data, s)}</option>)}
                  </select>
                  <button type="button" className="icon-btn del" aria-label={`Remove ${r.studentName || 'row'}`} title="Remove row" onClick={() => void removeOrphan(r)}>
                    <Trash2 size={15} strokeWidth={2.2} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="av-plans" data-area="planned" aria-labelledby="av-plans-h">
        <h2 id="av-plans-h" className="av-h2">Planned sessions</h2>
        {plans.length ? (
          <ul className="av-list">
            {plans.map((p) => {
              const days = planDays(p);
              const warn = planListWarnings.get(p.id) ?? [];
              const repeat = p.everyWeeks === 0 ? `Once on ${fmtDowMD(p.date)}` : p.everyWeeks === 1 ? 'Every week' : `Every ${p.everyWeeks} weeks`;
              const past = p.everyWeeks === 0 ? p.date < now : !!p.until && p.until < now;
              return (
                <li key={p.id}>
                  <button type="button" className={`av-plan-row${past ? ' past' : ''}`} onClick={() => setDrawer({ plan: p, isNew: false })}>
                    <span className="av-plan-when">
                      <strong>{days.map((wd) => WEEKDAY_LABEL[wd]).join(', ') || fmtDowMD(p.date)}</strong> {fmtRange(p.start, p.minutes)}
                    </span>
                    <span className="av-plan-who">{names(p.studentIds)}</span>
                    <span className="av-plan-repeat">
                      {repeat}
                      {p.everyWeeks > 0 && (p.until ? ` · until ${fmtMD(p.until)}` : ' · through the school year')}
                    </span>
                    {warn.length > 0 && (
                      <span className="av-plan-warn">
                        {warn.map((w, k) => (
                          <span key={k}>
                            <AlertTriangle size={14} strokeWidth={2.4} aria-hidden /> {w}
                          </span>
                        ))}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState title="No planned sessions yet">
            Tick students in the Group column to see when they're all free, then plan a session there.
          </EmptyState>
        )}
      </section>
      </>
      )}

      {drawer && (
        <PlanSessionDrawer
          data={named}
          initial={drawer.plan}
          isNew={drawer.isNew}
          onSave={(p) => savePlan(p, drawer.isNew)}
          onDelete={drawer.isNew ? undefined : () => void deletePlan(drawer.plan)}
          onCancel={() => setDrawer(null)}
        />
      )}
    </Page>
  );
}

function GradeName({ value, focus, onCommit }: { value: string; focus: boolean; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => setV(value), [value]);
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus]);
  return (
    <input
      ref={ref}
      className="av-grade-name"
      aria-label="Grade name"
      placeholder="Grade, e.g. 3rd"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() !== value && onCommit(v.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setV(value);
      }}
    />
  );
}
