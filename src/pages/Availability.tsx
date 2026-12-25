import { AlertTriangle, ArrowDown, CalendarPlus, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { overlappingCommitments, timedCommitmentLabel } from '../lib/timedCommitments';
import { AvailabilityBrushes, catColor, catName } from '../components/AvailabilityBrushes';
import { TextInput } from '../components/cells';
import { useDialogs } from '../components/Dialog';
import { EmptyState } from '../components/Mascot';
import { useNav } from '../lib/nav';
import { CalendarViews } from '../components/CalendarOverview';
import { ARIA_MOD, MOD, Page, useFindShortcut } from '../components/Page';
import { PlanSessionDrawer } from '../components/PlanSessionDrawer';
import {
  applyPaint,
  brushValue,
  RESET_BRUSH,
  type AvailabilityDay as Day,
  type PaintTarget as Target,
} from '../lib/availabilityPaint';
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
  GRID_MIN,
  gradeDay,
  gradeKey,
  gradeRowFor,
  hasAvailabilityInfo,
  hasPaint,
  minOf,
  planConflicts,
  planDays,
  plansOn,
  recurringPlanWarnings,
  slotOf,
  studentDay,
  studentRowFor,
  WEEKDAY_LABEL,
  type Layer,
} from '../lib/schedule';
import { useStore } from '../lib/store';
import { track } from '../lib/telemetry';
import { WEEKDAYS, type AppData, type AvailabilityRow, type PlannedSession, type Student, type Weekday } from '../lib/types';
import './availabilityEditor.css';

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

const NO_GRADE = 'none';

/** Lowercase without accents, so "jose" finds José. */
const fold = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** "3", "3rd" and "kinder" name a grade; a plain word doesn't. */
const isGradeWord = (word: string, grade: string) => !!grade && (gradeKey(word) === gradeKey(grade) || (/^\d/.test(word) && fold(grade).startsWith(word)));

/** What a grade filters by; NO_GRADE when blank. */
const filterKey = (grade: string) => gradeKey(grade) || NO_GRADE;

