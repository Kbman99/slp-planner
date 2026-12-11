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

export const CSV_BOM = "\uFEFF";

/** One escaped CSV row, including the line ending. */
export function csvRow(row: readonly CsvCell[]): string {
  return row.map(csvCell).join(",") + "\r\n";
}

/** Header plus rows, with a UTF-8 BOM so Excel reads non-ASCII text correctly. */
export function toCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  return CSV_BOM + csvRow(header) + rows.map(csvRow).join("");
}
