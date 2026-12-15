import {
  Cake,
  CalendarDays,
  ChartNoAxesCombined,
  ClipboardList,
  ClipboardPlus,
  Clock,
  DoorOpen,
  Home,
  ListChecks,
  MessagesSquare,
  NotebookPen,
  Palette,
  Phone,
  Printer,
  Receipt,
  School,
  Settings,
  Target,
  TrendingUp,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { NavParams, PageId } from './nav';

/**
 * Tempo navigation registry: top-level icon-rail sections, accordion subpages, page metadata,
 * Quick jump page list, and horizontal PageTabs groups.
 */

export const PAGE_META: Record<PageId, { label: string; icon: LucideIcon }> = {
  dashboard: { label: 'Dashboard', icon: Home },
  calendar: { label: 'Calendar', icon: CalendarDays },
  caseload: { label: 'Caseload', icon: Users },
  goals: { label: 'Goals', icon: Target },
  availability: { label: 'Availability', icon: Clock },
  dismissals: { label: 'Dismissals', icon: DoorOpen },
  iep: { label: 'Meetings', icon: CalendarDays },
  caseloadEvals: { label: 'Caseload Evals', icon: ClipboardList },
  initialEvals: { label: 'Initial Evals', icon: ClipboardPlus },
  progressReports: { label: 'Progress Reports', icon: TrendingUp },
  sessionLogs: { label: 'Sessions', icon: NotebookPen },
  logSession: { label: 'Log Session', icon: NotebookPen },
  tracker: { label: 'Session Tracker', icon: ListChecks },
  billing: { label: 'Billing Log', icon: Receipt },
  caregiverLog: { label: 'Caregiver Contact Log', icon: Phone },
  staffLog: { label: 'Staff Contact Log', icon: MessagesSquare },
  reports: { label: 'Reports', icon: Printer },
  staffInfo: { label: 'Staff Contact Info', icon: School },
  ageCalc: { label: 'Age Calculator', icon: Cake },
  settings: { label: 'Settings', icon: Settings },
  customize: { label: 'Customize', icon: Palette },
};

export interface NavTarget {
  page: PageId;
  params?: NavParams;
}

export interface NavChild {
  id: string;
  label: string;
  target: NavTarget;
  /** Matches when this child corresponds to the active page and view params. */
  matches?: (page: PageId, params: NavParams) => boolean;
}

export interface NavSection {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Destination opened when clicking/tapping the section itself. */
  target: NavTarget;
  /** Accordion subpages shown when the section is expanded. Empty for single-page sections. */
  children: NavChild[];
  /** Primary pages owned by this section, in Quick jump order. */
  pages: PageId[];
  /** Implicit pages reached from this section without a tab or child of their own. */
  within?: PageId[];
}

export interface TabGroup {
  label: string;
  pages: PageId[];
}

/** Main Tempo icon-rail sections in order, with Calendar immediately after Dashboard. */
export const NAV_SECTIONS: NavSection[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    icon: Home,
    target: { page: 'dashboard' },
    children: [],
    pages: ['dashboard'],
  },
  {
    id: 'calendar',
    label: 'Calendar',
    icon: CalendarDays,
    target: { page: 'calendar', params: { view: 'week' } },
    children: [
      {
        id: 'calendar-week',
        label: 'Week',
        target: { page: 'calendar', params: { view: 'week' } },
        matches: (page, params) => page === 'calendar' && params.view !== 'month',
      },
      {
        id: 'calendar-month',
        label: 'Month',
        target: { page: 'calendar', params: { view: 'month' } },
        matches: (page, params) => page === 'calendar' && params.view === 'month',
      },
      {
        id: 'calendar-availability',
        label: 'Availability',
        target: { page: 'availability' },
        matches: (page) => page === 'availability',
      },
    ],
    pages: ['calendar', 'availability'],
  },
  {
    id: 'caseload',
    label: 'Caseload',
    icon: Users,
    target: { page: 'caseload' },
    children: [
      {
        id: 'caseload-list',
        label: 'Student list',
        target: { page: 'caseload' },
        matches: (page) => page === 'caseload',
      },
      {
        id: 'caseload-dismissals',
        label: 'Dismissals',
        target: { page: 'dismissals' },
        matches: (page) => page === 'dismissals',
      },
    ],
    pages: ['caseload', 'dismissals'],
  },
  {
    id: 'sessions',
    label: 'Sessions',
    icon: NotebookPen,
    target: { page: 'sessionLogs', params: { view: 'today' } },
    children: [
      {
        id: 'sessions-today',
        label: 'Today',
        target: { page: 'sessionLogs', params: { view: 'today' } },
        matches: (page, params) => (page === 'sessionLogs' && (!params.view || params.view === 'today')) || page === 'logSession',
      },
      {
        id: 'sessions-history',
        label: 'History',
        target: { page: 'sessionLogs', params: { view: 'table' } },
        matches: (page, params) => page === 'sessionLogs' && params.view === 'table',
      },
      {
        id: 'sessions-tracker',
        label: 'Tracker',
        target: { page: 'tracker' },
        matches: (page) => page === 'tracker',
      },
      {
        id: 'sessions-billing',
        label: 'Billing',
        target: { page: 'billing' },
        matches: (page) => page === 'billing',
      },
    ],
    pages: ['sessionLogs', 'tracker', 'billing'],
    within: ['logSession'],
  },
  {
    id: 'goals',
    label: 'Goals',
    icon: Target,
    target: { page: 'goals' },
    children: [],
    pages: ['goals'],
  },
  {
    id: 'paperwork',
    label: 'Paperwork',
    icon: ClipboardList,
    target: { page: 'iep' },
    children: [
      {
        id: 'paperwork-iep',
        label: 'Meetings',
        target: { page: 'iep' },
        matches: (page) => page === 'iep',
      },
      {
        id: 'paperwork-caseload-evals',
        label: 'Caseload Evals',
        target: { page: 'caseloadEvals' },
        matches: (page) => page === 'caseloadEvals',
      },
      {
        id: 'paperwork-initial-evals',
        label: 'Initial Evals',
        target: { page: 'initialEvals' },
        matches: (page) => page === 'initialEvals',
      },
      {
        id: 'paperwork-progress',
        label: 'Progress Reports',
        target: { page: 'progressReports' },
        matches: (page) => page === 'progressReports',
      },
    ],
    pages: ['iep', 'caseloadEvals', 'initialEvals', 'progressReports'],
  },
  {
    id: 'contacts',
    label: 'Contacts',
    icon: Phone,
    target: { page: 'caregiverLog' },
    children: [
      {
        id: 'contacts-caregiver',
        label: 'Caregiver log',
        target: { page: 'caregiverLog' },
        matches: (page) => page === 'caregiverLog',
      },
      {
        id: 'contacts-staff-log',
        label: 'Staff log',
        target: { page: 'staffLog' },
        matches: (page) => page === 'staffLog',
      },
      {
        id: 'contacts-staff-info',
        label: 'Staff info',
        target: { page: 'staffInfo' },
        matches: (page) => page === 'staffInfo',
      },
    ],
    pages: ['caregiverLog', 'staffLog', 'staffInfo'],
  },
  {
    id: 'reports',
    label: 'Reports and tools',
    icon: ChartNoAxesCombined,
    target: { page: 'reports' },
    children: [
      {
        id: 'reports-reports',
        label: 'Reports',
        target: { page: 'reports' },
        matches: (page) => page === 'reports',
      },
      {
        id: 'reports-age-calc',
        label: 'Age calculator',
        target: { page: 'ageCalc' },
        matches: (page) => page === 'ageCalc',
      },
    ],
    pages: ['reports', 'ageCalc'],
  },
];

