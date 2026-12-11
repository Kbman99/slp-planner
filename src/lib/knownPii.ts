import type { AppData, Caregiver } from './types';

/**
 * Finds personal details in text before it can leave the computer in a bug report or feedback: what the planner
 * already knows (names, IDs, birthdays, contacts) and a few shapes that are personal whoever they belong to.
 * It can't recognize a nickname, a misspelling or a clinical description, so it is a safety net, not de-identification.
 */

export const PRIVATE = '[private]';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ANY_DATE = `(?:\\d{1,4}[-/.]\\d{1,2}[-/.]\\d{1,4}|(?:${MONTHS.map((m) => m.slice(0, 3)).join('|')})[a-z]*\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4})`;

/** Personal by shape alone. The server removes most of these again (server/src/identifiers.ts). */
const SHAPES = new RegExp(
  [
    String.raw`(?<![A-Z0-9._%+-])[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}`,
    // Phone numbers, with or without separators.
    String.raw`(?<!\d)(?:\+?1[-.\s]?)?(?:\(\d{3}\)\s?|\d{3}[-.\s]?)\d{3}[-.\s]?\d{4}(?!\d)`,
    // Social Security numbers.
    String.raw`(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)`,
    String.raw`\b(?:d\.?o\.?b\b\.?|date of birth|birth\s?date|birthday|born(?: on)?)\s*(?:is|was|[:=-])?\s*${ANY_DATE}`,
    String.raw`\b(?:student|state|district|local|medicaid|tsds|peims)(?:'s)?\s*(?:unique\s*)?(?:id|number|no\.|#)\s*(?:number|no\.|#)?\s*(?:is|[:=])?\s*[A-Z]{0,2}\d{4,}`,
  ].join('|'),
  'giu',
);

/** Words found in name fields ("Mom", "Ms. Alder", "SLP", "Room 4") that are nobody's name on their own. */
const NOT_NAMES = new Set(
  `mr mrs ms miss dr prof jr sr iii mom mother dad father parent parents guardian foster step grandma grandmother grandpa
  grandfather aunt uncle sister brother self same none unknown tbd pending slp lssp aide coach nurse counselor teacher
  teachers principal staff team office school room class grade special education sped speech therapist diagnostician
  district and the van von der den del las los de la`.split(/\s+/),
);

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '');

/** The ways a date of birth (YYYY-MM-DD) gets typed. */
function dateForms(iso: string): string[] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return [iso];
  const [, year, mm, dd] = m;
  const [month, day] = [Number(mm), Number(dd)];
  const forms = [iso];
  for (const y of [year, year.slice(2)])
    for (const sep of ['/', '-', '.'])
      for (const [a, b] of [[month, day], [mm, dd]]) forms.push(`${a}${sep}${b}${sep}${y}`);
  const name = MONTHS[month - 1];
  const ordinal = `${day}${day > 3 && day < 21 ? 'th' : (['th', 'st', 'nd', 'rd'][day % 10] ?? 'th')}`;
  for (const n of name ? [name, name.slice(0, 3)] : [])
    for (const d of [day, ordinal]) forms.push(`${n} ${d}, ${year}`, `${n} ${d} ${year}`, `${d} ${n} ${year}`);
  return forms;
}

