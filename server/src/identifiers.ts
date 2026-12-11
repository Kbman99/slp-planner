// A last, limited check on report text: removes only what is almost certainly a personal identifier by its
// shape. The server knows no names, so it can't find those, and nothing here makes a report de-identified.
// The desktop app does the real check before sending (src/lib/knownPii.ts).

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
const DATE = String.raw`(?:\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}|${MONTH}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})`;

const RULES: readonly [RegExp, string][] = [
  [/(?<![A-Z0-9._%+-])[A-Z0-9._%+-]+@[A-Z0-9-]{1,63}(?:\.[A-Z0-9-]{1,63}){1,8}/gi, "[email]"],
  [/(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/g, "[ssn]"],
  // Needs separators: ten bare digits could be anything.
  [/(?<!\d)(?:\+?1[-. ]?)?(?:\(\d{3}\) ?|\d{3}[-. ])\d{3}[-. ]\d{4}(?!\d)/g, "[phone]"],
  [new RegExp(String.raw`\b(?:d\.?o\.?b\b\.?|date of birth|birth ?date|birthday|born(?: on)?)\s{0,3}(?:is|was|[:=-])?\s{0,3}${DATE}`, "gi"), "[birth date]"],
  [/\b(?:student|state|district|local|medicaid|tsds|peims)(?:'s)? ?(?:unique ?)?(?:id|number|no\.|#) ?(?:number|no\.|#)? ?(?:is|[:=])? ?[A-Z]{0,2}\d{4,}/gi, "[student id]"],
];

export function removeIdentifiers(text: string): string {
  return RULES.reduce((t, [pattern, label]) => t.replace(pattern, label), text);
}

/** The same for every string inside a JSON value. */
export function removeIdentifiersDeep(value: unknown): unknown {
  if (typeof value === "string") return removeIdentifiers(value);
  if (Array.isArray(value)) return value.map(removeIdentifiersDeep);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, removeIdentifiersDeep(v)]));
  }
  return value;
}
