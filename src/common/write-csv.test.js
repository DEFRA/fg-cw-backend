import { describe, expect, it } from "vitest";
import { writeCsv } from "./write-csv.js";

describe("writeCsv", () => {
  it("starts with the UTF-8 BOM", () => {
    const csv = writeCsv([["a"]]);

    expect(csv.charCodeAt(0)).toBe(0xfeff);
  });

  it("quotes every field", () => {
    const csv = writeCsv([["hello", "world"]]);

    expect(csv).toContain('"hello","world"');
  });

  it("doubles quotes inside a field", () => {
    const csv = writeCsv([['say "hi"']]);

    expect(csv).toContain('"say ""hi"""');
  });

  it("separates rows with CRLF", () => {
    const csv = writeCsv([["a"], ["b"]]);
    const withoutBom = csv.slice(1);

    expect(withoutBom).toBe('"a"\r\n"b"\r\n');
  });

  it("keeps LF inside a cell", () => {
    const csv = writeCsv([["line1\nline2"]]);

    expect(csv).toContain('"line1\nline2"');
  });

  it("strips HTML tags", () => {
    const csv = writeCsv([["<b>bold</b> and <em>italic</em>"]]);

    expect(csv).toContain('"bold and italic"');
  });

  it("keeps angle brackets that are not tags", () => {
    const csv = writeCsv([["under < 5 or over > 10"]]);

    expect(csv).toContain('"under < 5 or over > 10"');
  });

  it.each([
    ["Name <name@example.test>"],
    ["Name <a@example.test>"],
    ["see <reference 12>"],
  ])("keeps text in angle brackets that is not an HTML tag: %s", (text) => {
    expect(writeCsv([[text]])).toContain(`"${text}"`);
  });

  it.each([
    ["River<br>Well", "River\nWell"],
    ["River<br />Well", "River\nWell"],
    ['River<br class="x">Well', "River\nWell"],
    ["<ul><li>River</li><li>Well</li></ul>", "River\nWell"],
    ['<p class="govuk-body">River</p><p>Well</p>', "River\nWell"],
  ])("puts each line of %s on its own line", (html, expected) => {
    expect(writeCsv([[html]])).toContain(`"${expected}"`);
  });

  it.each([[undefined], [null]])("writes %s as an empty cell", (value) => {
    expect(writeCsv([[value, "a"]])).toContain('"","a"');
  });

  it("guards a formula left once its HTML tags are removed", () => {
    expect(writeCsv([["<b>=SUM(A1)</b>"]])).toContain('"\'=SUM(A1)"');
    expect(writeCsv([["<br>=SUM(A1)"]])).toContain('"\'=SUM(A1)"');
  });

  it("prefixes formula-injection characters with an apostrophe", () => {
    expect(writeCsv([["=SUM(A1)"]])).toContain('"\'=SUM(A1)"');
    expect(writeCsv([["+44 7700 900000"]])).toContain('"\'+44 7700 900000"');
    expect(writeCsv([["-100"]])).toContain('"\'-100"');
    expect(writeCsv([["@mention"]])).toContain('"\'@mention"');
  });

  it("does not prefix a normal value", () => {
    const csv = writeCsv([["£68,900"]]);

    expect(csv).toContain('"£68,900"');
  });

  it("handles multiple rows and columns", () => {
    const csv = writeCsv([
      ["Section", "Question", "Case A"],
      ["Costs", "Grant", "£1,000"],
    ]);
    const withoutBom = csv.slice(1);

    expect(withoutBom).toBe(
      '"Section","Question","Case A"\r\n"Costs","Grant","£1,000"\r\n',
    );
  });

  it("handles empty cells", () => {
    const csv = writeCsv([["", "Not asked"]]);

    expect(csv).toContain('"","Not asked"');
  });
});
