import { describe, expect, it } from "vitest";
import {
  interpolate,
  interpolateRoot,
  resolveCell,
  sortRows,
} from "./dedupe-columns.js";

describe("dedupe columns", () => {
  it("fills references anywhere in a text", () => {
    const row = { easting: 412427, northing: 287572, value: 82 };

    expect(interpolate("E:@.easting N:@.northing", row)).toBe(
      "E:412427 N:287572",
    );
    expect(interpolate("@.value%", row)).toBe("82%");
    expect(interpolate("@.missing applications", row)).toBe(" applications");
  });

  it("keeps the value of a text that is one reference", () => {
    expect(interpolate("@.list", { list: [1, 2] })).toEqual([1, 2]);
    expect(
      interpolateRoot("$.group.key.sbi", { group: { key: { sbi: 1 } } }),
    ).toBe(1);
  });

  it("keeps punctuation after a root reference", () => {
    expect(
      interpolateRoot("SBI $.group.key.sbi, one column", {
        group: { key: { sbi: "244666513" } },
      }),
    ).toBe("SBI 244666513, one column");
  });

  it("resolves a column's components into one cell", () => {
    const cell = resolveCell(
      [
        { component: "url", text: "SBI @.sbi", href: "@.groupHref" },
        { component: "hint", text: "@.applicationsCount applications" },
      ],
      { sbi: "1", groupHref: "/x", applicationsCount: 2 },
    );

    expect(cell).toEqual({
      component: "container",
      items: [
        { component: "url", text: "SBI 1", href: "/x" },
        { component: "hint", text: "2 applications" },
      ],
    });
  });

  it("applies a format to a text that is one reference", () => {
    expect(
      resolveCell(
        [{ component: "text", text: "@.value", format: "currency" }],
        {
          value: 150000,
        },
      ),
    ).toEqual({ component: "text", text: "£150,000" });
    expect(
      resolveCell(
        [{ component: "text", text: "@.submitted", format: "formatDate" }],
        { submitted: "2026-11-02T10:00:00.000Z" },
      ),
    ).toEqual({ component: "text", text: "2 Nov 2026" });
  });

  it("repeats a repeat's items for each entry, and keeps status maps", () => {
    const repeat = {
      component: "repeat",
      itemsRef: "@.list",
      items: [
        {
          component: "summary-list",
          rows: [{ label: "@.label", text: "@.value" }],
        },
      ],
    };
    const status = {
      component: "status",
      text: "@.tag",
      labelsMap: { NOT_STARTED: "Not started" },
    };

    expect(
      resolveCell([repeat], {
        list: [
          { label: "Reservoir", value: "Lined" },
          { label: "Pipework", value: "400 metres" },
        ],
      }).items.map((list) => list.rows[0]),
    ).toEqual([
      { label: "Reservoir", text: "Lined" },
      { label: "Pipework", text: "400 metres" },
    ]);
    expect(resolveCell([repeat], { list: [] })).toEqual({
      component: "container",
      items: [],
    });
    expect(resolveCell([status], { tag: "NOT_STARTED" })).toEqual({
      component: "status",
      text: "NOT_STARTED",
      labelsMap: { NOT_STARTED: "Not started" },
    });
  });

  it("sorts on built values, missing values last", () => {
    const rows = [
      { id: "a", data: { details: { sbi: "1" } } },
      { id: "b", data: { details: { sbi: null } } },
      { id: "c", data: { details: { sbi: "3" } } },
    ];

    const sorted = sortRows(
      rows,
      [{ column: "details", field: "sbi", direction: -1 }],
      (row) => row.id,
    );

    expect(sorted.map((row) => row.id)).toEqual(["c", "a", "b"]);
  });
});
