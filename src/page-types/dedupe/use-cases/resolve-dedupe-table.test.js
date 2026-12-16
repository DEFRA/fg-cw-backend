import { describe, expect, it } from "vitest";
import {
  resolveTableRow,
  sortBy,
  toTableHead,
} from "./resolve-dedupe-table.js";

describe("resolveTableRow", () => {
  it("resolves the data from the context and each column from its data", async () => {
    const row = await resolveTableRow({
      data: { caseRef: { text: "@.caseRef", href: "@.caseHref" } },
      columns: {
        caseRef: [{ component: "url", text: "@.text", href: "@.href" }],
      },
      context: { caseRef: "CASE-1", caseHref: "/cases/1" },
    });

    expect(row).toEqual({
      data: { caseRef: { text: "CASE-1", href: "/cases/1" } },
      cells: [[{ component: "url", text: "CASE-1", href: "/cases/1" }]],
    });
  });

  it("gives every column the row defaults beneath its data", async () => {
    const row = await resolveTableRow({
      data: { details: { sbi: "@.key.sbi" } },
      columns: {
        details: [{ component: "url", text: "@.sbi", href: "@.groupHref" }],
      },
      context: { key: { sbi: "900000001" } },
      rowDefaults: { groupHref: "/groups/900000001" },
    });

    expect(row.cells).toEqual([
      [{ component: "url", text: "900000001", href: "/groups/900000001" }],
    ]);
  });
});

describe("sortBy", () => {
  const items = [
    { ref: "B", at: "2026-08-18", amount: 9 },
    { ref: "A", at: "2026-06-08", amount: 10 },
    { ref: "C", at: "2026-06-08", amount: 2 },
  ];

  it("sorts by each entry in turn, ascending or descending", () => {
    const sorted = sortBy(items, [
      { value: "@.at", order: "ascending" },
      { value: "@.amount", order: "descending" },
    ]);

    expect(sorted.map(({ ref }) => ref)).toEqual(["A", "C", "B"]);
  });

  it("compares numbers by value", () => {
    const sorted = sortBy(items, [{ value: "@.amount", order: "ascending" }]);

    expect(sorted.map(({ ref }) => ref)).toEqual(["C", "B", "A"]);
  });

  it("sorts on the value given for each item", () => {
    const rows = items.map((item) => ({ data: item }));

    const sorted = sortBy(
      rows,
      [{ value: "@.ref", order: "descending" }],
      (row) => row.data,
    );

    expect(sorted.map(({ data }) => data.ref)).toEqual(["C", "B", "A"]);
  });

  it("keeps the order when there is no sort", () => {
    expect(sortBy(items, [])).toEqual(items);
  });
});

describe("toTableHead", () => {
  it("heads each column from its heading, or blank when it has none", () => {
    expect(
      toTableHead({ caseRef: [], score: [] }, { caseRef: "Case ID" }),
    ).toEqual(["Case ID", ""]);
  });
});
