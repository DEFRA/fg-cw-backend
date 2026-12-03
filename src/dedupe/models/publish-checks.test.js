import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Workflow } from "../../cases/models/workflow.js";

const read = (path) =>
  JSON.parse(
    readFileSync(new URL(`../../../test/fixtures/${path}`, import.meta.url)),
  );

// A config version is built into a Workflow before it is used; a Clean the
// list page that fails its checks fails the whole version.
const publish = (change = () => {}) => {
  const definition = read("frps-workflow-definition.json");
  const tab = read("clean-the-list-page.json");
  change(tab["page-type"].configuration);
  definition.code = "water-management";
  definition.pages["case-list"] = { tabs: { "clean-the-list": tab } };
  return Workflow.fromDefinition(definition, "1.0.0");
};

describe("Publishing a Clean the list page", () => {
  it("accepts the agreed configuration", () => {
    expect(() => publish()).not.toThrow();
  });

  it("refuses a version whose journey could strand an issue", () => {
    expect(() =>
      publish((c) => {
        c.journey.actions.CONTACTED_CUSTOMER = [];
      }),
    ).toThrow(
      /Invalid Workflow "water-management": case list page "clean-the-list": .*CONTACTED_CUSTOMER has no action leading out of it/,
    );
  });
});
