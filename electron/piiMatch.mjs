// Shared diacritic- and stroke-letter-insensitive whole-word PII term matching for both the renderer
// (src/lib/knownPii.ts) and main-process diagnostics/logs (electron/telemetry.cjs).

/** Letters with strokes/bars that NFD does not decompose to an ASCII base letter + combining mark. */
const SPECIAL_FOLD = { đ: 'd', ð: 'd', ł: 'l', ø: 'o', ħ: 'h', ı: 'i' };
const SPECIAL_PATTERN = { d: '[dđð]', l: '[lł]', o: '[oø]', h: '[hħ]', i: '[iı]' };

export function fold(s) {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đðłøħı]/gi, (c) => {
      const base = SPECIAL_FOLD[c.toLowerCase()];
      return c === c.toUpperCase() && c !== c.toLowerCase() ? base.toUpperCase() : base;
    });
}

/** One term as an NFD-aware pattern that forgives any combining accents, stroke letters, curly apostrophes, hyphens, and extra spaces. */
function termSource(term) {
  return fold(term)
    .toLowerCase()
    .replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
    .replace(/[a-z]/g, (c) => `${SPECIAL_PATTERN[c] ?? c}\\p{M}*`)
    .replace(/['’‘]/g, "['’‘]")
    .replace(/\s+/g, '[\\s-]+');
}

/** Matches any of the terms as whole words ("Ana" but not "Manage") in NFD text; null when there are none. */
export function piiPattern(terms, flags = 'iu') {
  const list = (Array.isArray(terms) ? terms : []).filter((t) => typeof t === 'string' && t.length > 0);
  if (!list.length) return null;
  // Longest first (by folded length so precomposed and decomposed forms sort consistently),
  // so a full name is taken whole rather than by its first name.
  const sorted = [...list].sort((a, b) => fold(b).length - fold(a).length || b.length - a.length);
  const any = new Set(sorted.map(termSource));
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${[...any].join('|')})(?![\\p{L}\\p{M}\\p{N}])`, flags);
}

/**
 * Replaces every match of an NFD-aware `pattern` (from piiPattern) in `text` with `replacement`,
 * mapping NFD offsets back to the original string so unrelated text is left byte-for-byte untouched.
 */
export function replacePiiTerms(text, pattern, replacement = '[private]') {
  if (!pattern || typeof text !== 'string' || !text.length) return text;
  const starts = [];
  const ends = [];
  let nfd = '';
  for (const cluster of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const start = cluster.index;
    const end = start + cluster[0].length;
    const norm = cluster[0].normalize('NFD');
    nfd += norm;
    for (let i = 0; i < norm.length; i++) {
      starts.push(start);
      ends.push(end);
    }
  }
  const re = pattern.global ? pattern : new RegExp(pattern.source, `${pattern.flags}g`);
  re.lastIndex = 0;
  let out = '';
  let lastOrig = 0;
  let matched = false;
  for (const m of nfd.matchAll(re)) {
    if (!m[0].length) continue;
    const origStart = starts[m.index];
    const origEnd = ends[m.index + m[0].length - 1];
    if (origStart < lastOrig) continue;
    out += text.slice(lastOrig, origStart) + replacement;
    lastOrig = origEnd;
    matched = true;
  }
  return matched ? out + text.slice(lastOrig) : text;
}
