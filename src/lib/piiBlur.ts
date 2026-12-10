import type { AppData } from './types';

/** Selectors that always hold student/family/note PII and should be blurred during bug-report screenshots. */
const PII_SELECTORS = [
  '.snap-export',
  '.snap-profile-hint',
  '.snap-info dd',
  '.snap-row-note',
  '.snap-text-rows',
  '.billing-note > span',
  '.ro-name',
  '.dash-name-text',
  '.dash-entry-name',
  '.dash-entry-note',
  '.pr-student-name',
  '.pr-note-input',
  '.tf-name',
  '.ie-row-main',
  'textarea',
  'input[type="text"]',
  'input[type="email"]',
  'input[type="tel"]',
  'input[type="date"]',
  'input[type="search"]',
].join(', ');

const EMAIL_OR_PHONE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s.]?\d{3}[-.\s.]?\d{4}\b/i;

/** Collect lowercased PII strings from AppData (names, IDs, contacts, teachers, staff, userName). */
export function collectPiiTerms(data: AppData): string[] {
  const terms = new Set<string>();
  const add = (raw?: string | null) => {
    if (!raw) return;
    const t = raw.trim().toLowerCase();
    if (t.length >= 3) terms.add(t);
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

function containsPii(text: string, terms: string[]): boolean {
  const clean = text.trim();
  if (!clean) return false;
  if (EMAIL_OR_PHONE.test(clean)) return true;
  const lower = clean.toLowerCase();
  return terms.some((term) => lower.includes(term));
}

/** Mark visible PII elements in the DOM with `data-pii-blur="1"` and return a cleanup function. */
export function applyPiiBlur(data: AppData, root: ParentNode = document): () => void {
  const marked: HTMLElement[] = [];
  const mark = (el: HTMLElement | null) => {
    if (!el || el.hasAttribute('data-pii-blur') || el.closest('[data-pii-blur]')) return;
    el.setAttribute('data-pii-blur', '1');
    marked.push(el);
  };

  const terms = collectPiiTerms(data);
  const scopes = Array.from(root.querySelectorAll<HTMLElement>('.main, dialog[open]'));
  const targets = scopes.length ? scopes : [document.body];

  for (const scope of targets) {
    // 1. Always blur known PII containers and text/date/contact inputs that have content.
    for (const el of scope.querySelectorAll<HTMLElement>(PII_SELECTORS)) {
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        if (el.value.trim()) mark(el);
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
