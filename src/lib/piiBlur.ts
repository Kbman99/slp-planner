import type { AppData } from './types';

/**
 * Selectors that always hold student/family/note PII and should be blurred during bug-report screenshots.
 * Free-text clinical notes rarely contain a known name, so the text walk below can't be relied on to catch them.
 */
export const PII_SELECTOR_LIST: readonly string[] = [
  // Student Snapshot (src/pages/Snapshot.tsx): profile, recent sessions, goals, sessions and contacts tabs.
  // Only the free text is blurred; section labels such as "Session notes" stay readable for the report.
  '.snap-profile-hint',
  '.snap-info dd',
  '.snap-row-note',
  '.snap-goal-note',
  '.snap-goal-full',
  '.snap-obj-text',
  '.snap-obj-note',
  '.snap-comment',
  '.snap-long',
  '.snap-session-goal-note',
  '.snap-session-objs > li',
  '.snap-session-notes > p',
  '.snap-contact-note:not(.muted)',
  // Sessions Week timeline & student move controls, including shortened names and weekend or undated items.
  '.swg-event-person-name',
  '.swg-untimed-chip-who',
  '.swg-detail-title',
  '.swg-detail-student-name',
  '.sw-extra-who',
  '.ssm-drawer h2',
  '.ssm-context-student',
  '.ssm-join-people',
  '.ssm-drag-preview-name',
  '.ssm-preview-detail',
  '.som-participant-name',
  '.som-blocked-item',
  '.som-override-item',
  // Other pages.
  '.billing-note > span',
  '.ro-name',
  '.dash-name-text',
  '.dash-entry-name',
  '.dash-entry-note',
  '.pr-student-name',
  '.pr-note-input',
  '.tf-name',
  '.ie-row-main',
  '.nav-draft-sub',
  'textarea',
  'input:not([type])',
  'input[type="text"]',
  'input[type="email"]',
  'input[type="tel"]',
  'input[type="date"]',
  'input[type="search"]',
];
const PII_SELECTORS = PII_SELECTOR_LIST.join(', ');

const EMAIL_OR_PHONE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s.]?\d{3}[-.\s.]?\d{4}\b/i;

/** Collect lowercased PII strings from AppData (names, IDs, contacts, teachers, staff, userName). */
export function collectPiiTerms(data: AppData): string[] {
  const terms = new Set<string>();
  const add = (raw?: string | null) => {
    if (!raw) return;
    const t = raw.trim().toLowerCase();
    if (t.length >= 2) terms.add(t);
  };
  const addCaregiver = (c?: { name: string; phone: string; email: string }) => {
    if (!c) return;
    add(c.name);
    add(c.phone);
    add(c.email);
  };

  add(data.settings.userName);

  for (const s of data.students) {
    add(s.firstName);
    add(s.lastName);
    add(`${s.firstName} ${s.lastName}`);
    add(s.idNumber);
    add(s.dob);
    add(s.teacher);
    add(s.caseManager);
    addCaregiver(s.caregiver1);
    addCaregiver(s.caregiver2);
  }
  for (const ev of data.initialEvals) {
    add(ev.firstName);
    add(ev.lastName);
    add(`${ev.firstName} ${ev.lastName}`);
    add(ev.dob);
    add(ev.teacher);
    add(ev.referrer);
    addCaregiver(ev.caregiver1);
    addCaregiver(ev.caregiver2);
  }
  for (const st of data.staff) {
    add(st.name);
    add(st.email);
  }

  return [...terms];
}

/** Matches any of the terms as whole words ("Ana" but not "Manage"); null when there are none. */
export function piiPattern(terms: string[], flags = 'iu'): RegExp | null {
  if (!terms.length) return null;
  // Longest first, so a full name is taken whole rather than by its first name.
  const any = [...terms].sort((a, b) => b.length - a.length).map((t) => t.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'));
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${any.join('|')})(?![\\p{L}\\p{N}])`, flags);
}

/** True when the text holds an email, a phone number or anything the planner knows as personal. */
export function containsPii(text: string, pattern: RegExp | null): boolean {
  const clean = text.trim();
  return clean !== '' && (EMAIL_OR_PHONE.test(clean) || Boolean(pattern?.test(clean)));
}

/** Mark visible PII elements in the DOM with `data-pii-blur="1"` and return a cleanup function. */
export function applyPiiBlur(data: AppData): () => void {
  const marked: HTMLElement[] = [];
  const mark = (el: HTMLElement | null) => {
    if (!el || el.hasAttribute('data-pii-blur') || el.closest('[data-pii-blur]')) return;
    el.setAttribute('data-pii-blur', '1');
    marked.push(el);
  };

  const terms = piiPattern(collectPiiTerms(data));
  // Everything on screen: the sidebar names unfinished sessions, and toasts name what was just removed.
  const targets = [document.body];

  for (const scope of targets) {
    // 1. Always blur known PII containers and text/date/contact inputs that have content.
    for (const el of scope.querySelectorAll<HTMLElement>(PII_SELECTORS)) {
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        // An empty field can still name a student in its placeholder.
        if (el.value.trim() || containsPii(el.placeholder, terms)) mark(el);
      } else if (el.textContent?.trim()) {
        mark(el);
      }
    }

    // 2. Blur select elements whose chosen label contains PII (e.g., student picker).
    for (const sel of scope.querySelectorAll<HTMLSelectElement>('select')) {
      const label = sel.selectedOptions[0]?.textContent ?? '';
      if (containsPii(label, terms)) mark(sel);
    }

    // 3. Walk remaining text nodes inside the scope to catch any other occurrence of names, IDs, emails, or phones.
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || parent.closest('[data-pii-blur]') || parent.closest('script, style, svg')) continue;
      if (containsPii(node.nodeValue ?? '', terms)) {
        mark(parent);
      }
    }
  }

  return () => {
    for (const el of marked) el.removeAttribute('data-pii-blur');
  };
}

/** Temporarily blur PII on screen, wait for paint, run `capture`, then restore the DOM immediately. */
export async function captureWithPiiBlur<T>(data: AppData, capture: () => Promise<T>): Promise<T> {
  const restore = applyPiiBlur(data);
  try {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    return await capture();
  } finally {
    restore();
  }
}
