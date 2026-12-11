import {
  Cake,
  CalendarDays,
  ClipboardList,
  ClipboardPlus,
  Clock,
  DoorOpen,
  Home,
  ListChecks,
  Printer,
  MessagesSquare,
  NotebookPen,
  Palette,
  Phone,
  Receipt,
  School,
  Settings,
  Target,
  TrendingUp,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { PageId } from './nav';

/** Sidebar layout: pinned pages, collapsible groups, and related pages combined into one entry with tabs. */

export const PAGE_META: Record<PageId, { label: string; icon: LucideIcon }> = {
  dashboard: { label: 'Dashboard', icon: Home },
  caseload: { label: 'Caseload', icon: Users },
  goals: { label: 'Goals', icon: Target },
  availability: { label: 'Availability', icon: Clock },
  dismissals: { label: 'Dismissals', icon: DoorOpen },
  iep: { label: 'IEP Meetings', icon: CalendarDays },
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

/** One sidebar button. With several pages, the first opens and the others are tabs on top of it. */
export interface NavEntry {
  label: string;
  icon: LucideIcon;
  pages: PageId[];
  /** Pages reached from this entry that have no tab of their own; the entry stays highlighted on them. */
  within?: PageId[];
}

const page = (id: PageId): NavEntry => ({ ...PAGE_META[id], pages: [id] });

/** Always visible at the top. */
export const PINNED: NavEntry[] = [
  page('dashboard'),
  page('caseload'),
  { label: 'Sessions', icon: NotebookPen, pages: ['sessionLogs', 'availability', 'tracker', 'billing'], within: ['logSession'] },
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
      page('dismissals'),
      { label: 'Contacts', icon: Phone, pages: ['caregiverLog', 'staffLog', 'staffInfo'] },
    ],
  },
  {
    id: 'paperwork',
    title: 'Paperwork',
    entries: [
      page('iep'),
      { label: 'Evals', icon: ClipboardList, pages: ['caseloadEvals', 'initialEvals'] },
      page('progressReports'),
      page('reports'),
      page('ageCalc'),
    ],
  },
];

/** The Settings button in the sidebar footer. */
export const SETTINGS_ENTRY: NavEntry = { label: 'Settings', icon: Settings, pages: ['settings', 'customize'] };

const TABBED = [...PINNED, ...GROUPS.flatMap((g) => g.entries), SETTINGS_ENTRY].filter((e) => e.pages.length > 1);

/** The tabbed entry a page belongs to, if any. */
export const tabsFor = (id: PageId): NavEntry | undefined => TABBED.find((e) => e.pages.includes(id));

/** The collapsible group holding a page, if any. */
export const groupOf = (id: PageId): NavGroup | undefined => GROUPS.find((g) => g.entries.some((e) => e.pages.includes(id)));
