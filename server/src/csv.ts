// CSV export helpers (RFC 4180, CRLF line ends).

export type CsvCell = string | number | null;

/**
 * One escaped cell. Text starting with = + - @ (or tab / CR) gets a leading single quote so
 * spreadsheets don't run it as a formula; numbers are written as-is.
 */
export function csvCell(value: CsvCell): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Header plus rows, with a UTF-8 BOM so Excel reads non-ASCII text correctly. */
export function toCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