/** Settings section in the sidebar footer, with Customize reachable alongside Settings. */
export const SETTINGS_SECTION: NavSection = {
  id: 'settings',
  label: 'Settings',
  icon: Settings,
  target: { page: 'settings' },
  children: [
    {
      id: 'settings-general',
      label: 'Settings',
      target: { page: 'settings' },
      matches: (page) => page === 'settings',
    },
    {
      id: 'settings-customize',
      label: 'Customize',
      target: { page: 'customize' },
      matches: (page) => page === 'customize',
    },
  ],
  pages: ['settings', 'customize'],
};

const ALL_SECTIONS: NavSection[] = [...NAV_SECTIONS, SETTINGS_SECTION];

/** Every page in sidebar order, with its parent section label and default params when needed. */
export const QUICK_JUMP_PAGES: { id: PageId; within: string; params?: NavParams }[] = ALL_SECTIONS.flatMap((section) =>
  [...section.pages, ...(section.within ?? [])].map((id) => ({
    id,
    within: section.label === PAGE_META[id].label ? '' : section.label,
    ...(id === 'calendar' ? { params: { view: 'week' } } : {}),
  })),
);

/** Related pages that share a top tab bar inside the page content. */
const TAB_GROUPS: TabGroup[] = [
  { label: 'Calendar', pages: ['calendar', 'availability'] },
  { label: 'Sessions', pages: ['sessionLogs', 'tracker', 'billing'] },
  { label: 'Evals', pages: ['caseloadEvals', 'initialEvals'] },
  { label: 'Contacts', pages: ['caregiverLog', 'staffLog', 'staffInfo'] },
  { label: 'Settings', pages: ['settings', 'customize'] },
];

/** Default navigation parameters when opening a page from a generic tab. */
export const defaultTabParams = (id: PageId): NavParams => (id === 'calendar' ? { view: 'week' } : {});

/** The tabbed group a page belongs to, if any. */
export const tabsFor = (id: PageId): TabGroup | undefined => TAB_GROUPS.find((g) => g.pages.includes(id));

/** Whether a sidebar section owns the current page (directly or via an implicit route like logSession). */
export const isSectionActive = (section: NavSection, page: PageId): boolean =>
  section.pages.includes(page) || Boolean(section.within?.includes(page));

/** Whether an accordion child matches the current page and navigation params. */
export const isChildActive = (child: NavChild, page: PageId, params: NavParams): boolean =>
  child.matches ? child.matches(page, params) : child.target.page === page;

/** The sidebar section holding a page, if any. */
export const sectionOf = (page: PageId): NavSection | undefined => ALL_SECTIONS.find((s) => isSectionActive(s, page));
