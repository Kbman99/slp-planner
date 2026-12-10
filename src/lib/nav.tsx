import { createContext, useContext } from 'react';

export type PageId =
  | 'dashboard'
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
  go(page: PageId, params?: NavParams, via?: NavVia): void;
}

export const NavCtx = createContext<Nav | null>(null);

export function useNav(): Nav {
  const n = useContext(NavCtx);
  if (!n) throw new Error('useNav outside NavCtx');
  return n;
}
