import assert from "node:assert/strict";
import { test } from "node:test";
import { csvCell, toCsv } from "../src/csv.ts";

test("csv: quotes cells with commas, quotes and line breaks", () => {
  assert.equal(csvCell("plain"), "plain");
  assert.equal(csvCell("a,b"), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell("line1\nline2"), '"line1\nline2"');
  assert.equal(csvCell("cr\rhere"), '"cr\rhere"');
  assert.equal(csvCell(""), "");
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(-3), "-3");
});

test("csv: neutralizes spreadsheet formulas", () => {
  assert.equal(csvCell("=SUM(A1:A2)"), "'=SUM(A1:A2)");
  assert.equal(csvCell("+1"), "'+1");
  assert.equal(csvCell("-2"), "'-2");
  assert.equal(csvCell("@cmd"), "'@cmd");
  assert.equal(csvCell("\tx"), "'\tx");
  assert.equal(csvCell('=HYPERLINK("http://x","y")'), `"'=HYPERLINK(""http://x"",""y"")"`);
  assert.equal(csvCell("a=b"), "a=b");
});

test("csv: document has BOM, header and CRLF rows", () => {
  assert.equal(toCsv(["a", "b"], [["x", 1], [null, "y,z"]]), '\uFEFFa,b\r\nx,1\r\n,"y,z"\r\n');
});