/** PreK, K, 1st, 2nd …, then anything else by name. */
function gradeOrder(key: string): number {
  return key === 'pk' ? -1 : key === 'k' ? 0 : /^\d+$/.test(key) ? Number(key) : key === NO_GRADE ? 1000 : 999;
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
  const nav = useNav();
  const calDate = validISO(nav.params.date) || todayISO();
  const [brushSaved, setBrush] = useSessionState<string>('brush', cats[0]?.id ?? FREE_SLOT);
  const brush = brushSaved === FREE_SLOT || brushSaved === RESET_BRUSH || catById.has(brushSaved) ? brushSaved : FREE_SLOT;
  const [pickedSaved, setPicked] = useSessionState<string[]>('picked', []);

  // The typed search is never stored: it is usually a student's name.
  const [compare, setCompare] = useState(false);
  const [query, setQuery] = useState('');
  const [gradeSaved, setGradeFilter] = useSessionState<string>('grade', '');
  const [onlyPickedSaved, setOnlyPicked] = useSessionState<boolean>('onlyPicked', false);
  /** What just happened to the picked group, once its bar is gone. */
  const [groupNote, setGroupNote] = useState('');

  const [drawer, setDrawer] = useState<{ plan: PlannedSession; isNew: boolean; fromGroup?: boolean } | null>(null);
  const [stroke, setStroke] = useState<Stroke | null>(null);
  const strokeRef = useRef<Stroke | null>(null);
  // Kept by row, not position, so filtering can't hand the selection to someone else.
  const [focus, setFocus] = useState({ key: '', c: 0 });
  const [anchor, setAnchor] = useState<{ key: string; c: number } | null>(null);
  const moved = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const studentsHead = useRef<HTMLTableRowElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  /** The ticked row and where it was on screen, held there while the bars above the grid grow or shrink. */
  const holdRow = useRef<{ id: string; top: number } | null>(null);
  /** Where focus goes once the control it was on is gone. */
  const nextFocus = useRef<(() => HTMLElement | null | undefined) | null>(null);
  useFindShortcut(searchRef);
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

  // ----- which rows show -----
  const gradeNames = new Map<string, string>();
  for (const g of gradeRows) if (g.grade) gradeNames.set(filterKey(g.grade), gradeTitle(g.grade));
  for (const s of students) {
    const key = filterKey(s.grade);
    if (!gradeNames.has(key)) gradeNames.set(key, s.grade ? gradeTitle(s.grade) : 'No grade set');
  }
  const gradeOptions = [...gradeNames].sort(([a], [b]) => gradeOrder(a) - gradeOrder(b) || a.localeCompare(b));
  const gradeFilter = gradeNames.has(gradeSaved) ? gradeSaved : '';
  const words = fold(query).split(/\s+/).filter((w) => w && w !== 'grade');
  const onlyPicked = onlyPickedSaved && picked.length > 0;
  const filtering = onlyPicked || !!gradeFilter || words.length > 0;
  const shown = (r: GridRow): boolean => {
    if (onlyPicked) return !!r.student && picked.includes(r.student.id);
    const grade = r.student ? r.student.grade : (r.row?.grade ?? '');
    if (gradeFilter && filterKey(grade) !== gradeFilter) return false;
    const text = r.student ? fold(`${r.name} ${r.student.teacher}`) : '';
    return words.every((w) => text.includes(w) || isGradeWord(w, grade));
  };

  // While a stroke is in progress, show it on a draft; one change (and one Undo) lands on release.
  const allRows = buildRows(data);
  const visibleRows = (list: GridRow[]) => list.filter(r => (!compare || r.kind === 'student') && (!filtering || shown(r)));
  const baseRows = visibleRows(allRows);
  const strokeRow = stroke ? baseRows[stroke.r] : undefined;
  const view =
    stroke && strokeRow
      ? applyPaint(data, strokeRow.target, from + Math.min(stroke.anchor, stroke.cur), from + Math.max(stroke.anchor, stroke.cur), brushValue(brush, strokeRow.kind, day), day)
      : data;
  const viewRows = view === data ? allRows : buildRows(view);
  const rows = view === data ? baseRows : visibleRows(viewRows);
  const gradeCount = rows.filter((r) => r.kind === 'grade').length;
  const studentCount = rows.length - gradeCount;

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
  // Everyone picked counts, shown or not.
  const pickedRows = viewRows.filter((r): r is GridRow & { student: Student } => !!r.student && picked.includes(r.student.id));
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
  const clinicianBusyAt = cols.map((i) => [
    ...overlappingCommitments(data, iso, minOf(i), GRID_MIN)
      .map(c => `${timedCommitmentLabel(c)} ${fmtRange(c.start, c.minutes)}`),
    ...dayPlans
      .filter((p) => !p.studentIds.some((id) => pickedSet.has(id)) && slotOf(p.start) <= i && i <= slotOf(p.start + p.minutes - 1))
      .map((p) => `Clinician booked (${names(p.studentIds)}) ${fmtRange(p.start, p.minutes)}`),
  ]);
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
    `Painted ${rowsTouched.length === 1 ? rowsTouched[0]!.name : `${rowsTouched.length} rows`}${day === 'all' ? '' : `, ${WEEKDAY_LABEL[day]}`} ${fmtRange(minOf(a), (b - a + 1) * GRID_MIN)}`;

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
    if (compare || !cell || e.button !== 0 || el.closest('.av-plan')) return;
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
    setFocus({ key: baseRows[r]!.key, c });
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
    const cell = table.current?.querySelector<HTMLElement>('td[data-c][tabindex="0"]');
    const box = scroller.current;
    if (!cell || !box) return;
    cell.focus();
    // Native focus scrolling only sees the scroll container, so it can leave the cell behind the sticky headers.
    const bounds = box.getBoundingClientRect();
    const slot = cell.getBoundingClientRect();
    const left = cell.closest('tr')?.querySelector('.av-pick')?.getBoundingClientRect().right ?? bounds.left;
    const top = table.current?.tHead?.rows[table.current.tHead.rows.length - 1]?.cells[0]?.getBoundingClientRect().bottom ?? bounds.top;
    if (slot.left < left) box.scrollLeft -= left - slot.left;
    else if (slot.right > bounds.left + box.clientWidth) box.scrollLeft += slot.right - bounds.left - box.clientWidth;
    if (slot.top < top) box.scrollTop -= top - slot.top;
    else if (slot.bottom > bounds.top + box.clientHeight) box.scrollTop += slot.bottom - bounds.top - box.clientHeight;
  }, [focus]);

  const rowAt = (key: string) => rows.findIndex((r) => r.key === key);
  const r0 = Math.max(0, rowAt(focus.key));
  const c0 = Math.min(focus.c, n - 1);
  const anchorRow = anchor ? rowAt(anchor.key) : -1;
  const sel = anchor && anchorRow >= 0
    ? { r1: Math.min(anchorRow, r0), r2: Math.max(anchorRow, r0), c1: Math.min(anchor.c, c0), c2: Math.max(anchor.c, c0) }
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
    const at = e.target as HTMLElement;
    if (at.matches('.av-pick input') && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const boxes = pickBoxes();
      boxes[boxes.indexOf(at as HTMLInputElement) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
      return;
    }
    if (!at.matches('td[data-c]')) return;
    const moves: Record<string, [number, number]> = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
    let to: { r: number; c: number } | null = null;
    if (moves[e.key]) to = { r: r0 + moves[e.key]![0], c: c0 + moves[e.key]![1] };
    else if (e.key === 'Home') to = { r: e.ctrlKey ? 0 : r0, c: 0 };
    else if (e.key === 'End') to = { r: e.ctrlKey ? rows.length - 1 : r0, c: n - 1 };
    if (to) {
      e.preventDefault();
      if (!compare && e.shiftKey && !anchor) setAnchor({ key: rows[r0]!.key, c: c0 });
      if (!e.shiftKey) setAnchor(null);
      moved.current = true;
      setFocus({ key: rows[Math.max(0, Math.min(rows.length - 1, to.r))]!.key, c: Math.max(0, Math.min(n - 1, to.c)) });
      return;
    }
    if (compare) return;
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
    if (hasPaint(r) && !(await confirm({ title: `Remove ${title}?`, message: 'This removes the grade schedule. Students in this grade will lose their grade-level availability.', confirmLabel: 'Remove', danger: true }))) return;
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
    if (hasPaint(r) && !(await confirm({ title: `Remove ${r.studentName || 'this row'}?`, message: 'This also removes the times marked for this student.', confirmLabel: 'Remove', danger: true }))) return;
    remove('availability', r.id, `Removed ${r.studentName || 'unmatched row'}`);
  };

  const pickBoxes = () => [...(table.current?.querySelectorAll<HTMLInputElement>('.av-pick input') ?? [])];

  const changePicks = (next: string[]) => {
    setPicked(next);
    setGroupNote('');
    // Nobody left to show: don't come back to a one-row grid on the next pick.
    if (!next.length) setOnlyPicked(false);
  };

  const togglePick = (box: HTMLInputElement, id: string) => {
    const on = box.checked;
    holdRow.current = { id, top: box.getBoundingClientRect().top };
    if (!on && onlyPicked) {
      const i = pickBoxes().indexOf(box);
      nextFocus.current = () => (picked.length > 1 ? pickBoxes()[Math.min(i, picked.length - 2)] : searchRef.current);
    }
    changePicks(on ? [...picked, id] : picked.filter((x) => x !== id));
    if (on) track('feature', 'availability', 'group_pick');
  };

  const unpickChip = (id: string) => {
    const i = picked.indexOf(id);
    nextFocus.current = () => {
      const left = document.querySelectorAll<HTMLElement>('.av-chips button');
      return left[Math.min(i, left.length - 1)] ?? searchRef.current;
    };
    changePicks(picked.filter((x) => x !== id));
  };

  const clearPicks = () => {
    nextFocus.current = () => searchRef.current;
    changePicks([]);
  };

  // Picking is done by going down the list, so a taller bar above must not slide another student under the pointer.
  useLayoutEffect(() => {
    const focusOn = nextFocus.current;
    nextFocus.current = null;
    focusOn?.()?.focus({ preventScroll: true });
    const hold = holdRow.current;
    holdRow.current = null;
    const box = scroller.current;
    const row = hold && pickBoxes().find((b) => b.dataset.student === hold.id)?.closest('tr');
    if (!hold || !box || !row) return;
    box.scrollTop += row.querySelector('.av-pick input')!.getBoundingClientRect().top - hold.top;
    const hidden = headBottom() - row.getBoundingClientRect().top;
    if (hidden > 0) box.scrollTop -= hidden;
  });

  // ----- filters -----
  /** Bottom of the pinned header rows. */
  const headBottom = () => table.current!.tHead!.rows[table.current!.tHead!.rows.length - 1]!.cells[0]!.getBoundingClientRect().bottom;

  /** Search and grade narrow the whole caseload, so either one leaves the picked-only view. */
  const filterBy = (next: { query?: string; grade?: string }) => {
    if (next.query !== undefined) setQuery(next.query);
    if (next.grade !== undefined) setGradeFilter(next.grade);
    setOnlyPicked(false);
    setGroupNote('');
    setAnchor(null);
    if (scroller.current) scroller.current.scrollTop = 0;
  };
  const toggleOnlyPicked = () => {
    filterBy({ query: '', grade: '' });
    setOnlyPicked(!onlyPicked);
  };

  const showAll = () => {
    nextFocus.current = () => searchRef.current;
    filterBy({ query: '', grade: '' });
  };

  const goToStudents = () => {
    const box = scroller.current;
    const head = studentsHead.current;
    if (!box || !head) return;
    box.scrollTop += head.getBoundingClientRect().top - headBottom();
    box.scrollIntoView({ block: 'nearest' });
    pickBoxes()[0]?.focus({ preventScroll: true });
  };

  // ----- planned sessions -----
  const schoolDay = data.settings.schoolDay ?? DEFAULT_SCHOOL_DAY;
  const openPlan = (prefill: Partial<PlannedSession> = {}, fromGroup = false) => {
    const plan = { ...newPlannedSession(), date: iso || nextSchoolDay(), weekdays: day === 'all' ? [] : [day], start: Math.max(9 * 60, schoolDay.start), ...prefill };
    setDrawer({ plan, isNew: true, fromGroup });
  };
  const planFromGroup = () => {
    const first = iso && freeRanges
      .map(([a, b]) => ({ start: Math.max(minOf(a), schoolDay.start), end: Math.min(minOf(b), schoolDay.end) }))
      .find(({ start, end }) => end - start >= 30);
    openPlan({ studentIds: picked, ...(first ? { start: first.start } : {}) }, true);
  };
  const editPlan = (plan: PlannedSession) => {
    const original = data.plannedSessions.find((p) => p.id === plan.id) ?? plan;
    setDrawer({ plan: original, isNew: false });
  };
  const savePlan = (plan: PlannedSession, isNew: boolean, fromGroup = false) => {
    if (isNew) add('plannedSessions', plan);
    else patch('plannedSessions', plan.id, plan);
    track('feature', 'plan_session', isNew ? 'add' : 'edit');
    // The picked group is planned: start fresh. Any other plan leaves the picks for later.
    if (fromGroup) {
      clearPicks();
      const when = plan.everyWeeks > 0 ? planDays(plan).map((wd) => WEEKDAY_LABEL[wd]).join(', ') : fmtDowMD(plan.date);
      setGroupNote(`Group planned for ${when} ${fmtRange(plan.start, plan.minutes)}. Picks cleared.`);
    }
    setDrawer(null);
  };
  const deletePlan = async (plan: PlannedSession) => {
    if (!(await confirm({ title: 'Delete this planned session?', message: 'This removes the plan from the schedule and Sessions.', confirmLabel: 'Delete', danger: true }))) return;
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
    () => new Map(plans.map((p) => [p.id,
      p.everyWeeks > 0
        ? recurringPlanWarnings(named, p, now)
        : planDays(p).flatMap((wd) => conflictLines(named, planConflicts(named, p, wd, p.date))),
    ])),
    [named, now, plans],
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
  const minWidth = `calc(var(--av-label) + var(--av-pick) + 7px * ${n})`;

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
      // Adjacent slots form one block until the category or its source changes.
      const connects = (j: number) => r.eff[j] === r.eff[i] && r.src[j] === r.src[i];
      const first = cat && (c === 0 || !connects(i - 1));
      const last = cat && (c === n - 1 || !connects(i + 1));
      let runLen = 0;
      if (first) while (c + runLen < n && connects(i + runLen)) runLen++;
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
          className={`av-cell${cat ? ' busy' : ''}${first ? ' begins' : ''}${last ? ' ends' : ''}${cat && !own ? ' inherited' : ''}${marked ? ' own' : ''}${r.ownFree[i] ? ' own-free' : ''}${minOf(i) % 60 === 0 ? ' hr' : minOf(i) % 15 ? ' sub' : ''}${inSel ? ' sel' : ''}`}
          style={cat ? ({ '--cat': catColor(cat) } as CSSProperties) : undefined}
        >
          {runLen * GRID_MIN >= 30 && (
            <span className="av-run" style={{ width: `calc(100% * ${runLen})` }} aria-hidden>
              {what === 'Core instruction' && runLen * GRID_MIN <= 45 ? 'Core' : what}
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
                style={{ left: `calc(100% * ${(p.start - minOf(i)) / GRID_MIN})`, width: `calc(100% * ${Math.min(p.minutes, minOf(to) - p.start) / GRID_MIN})` }}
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

  const section = (label: string, ref?: RefObject<HTMLTableRowElement | null>) => (
    <tr className="av-section" ref={ref}>
      <th scope="colgroup" colSpan={n + 2}>
        <span>{label}</span>
      </th>
    </tr>
  );

  return (
    <Page
      title="Availability"
      actions={
        <>
          <CalendarViews active="availability" date={calDate} studentId={nav.params.studentId} />
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => openPlan()}
          >
            <CalendarPlus size={17} strokeWidth={2.2} aria-hidden /> Plan session
          </button>
        </>
      }
    >
      <div className="tempo-availability-tools">
        <div className="seg av-mode" role="group" aria-label="Availability task">
          {[false, true].map(group => (
            <button key={String(group)} type="button" className={compare === group ? 'on' : undefined}
              aria-pressed={compare === group} onClick={() => {
                if (compare === group) return;
                endStroke(false);
                setAnchor(null);
                setCompare(group);
                if (scroller.current) scroller.current.scrollTop = 0;
              }}>
              {group ? 'Find a group time' : 'Edit schedules'}
            </button>
          ))}
        </div>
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
                setGroupNote('');
                track('feature', 'availability', 'day');
              }}
            >
              {d === 'all' ? 'Every day' : WEEKDAY_LABEL[d]}
              {d !== 'all' && changedDays.has(d) && <span className="av-day-dot" aria-label="(has changes)" />}
            </button>
          ))}
        </div>
      </div>
      <div className="av-toolbar">
        {!compare && <AvailabilityBrushes brush={brush} onBrush={setBrush} resetLabel={day === 'all' ? 'Use grade' : 'Same as every day'} />}
        <div className="av-filters" data-area="filters">
          <input
            ref={searchRef}
            type="search"
            className="search"
            placeholder={`Find a student… (${MOD}+F)`}
            aria-label="Find a student by name, grade or teacher"
            aria-keyshortcuts={`${ARIA_MOD}+F`}
            title="Enter goes to the first match"
            value={query}
            onChange={(e) => filterBy({ query: e.target.value })}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape' && query) {
                e.preventDefault();
                filterBy({ query: '' });
              } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
                e.preventDefault();
                goToStudents();
              }
            }}
          />
          <select className="filter" aria-label="Filter by grade" value={gradeFilter} onChange={(e) => filterBy({ grade: e.target.value })}>
            <option value="">All grades</option>
            {gradeOptions.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
          {!filtering && gradeCount > 0 && students.length > 0 && (
            <button type="button" className="btn btn-subtle btn-small" onClick={goToStudents}>
              <ArrowDown size={15} strokeWidth={2.2} aria-hidden /> Go to students
            </button>
          )}
          {filtering && !onlyPicked && (
            <button type="button" className="btn btn-subtle btn-small" onClick={showAll}>
              Show all
            </button>
          )}
          <p className="av-filter-note" role="status">
            {groupNote || (filtering && !onlyPicked && <><strong>{studentCount}</strong> of {students.length} students</>)}
          </p>
          <details className="av-layer-help">
            <summary>How schedules work</summary>
            <p><strong>Every day</strong> sets the usual schedule. Use a weekday tab for times that vary.</p>
            <p>Lighter blocks come from the grade or everyday schedule. Switch to Edit schedules to paint exceptions on a student’s row.</p>
            <p>Tick students in the <strong>Group</strong> column, then choose a weekday to see conflicts with sessions already booked on that date. Picks stay while you search or change grade.</p>
          </details>
        </div>
        {compare && !picked.length && (
          <p className="av-compare-help">Pick students in the Group column to see shared openings. Choose a weekday to include bookings.</p>
        )}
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
                      <strong>{fmtRange(minOf(a), (b - a) * GRID_MIN)}</strong>
                    </span>
                  ))}
                </>
              ) : (
                'no time when all are free'
              )}
              {schoolOpen && !groupUnconfirmed && day !== 'all' && ` on ${fmtDowMD(iso)}`}
            </p>
            {(picked.length > 1 || onlyPicked) && (
              <button type="button" className={`btn btn-small${onlyPicked ? ' is-active-filter' : ''}`} aria-pressed={onlyPicked} onClick={toggleOnlyPicked}>
                Show only picked
              </button>
            )}
            <button type="button" className="btn btn-quiet btn-small" onClick={planFromGroup}>
              <CalendarPlus size={15} strokeWidth={2.2} aria-hidden /> {day === 'all' ? 'Check dates' : 'Plan group session'}
            </button>
            <button type="button" className="btn btn-subtle btn-small" onClick={clearPicks}>
              Clear
            </button>
            <ul className="ls-chips av-chips" aria-label="Picked students">
              {picked.map((id) => {
                const s = students.find((x) => x.id === id)!;
                const name = listShortName(data, s);
                const limit = groupLimits.get(id);
                return (
                  <li key={id} className={`ls-chip${limit ? ' warn' : ''}`}>
                    {limit && <AlertTriangle size={13} strokeWidth={2.4} aria-hidden />}
                    <span>
                      {name}
                      {limit && ` · ${limit}`}
                    </span>
                    <button type="button" className="ls-chip-x" aria-label={`Unpick ${listName(data, s)}`} title="Unpick" onClick={() => unpickChip(id)}>
                      <X size={14} strokeWidth={2.4} aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      <div ref={scroller} className="av-scroll" data-area="grid">
        <table
          ref={table}
          className={compare ? 'av-grid is-comparing' : 'av-grid'}
          aria-readonly={compare}
          role="grid"
          aria-label={`Schedule, ${dayName}`}
          style={{ width: '100%', minWidth }}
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
                  {h.span * GRID_MIN >= 30 ? h.label : ''}
                </th>
              ))}
            </tr>
            <tr className="av-ticks" aria-hidden>
              <th className="av-label" />
              <th className="av-pick" />
              {cols.map((i) => <th key={i} className={minOf(i) % 60 === 0 ? 'hr' : minOf(i) % 15 ? 'sub' : undefined} />)}
            </tr>
            {picked.length > 0 && (
              <tr className="av-open">
                <th scope="row" className="av-label">
                  Open for all {picked.length}
                </th>
                <th className="av-pick">
                  <button type="button" className="icon-btn" aria-label="Clear picked students" title="Clear" onClick={clearPicks}>
                    <X size={15} strokeWidth={2.2} aria-hidden />
                  </button>
                </th>
                {cols.map((i, c) => {
                  // One count per stretch of 5-minute slots that read the same, drawn across the stretch.
                  const countKey = (k: number) => (busyAt[k]!.length ? `b${busyAt[k]!.length}` : clinicianBusyAt[k]!.length ? 'c' : '');
                  const key = countKey(c);
                  let span = 0;
                  if (key && (c === 0 || countKey(c - 1) !== key)) while (c + span < n && countKey(c + span) === key) span++;
                  const busy = busyAt[c]!;
                  const clinBusy = clinicianBusyAt[c]!;
                  const free = picked.length - busy.length;
                  const allFree = schoolOpen && !busy.length && !clinBusy.length;
                  const opening = allFree && freeRanges.find(([a]) => a === i);
                  const length = opening ? opening[1] - opening[0] : 0;
                  const reasons = [...busy, ...clinBusy];
                  const tip = `${fmtClock(minOf(i))} · ${
                    !schoolOpen ? 'No school' : allFree
                      ? 'everyone and clinician are free'
                      : busy.length
                        ? `free for ${free} of ${picked.length}\n${reasons.join('\n')}`
                        : `clinician booked\n${clinBusy.join('\n')}`
                  }`;
                  return (
                    <td key={i} className={`${allFree ? 'all' : ''}${minOf(i) % 60 === 0 ? ' hr' : minOf(i) % 15 ? ' sub' : ''}`} title={tip} aria-label={tip}>
                      {opening && length * GRID_MIN >= 15 && (
                        <span className="av-opening" style={{ width: `calc(100% * ${length})` }} aria-hidden>
                          {fmtClock(minOf(i))}
                        </span>
                      )}
                      {span * GRID_MIN >= 15 && (
                        <span className="av-count" style={{ width: `calc(100% * ${span})` }} aria-hidden>
                          {busy.length ? (picked.length < 10 ? `${free}/${picked.length}` : free) : '·'}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            )}
          </thead>

          <tbody>
            {!compare && (!filtering || gradeCount > 0) && section('Grade schedules')}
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
            {!filtering && !compare && (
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
            )}

            {section(onlyPicked ? 'Picked students' : 'Students', studentsHead)}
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
                    {r.row && !compare && (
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
                    <input type="checkbox" checked={on} aria-label={`Pick ${r.name} for a group`} data-student={s.id} onChange={(e) => togglePick(e.target, s.id)} />
                  </td>
                  {slotCells(r, ri)}
                </tr>
              );
            })}
            {students.length > 0 && !studentCount && (
              <tr>
                <td colSpan={n + 2} className="av-empty">
                  <p>No students match.</p>
                </td>
              </tr>
            )}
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
      {drawer && (
        <PlanSessionDrawer
          data={named}
          initial={drawer.plan}
          isNew={drawer.isNew}
          onSave={(p) => savePlan(p, drawer.isNew, drawer.fromGroup)}
          onDelete={drawer.isNew ? undefined : () => void deletePlan(drawer.plan)}
          onCancel={() => setDrawer(null)}
        />
      )}
    </Page>
  );
}

function GradeName({ value, focus, onCommit }: { value: string; focus: boolean; onCommit: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus]);
  return (
    <TextInput
      ref={ref}
      className="av-grade-name"
      ariaLabel="Grade name"
      placeholder="Grade, e.g. 3rd"
      value={value}
      onCommit={(v) => v.trim() !== value && onCommit(v.trim())}
    />
  );
}
