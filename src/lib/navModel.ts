import type { PageId } from './nav';

/** Sidebar layout: pinned pages, collapsible groups, and related pages combined into one entry with tabs. */

export const PAGE_META: Record<PageId, { label: string; icon: string }> = {
  dashboard: { label: 'Dashboard', icon: '🌟' },
  caseload: { label: 'Caseload', icon: '👧🏽' },
  goals: { label: 'Goals', icon: '🎯' },
  availability: { label: 'Availability', icon: '🕒' },
  dismissals: { label: 'Dismissals', icon: '👋' },
  iep: { label: 'IEP Meetings', icon: '🗓️' },
  caseloadEvals: { label: 'Caseload Evals', icon: '📋' },
  initialEvals: { label: 'Initial Evals', icon: '🆕' },
  progressReports: { label: 'Progress Reports', icon: '📈' },
  sessionLogs: { label: 'Sessions', icon: '📝' },
  tracker: { label: 'Session Tracker', icon: '✅' },
  billing: { label: 'Billing Log', icon: '💲' },
  caregiverLog: { label: 'Caregiver Contact Log', icon: '📞' },
  staffLog: { label: 'Staff Contact Log', icon: '💬' },
  staffInfo: { label: 'Staff Contact Info', icon: '🏫' },
  ageCalc: { label: 'Age Calculator', icon: '🎂' },
  settings: { label: 'Settings', icon: '⚙️' },
  customize: { label: 'Customize', icon: '🎨' },
};

/** One sidebar button. With several pages, the first opens and the others are tabs on top of it. */
export interface NavEntry {
  label: string;
  icon: string;
  pages: PageId[];
}

const page = (id: PageId): NavEntry => ({ ...PAGE_META[id], pages: [id] });

/** Always visible at the top. */
export const PINNED: NavEntry[] = [
  page('dashboard'),
  page('caseload'),
  { label: 'Sessions', icon: '📝', pages: ['sessionLogs', 'tracker', 'billing'] },
];

export interface NavGroup {
  id: string;
  title: string;
  entries: NavEntry[];
}

/** Collapsible sections below the pinned pages. */
export const GROUPS: NavGroup[] = [
  {
    id: 'students',
    title: 'Students',
    entries: [
      page('goals'),
      page('availability'),
      page('dismissals'),
      { label: 'Contacts', icon: '📞', pages: ['caregiverLog', 'staffLog', 'staffInfo'] },
    ],
  },
  {
    id: 'paperwork',
    title: 'Paperwork',
    entries: [
      page('iep'),
      { label: 'Evals', icon: '📋', pages: ['caseloadEvals', 'initialEvals'] },
      page('progressReports'),
      page('ageCalc'),
    ],
  },
];

/** The ⚙️ button in the sidebar footer. */
export const SETTINGS_ENTRY: NavEntry = { label: 'Settings', icon: '⚙️', pages: ['settings', 'customize'] };

const TABBED = [...PINNED, ...GROUPS.flatMap((g) => g.entries), SETTINGS_ENTRY].filter((e) => e.pages.length > 1);

/** The tabbed entry a page belongs to, if any. */
export const tabsFor = (id: PageId): NavEntry | undefined => TABBED.find((e) => e.pages.includes(id));

/** The collapsible group holding a page, if any. */
export const groupOf = (id: PageId): NavGroup | undefined => GROUPS.find((g) => g.entries.some((e) => e.pages.includes(id)));
