import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CleanTheListDefinition } from "./clean-the-list-definition.js";
import { InvalidDefinitionError } from "./dedupe-errors.js";

const fixture = JSON.parse(
  readFileSync(
    new URL("../../../test/fixtures/clean-the-list-page.json", import.meta.url),
  ),
)["page-type"].configuration;

const withChange = (change) => {
  const config = structuredClone(fixture);
  change(config.pages, config);
  return config;
};

const compile = (config) => CleanTheListDefinition.compile(config);

describe("PageTree", () => {
  it("builds each page's path from its place in the tree", () => {
    const { pages } = compile(fixture);

    expect(pages.root.id).toBe("summary");
    expect(pages.segmentsFor(pages.get("summary"))).toEqual([]);
    expect(pages.segmentsFor(pages.get("assign"))).toEqual(["assign"]);
    expect(pages.segmentsFor(pages.get("issues"), "TOKEN")).toEqual([
      "issues",
      "TOKEN",
    ]);
    expect(pages.segmentsFor(pages.get("contact"), "TOKEN")).toEqual([
      "issues",
      "TOKEN",
      "contact",
    ]);
  });

  it("resolves only paths the configuration defines", () => {
    const { pages } = compile(fixture);

    expect(pages.resolve([]).page.id).toBe("summary");
    expect(pages.resolve(["issues", "T", "complete"])).toMatchObject({
      page: { id: "complete" },
      token: "T",
    });
    expect(pages.resolve(["issues"])).toBeNull();
    expect(pages.resolve(["assign", "T"])).toBeNull();
    expect(pages.resolve(["issues", "T", "compare"])).toBeNull();
  });

  // Compare (CTL6) would be one more child of the issue page.
  it("nests a further page below the issue page with the same key", () => {
    const { pages } = compile(
      withChange((p) => {
        p.check = { type: "command", parent: "issues", command: "start" };
      }),
    );

    expect(pages.segmentsFor(pages.get("check"), "T")).toEqual([
      "issues",
      "T",
      "check",
    ]);
  });

  it.each([
    [
      "a parent that is not a page",
      (p) => (p.contact.parent = "issue"),
      "pages.contact.parent: issue is not a page",
    ],
    [
      "a second root page",
      (p) => delete p.assign.parent,
      "there must be exactly one root page (the tab), found 2: summary, assign",
    ],
    [
      "no root page",
      (p) => (p.summary.parent = "issues"),
      "there must be exactly one root page (the tab), found 0",
    ],
    // With today's page kinds a loop cannot get past the parent rules: an
    // issue-list never has a parent. The loop check stays for kinds that may
    // nest in future.
    [
      "pages that would loop",
      (p) => {
        p.extra = { type: "issue", parent: "summary", table: p.issues.table };
        p.summary.parent = "extra";
        p.root = { type: "issue-list", table: p.summary.table };
      },
      "a issue-list page cannot sit below a issue page",
    ],
    [
      "a row link to a page that does not exist",
      (p) => (p.summary.rowLink.page = "issue"),
      "pages.summary.rowLink.page: issue is not a page",
    ],
    [
      "an issue row linking to a page that is not about one issue",
      (p) => (p.summary.rowLink.page = "assign"),
      "assign is not about one issue, so an issue row cannot open it",
    ],
    [
      "an application row linking to a page",
      (p) => (p.issues.rowLink = { page: "contact" }),
      "application rows can only link to a case page",
    ],
    [
      "an unknown case page",
      (p) => (p.issues.rowLink.case = "case-tasks"),
      "case-tasks is not a case page",
    ],
    [
      "a table showing a link the page does not have",
      (p) => delete p.issues.rowLink,
      "pages.issues.table: uses @.href but the page has no rowLink",
    ],
    [
      "selected issues going somewhere other than an assign page",
      (p) => (p.summary.select.page = "issues"),
      "selected issues can only go to an assign page",
    ],
    [
      "a command page outside an issue",
      (p) => (p.complete.parent = "summary"),
      "a command page cannot sit below a issue-list page",
    ],
    [
      "contact offered with no page for its form",
      (p) => delete p.contact,
      "contact is offered but has no command page",
    ],
    [
      "two pages for one command",
      (p) =>
        (p.confirm = {
          type: "command",
          parent: "issues",
          command: "complete",
        }),
      "complete already has page complete",
    ],
  ])("refuses %s", (_name, change, message) => {
    const config = withChange(change);
    expect(() => compile(config)).toThrow(InvalidDefinitionError);
    expect(() => compile(config)).toThrow(message);
  });
});
