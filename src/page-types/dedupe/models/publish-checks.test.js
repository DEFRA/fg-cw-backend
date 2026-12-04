import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Workflow } from "../../../cases/models/workflow.js";

const read = (path) =>
  JSON.parse(
    readFileSync(new URL(`../../../../test/fixtures/${path}`, import.meta.url)),
  );

// A config version is built into a Workflow before it is used; a dedupe
// page that fails its checks fails the whole version.
const publish = (change = () => {}) => {
  const definition = read("frps-workflow-definition.json");
  definition.code = "water-management";
  definition.pages["clean-the-list"] = read("dedupe-page.json");
  change(definition.pages);
  return Workflow.fromDefinition(definition, "1.0.0");
};

describe("Publishing a dedupe page", () => {
  it("accepts the agreed configuration at pages.clean-the-list", () => {
    const workflow = publish();

    expect(Object.keys(workflow.pagesOfType("dedupe"))).toEqual([
      "clean-the-list",
    ]);
  });

  it("refuses a second dedupe page", () => {
    expect(() =>
      publish((pages) => {
        pages.duplicates = structuredClone(pages["clean-the-list"]);
      }),
    ).toThrow(
      'Invalid Workflow "water-management": it has 2 dedupe pages (clean-the-list, duplicates), only one is allowed',
    );
  });

  it("refuses a scope the workflow does not have, naming the page", () => {
    expect(() =>
      publish((pages) => {
        pages["clean-the-list"][
          "page-type"
        ].configuration.scope.excludeStatuses.push("NOT_A_STATUS");
      }),
    ).toThrow(
      /Invalid Workflow "water-management": page "clean-the-list": .*NOT_A_STATUS not in the stage/,
    );
  });

  it("refuses a page whose configuration breaks a cross-check", () => {
    expect(() =>
      publish((pages) => {
        delete pages["clean-the-list"]["page-type"].configuration.group.data
          .score;
      }),
    ).toThrow(
      /page "clean-the-list": .*group.columns.score: has no matching group.data.score/,
    );
  });

  it("refuses a page id that is not URL-safe", () => {
    expect(() =>
      publish((pages) => {
        pages["Clean The List"] = pages["clean-the-list"];
        delete pages["clean-the-list"];
      }),
    ).toThrow('"Clean The List" is not a URL-safe page id');
  });
});