/** Collect lowercased PII strings from AppData (names and their parts, IDs, birthdays, contacts, staff, userName). */
export function collectPiiTerms(data: AppData): string[] {
  const terms = new Set<string>();
  const add = (raw?: string | null) => {
    const t = raw?.trim().toLowerCase() ?? '';
    if (t.length < 2) return;
    terms.add(t);
    terms.add(fold(t));
  };
  const words = (raw: string) => raw.split(/[^\p{L}\p{M}'’]+/u).filter(Boolean);
  /** Each part of a longer name on its own: "Reyes" from "Maria Reyes". */
  const addParts = (raw: string) => {
    for (const w of words(raw)) if (w.length >= 3 && !NOT_NAMES.has(w.toLowerCase())) add(w);
  };
  /** A field that may hold a role or a placeholder instead of a name. */
  const addName = (raw?: string) => {
    if (!raw || /^\s*n\/?a\.?\s*$/i.test(raw) || words(raw).every((w) => NOT_NAMES.has(w.toLowerCase()))) return;
    add(raw);
    addParts(raw);
  };
  const addPhone = (raw?: string) => {
    add(raw);
    // Also typed without the area code.
    const digits = raw?.replace(/\D/g, '') ?? '';
    if (digits.length >= 10) add(`${digits.slice(-7, -4)}-${digits.slice(-4)}`);
  };
  const addCaregiver = (c?: Caregiver) => {
    addName(c?.name);
    addPhone(c?.phone);
    add(c?.email);
  };
  const addChild = (c: { firstName: string; lastName: string; dob: string }) => {
    for (const n of [c.firstName, c.lastName]) {
      add(n);
      addParts(n);
    }
    add(`${c.firstName} ${c.lastName}`);
    if (c.dob) dateForms(c.dob).forEach(add);
  };

  add(data.settings.userName);
  addParts(data.settings.userName);
  for (const s of data.students) {
    addChild(s);
    add(s.idNumber);
    addName(s.teacher);
    addName(s.caseManager);
    addCaregiver(s.caregiver1);
    addCaregiver(s.caregiver2);
  }
  for (const ev of data.initialEvals) {
    addChild(ev);
    addName(ev.teacher);
    addName(ev.referrer);
    addCaregiver(ev.caregiver1);
    addCaregiver(ev.caregiver2);
  }
  for (const st of data.staff) {
    addName(st.name);
    add(st.email);
    addPhone(st.phone);
  }
  for (const row of data.ageCalc) if (row.dob) dateForms(row.dob).forEach(add);

  return [...terms];
}

/** Letters people type with or without their accent. */
const ACCENTS: Record<string, string> = {
  a: 'aàáâãäåā', c: 'cçćč', e: 'eèéêëēę', i: 'iìíîïī', l: 'lł', n: 'nñń', o: 'oòóôõöøō', s: 'sśš', u: 'uùúûüū', y: 'yýÿ', z: 'zźżž',
};

/** One term as a pattern that forgives accents, curly apostrophes, hyphens for spaces, and extra spaces. */
const termSource = (term: string) =>
  fold(term)
    .replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
    .replace(/[a-z]/g, (c) => (ACCENTS[c] ? `[${ACCENTS[c]}]` : c))
    .replace(/['’‘]/g, "['’‘]")
    .replace(/\s+/g, '[\\s-]+');

/** Matches any of the terms as whole words ("Ana" but not "Manage"); null when there are none. */
export function piiPattern(terms: string[], flags = 'iu'): RegExp | null {
  if (!terms.length) return null;
  // Longest first, so a full name is taken whole rather than by its first name.
  const any = new Set([...terms].sort((a, b) => b.length - a.length).map(termSource));
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...any].join('|')})(?![\\p{L}\\p{N}])`, flags);
}

/**
 * Every distinct personal detail in the texts, as typed. `pattern` (from piiPattern) needs the g flag.
 * Texts are searched one by one, like redactPii does, so whatever is found here can always be replaced.
 */
export function findPii(texts: string[], pattern: RegExp | null): string[] {
  const found = texts.flatMap((text) => {
    const clean = text.normalize('NFC');
    return [...(clean.match(SHAPES) ?? []), ...(pattern ? (clean.match(pattern) ?? []) : [])];
  });
  return [...new Map(found.map((f) => [f.toLowerCase(), f])).values()];
}

/** The text with every one of those replaced by [private]. `pattern` needs the g flag. */
export function redactPii(text: string, pattern: RegExp | null): string {
  const clean = text.normalize('NFC').replace(SHAPES, PRIVATE);
  return pattern ? clean.replace(pattern, PRIVATE) : clean;
}
