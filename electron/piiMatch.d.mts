export function fold(s: string): string;
export function piiPattern(terms: string[], flags?: string): RegExp | null;
export function replacePiiTerms(text: string, pattern: RegExp | null, replacement?: string): string;
