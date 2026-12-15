import { createContext, useContext, useEffect, useState, type Dispatch, type SetStateAction } from 'react';

export type PageId =
  | 'dashboard'
  | 'calendar'
  | 'caseload'
  | 'availability'
  | 'iep'
  | 'caseloadEvals'
  | 'initialEvals'
  | 'dismissals'
  | 'progressReports'
  | 'caregiverLog'
  | 'staffInfo'
  | 'staffLog'
  | 'reports'
  | 'goals'
  | 'tracker'
  | 'sessionLogs'
  | 'logSession'
  | 'billing'
  | 'ageCalc'
  | 'customize'
  | 'settings';

/** Optional page parameters, e.g. caseload { studentId, period } opens that student's snapshot. */
export type NavParams = Record<string, string>;

/** How the user reached a page (for anonymous usage counts). */
export type NavVia = 'start' | 'sidebar' | 'quick_link' | 'tab' | 'link';

export interface Nav {
  page: PageId;
  params: NavParams;
  /** A local view switch updates the navigation highlight without replacing the visit. */
  activeView?: string;
  reportView?: (view: string) => void;
  go(page: PageId, params?: NavParams, via?: NavVia): void;
}

export const NavCtx = createContext<Nav | null>(null);

export function useNav(): Nav {
  const n = useContext(NavCtx);
  if (!n) throw new Error('useNav outside NavCtx');
  return n;
}

/** A page and the params it was opened with. Going to the same params object again returns to that very visit. */
export interface Place {
  page: PageId;
  params: NavParams;
}

/**
 * What one visit to a page leaves behind, so returning to it (closing the session logger, Back on a student's page)
 * picks up where it was. Any other way in is a new visit and starts fresh. Held in memory only, for as long as
 * something can still return to it: a reload, and so the app lock, clears it all.
 */
interface Visit {
  page: PageId | null;
  /** On a student's page: where Back goes. Stepping between students keeps it. */
  origin: Place | null;
  state: Map<string, unknown>;
  /** How far down the page was when it was left; null until then. */
  scroll: number | null;
  /** `data-return-id` of the control to focus on return, best first. */
  focus: string[];
}

const visits = new WeakMap<NavParams, Visit>();

function visitOf(params: NavParams): Visit {
  let visit = visits.get(params);
  if (!visit) visits.set(params, (visit = { page: null, origin: null, state: new Map(), scroll: null, focus: [] }));
  return visit;
}

const isStudentPage = ({ page, params }: Place) => page === 'caseload' && Boolean(params.studentId);

/** The params to open `page` with: the same object when it is a visit being returned to, otherwise a new visit's own copy. */
export function enterVisit(from: Place | null, page: PageId, params: NavParams): NavParams {
  if (visits.get(params)?.page === page) return params;
  const own = { ...params };
  const visit = visitOf(own);
  visit.page = page;
  if (from && isStudentPage({ page, params })) {
    if (isStudentPage(from)) visit.origin = visitOf(from.params).origin;
    // Back must not reopen a tour or setup step, or the logger.
    else if (from.page !== 'logSession') visit.origin = from.params.tour || from.params.setup ? { page: from.page, params: {} } : from;
  }
  return own;
}

/** Records how far down a page was, and the control that led away from it. */
export function leaveVisit(params: NavParams, scroll: number, focused: Element | null) {
  const visit = visitOf(params);
  visit.scroll = scroll;
  const id = focused?.closest<HTMLElement>('[data-return-id]')?.dataset.returnId;
  visit.focus = id ? [id] : [];
}

/** Where a visit was left, or null when it is new. */
export function leftAt(params: NavParams): { scroll: number; focus: string[] } | null {
  const visit = visits.get(params);
  return visit && visit.scroll !== null ? { scroll: visit.scroll, focus: visit.focus } : null;
}

/** Where Back on a student's page goes; null means the Caseload. */
export const studentOrigin = (params: NavParams): Place | null => visits.get(params)?.origin ?? null;

/** Returning to a list after stepping through students: focus the one last seen, if the list still has them. */
export function focusOnReturn(params: NavParams, id: string) {
  const visit = visitOf(params);
  visit.focus = [id, ...visit.focus.filter((x) => x !== id)];
}

/** Students in the order a list showed them, for the student page's previous and next; null = the whole caseload. */
const STUDENT_ORDER = 'studentOrder';
export const setStudentOrder = (params: NavParams, ids: string[] | null) => void visitOf(params).state.set(STUDENT_ORDER, ids);
export const studentOrder = (params: NavParams): string[] | null =>
  (visits.get(params)?.state.get(STUDENT_ORDER) as string[] | null | undefined) ?? null;

/** Puts a scrolling box back where it was in this visit; the returned cleanup records where it is. */
export function keepScroll(params: NavParams, key: string, box: HTMLElement): () => void {
  const saved = visitOf(params).state.get(key) as { top: number; left: number } | undefined;
  if (saved) box.scrollTo({ ...saved, behavior: 'instant' });
  return () => void visitOf(params).state.set(key, { top: box.scrollTop, left: box.scrollLeft });
}

/** useState that survives leaving the page and returning to the same visit. Without a key (or a Nav) it is plain state. */
export function useVisitState<T>(key: string | undefined, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const params = useContext(NavCtx)?.params;
  const [value, setValue] = useState<T>(() => {
    const saved = params && key !== undefined ? visits.get(params)?.state : undefined;
    if (saved?.has(key!)) return saved.get(key!) as T;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  useEffect(() => {
    if (params && key !== undefined) visitOf(params).state.set(key, value);
  }, [params, key, value]);
  return [value, setValue];
}
