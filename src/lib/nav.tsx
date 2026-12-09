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
  | 'goals'
  | 'tracker'
  | 'sessionLogs'
  | 'billing'
  | 'ageCalc'
  | 'customize'
  | 'settings';

/** Optional page parameters, e.g. caseload { studentId, period } opens that student's snapshot. */
export type NavParams = Record<string, string>;

export interface Nav {
  page: PageId;
  params: NavParams;
  go(page: PageId, params?: NavParams): void;
}

export const NavCtx = createContext<Nav | null>(null);

export function useNav(): Nav {
  const n = useContext(NavCtx);
  if (!n) throw new Error('useNav outside NavCtx');
  return n;
}
