import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Position } from "./position.js";
import { WorkflowComms } from "./workflow-comms.js";
import { WorkflowEndpoint } from "./workflow-endpoint.js";
import { WorkflowExternalAction } from "./workflow-external-action.js";
import { Workflow } from "./workflow.js";

describe("Workflow.fromDefinition", () => {
  const status = (code, targets = []) => ({
    code,
    name: code,
    theme: "INFO",
    description: null,
    interactive: true,
    transitions: targets.map((targetPosition) => ({
      targetPosition,
      checkTasks: false,
      action: null,
    })),
  });

  const stage = (code, statuses) => ({
    code,
    name: code,
    description: null,
    taskGroups: [],
    statuses,
  });

  const definition = (overrides = {}) => ({
    code: "frps-private-beta",
    requiredRoles: { allOf: ["ROLE_SFI_REFORM"], anyOf: [] },
    pages: {
      cases: {
        details: {
          tabs: {
            "case-details": { content: [] },
            calculations: {
              content: [],
              action: { rulesData: "FETCH_RULES" },
            },
          },
        },
      },
    },
    phases: [
      {
        code: "PRE_AWARD",
        name: "Pre award",
        stages: [
          stage("REVIEW", [
            status("RECEIVED", ["PRE_AWARD:REVIEW:APPROVED"]),
            status("APPROVED", ["POST_AWARD:MONITOR:ACTIVE"]),
          ]),
        ],
      },
      {
        code: "POST_AWARD",
        name: "Post award",
        stages: [stage("MONITOR", [status("ACTIVE")])],
      },
    ],
    endpoints: [
      {
        code: "FETCH_RULES_ENDPOINT",
        service: "RULES_ENGINE",
        path: "/api/v1/rules/{runId}",
        method: "GET",
      },
    ],
    externalActions: [
      {
        code: "FETCH_RULES",
        name: "Fetch rules",
        display: false,
        endpoint: { code: "FETCH_RULES_ENDPOINT" },
        target: null,
      },
    ],
    comms: [
      {
        code: "DRAFT_AGREEMENT_READY",
        notifyTemplateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
        recipient: "$.payload.answers.applicant.business.email",
        crn: "$.payload.identifiers.crn",
        sbi: "$.payload.identifiers.sbi",
        personalisation: { caseRef: "$.caseRef" },
      },
    ],
    ...overrides,
  });

  const fromDefinition = (published) => () =>
    Workflow.fromDefinition(published, "1.2.3");

  it.each([
    [
      "task",
      { allOf: ["ROLE_TASK"], anyOf: [] },
      { allOf: ["ROLE_STAGE"], anyOf: [] },
      { allOf: ["ROLE_PHASE"], anyOf: [] },
      "ROLE_TASK",
    ],
    [
      "stage",
      { allOf: [], anyOf: [] },
      { allOf: ["ROLE_STAGE"], anyOf: [] },
      { allOf: ["ROLE_PHASE"], anyOf: [] },
      "ROLE_STAGE",
    ],
    [
      "phase",
      null,
      { allOf: [], anyOf: [] },
      { allOf: ["ROLE_PHASE"], anyOf: [] },
      "ROLE_PHASE",
    ],
    ["case", null, null, { allOf: [], anyOf: [] }, "ROLE_SFI_REFORM"],
  ])(
    "uses the %s roles when they are the closest non-empty requirement",
    (_, taskRoles, stageRoles, phaseRoles, expectedRole) => {
      const published = definition();
      published.phases[0].requiredRoles = phaseRoles;
      published.phases[0].stages[0].requiredRoles = stageRoles;
      const workflow = fromDefinition(published)();
      const position = workflow.getInitialPosition();
      expect(
        workflow.getApplicableRoles(position, { requiredRoles: taskRoles }),
      ).toEqual({ allOf: [expectedRole], anyOf: [] });
    },
  );

  it.each(["phase", "stage"])(
    "rejects malformed %s role requirements",
    (level) => {
      for (const roles of [
        { allOf: [] },
        { anyOf: [] },
        { allOf: ["invalid-role"], anyOf: [] },
        { allOf: [], anyOf: "ROLE_1" },
      ]) {
        const published = definition();
        const target =
          level === "phase"
            ? published.phases[0]
            : published.phases[0].stages[0];
        target.requiredRoles = roles;
        expect(fromDefinition(published)).toThrow(/requiredRoles/);
      }
    },
  );

  it.each([
    undefined,
    null,
    { allOf: [], anyOf: [] },
    { allOf: ["ROLE_1"], anyOf: [] },
  ])("accepts optional and valid phase and stage roles: %j", (roles) => {
    const published = definition();
    published.phases[0].requiredRoles = roles;
    published.phases[0].stages[0].requiredRoles = roles;
    expect(fromDefinition(published)).not.toThrow();
  });

  const withStatuses = (statuses) => {
    const published = definition();
    published.phases[0].stages[0].statuses = statuses;
    return published;
  };

  it("builds a workflow from a published definition", () => {
    const workflow = fromDefinition(definition())();

    expect(workflow).toBeInstanceOf(Workflow);
    expect(workflow.getInitialPosition().toString()).toBe(
      "PRE_AWARD:REVIEW:RECEIVED",
    );
    expect(workflow.findEndpoint("FETCH_RULES_ENDPOINT")).toBeInstanceOf(
      WorkflowEndpoint,
    );
    expect(workflow.findExternalAction("FETCH_RULES")).toBeInstanceOf(
      WorkflowExternalAction,
    );
  });

  // The config catalog owns the version, so a definition cannot set its own.
  it("stamps the version it is given", () => {
    expect(fromDefinition(definition({ version: "9.9.9" }))().version).toBe(
      "1.2.3",
    );
  });

  it("accepts a definition with no endpoints, external actions or tab actions", () => {
    const published = definition({ pages: {} });
    delete published.endpoints;
    delete published.externalActions;

    expect(fromDefinition(published)).not.toThrow();
  });

  it("accepts the published pigs-might-fly definition", () => {
    const published = JSON.parse(
      readFileSync(
        join(
          import.meta.dirname,
          "../../../test/fixtures/workflow-definitions/pigs-might-fly.cw.json",
        ),
        "utf8",
      ),
    );

    expect(fromDefinition(published)).not.toThrow();
  });

  it.each([null, "a string", []])("rejects %j", (published) => {
    expect(fromDefinition(published)).toThrow(/^Invalid Workflow/);
  });

  it.each([
    ["no code", { code: undefined }, '"code" is required'],
    [
      "a code with characters other than letters, digits and hyphens",
      { code: "frps private beta" },
      '"code" with value "frps private beta" fails to match the required pattern',
    ],
    [
      "an _id that is not an ObjectId",
      { _id: "not-an-object-id" },
      '"_id" must only contain hexadecimal characters',
    ],
    [
      "no required roles",
      { requiredRoles: undefined },
      '"requiredRoles" is required',
    ],
    [
      "required roles with no anyOf",
      { requiredRoles: { allOf: [] } },
      '"requiredRoles.anyOf" is required',
    ],
    [
      "a required role that is not a role code",
      { requiredRoles: { allOf: ["role_pmf"], anyOf: [] } },
      '"requiredRoles.allOf[0]" with value "role_pmf" fails to match the required pattern',
    ],
    [
      "phases that are not a list",
      { phases: "PRE_AWARD" },
      '"phases" must be an array',
    ],
    ["no phases", { phases: undefined }, '"phases" is required'],
    ["comms that are null", { comms: null }, '"comms" must be an array'],
  ])("rejects a definition with %s", (_, overrides, reason) => {
    expect(fromDefinition(definition(overrides))).toThrow(reason);
  });

  it.each([
    ["a phase", "phases", "PRE_AWARD"],
    ["an endpoint", "endpoints", "FETCH_RULES_ENDPOINT"],
    ["an external action", "externalActions", "FETCH_RULES"],
    ["a comms", "comms", "DRAFT_AGREEMENT_READY"],
  ])("rejects %s code used twice", (_, key, code) => {
    const published = definition();
    published[key].push(published[key][0]);

    expect(fromDefinition(published)).toThrow(
      `Invalid Workflow "frps-private-beta": "${key}[${published[key].length - 1}]" repeats code "${code}"`,
    );
  });

  it("rejects a phase that its own rules reject", () => {
    const published = withStatuses([status("RECEIVED"), status("RECEIVED")]);

    expect(fromDefinition(published)).toThrow(
      'Invalid WorkflowStage "REVIEW": "statuses[1]" repeats code "RECEIVED"',
    );
  });

  it("rejects an endpoint that its own rules reject", () => {
    const published = definition();
    published.endpoints[0].method = "FETCH";

    expect(fromDefinition(published)).toThrow(
      'Invalid WorkflowEndpoint "FETCH_RULES_ENDPOINT"',
    );
  });

  it("rejects an external action whose endpoint the workflow does not define", () => {
    const published = definition({ endpoints: [] });

    expect(fromDefinition(published)).toThrow(
      'Invalid WorkflowExternalAction "FETCH_RULES": endpoint "FETCH_RULES_ENDPOINT" is not one of the workflow\'s endpoints',
    );
  });

  it("rejects a tab action that names no external action", () => {
    const published = definition();
    published.pages.cases.details.tabs.calculations.action.extra =
      "MISSING_ACTION";

    expect(fromDefinition(published)).toThrow(
      'Invalid Workflow "frps-private-beta": tab "calculations" action "extra" names external action "MISSING_ACTION", which is not defined',
    );
  });

  describe("comms", () => {
    const received = Position.from("PRE_AWARD:REVIEW:RECEIVED");
    const approved = Position.from("PRE_AWARD:REVIEW:APPROVED");

    const sending = (sendComms, overrides = {}) => {
      const published = definition(overrides);
      published.phases[0].stages[0].statuses[0].transitions[0].sendComms =
        sendComms;
      return published;
    };

    it("finds each comms by its code", () => {
      const workflow = fromDefinition(definition())();

      expect(workflow.findComms("DRAFT_AGREEMENT_READY")).toBeInstanceOf(
        WorkflowComms,
      );
      expect(workflow.findComms("NOT_DEFINED")).toBeNull();
    });

    it("finds the comms a transition sends", () => {
      const workflow = fromDefinition(sending(["DRAFT_AGREEMENT_READY"]))();

      const transition = workflow.getTransitionForTargetPosition(
        received,
        approved,
      );

      expect(transition.sendComms).toEqual(["DRAFT_AGREEMENT_READY"]);
      expect(
        transition.sendComms.map((code) => workflow.findComms(code).code),
      ).toEqual(["DRAFT_AGREEMENT_READY"]);
    });

    it("loads a definition with no comms as before, sending nothing", () => {
      const published = definition();
      delete published.comms;

      const workflow = fromDefinition(published)();

      expect(workflow.comms).toBeUndefined();
      expect(workflow.findComms("DRAFT_AGREEMENT_READY")).toBeNull();
      expect(
        workflow.getTransitionForTargetPosition(received, approved).sendComms,
      ).toBeUndefined();
    });

    it("rejects comms that their own rules reject", () => {
      const published = definition();
      published.comms[0].notifyTemplateId = "not-a-uuid";

      expect(fromDefinition(published)).toThrow(
        'Invalid WorkflowComms "DRAFT_AGREEMENT_READY": "notifyTemplateId" must be a UUID in the form xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      );
    });

    it("names comms with no code by their position", () => {
      const published = definition();
      delete published.comms[0].code;

      expect(fromDefinition(published)).toThrow(
        'Invalid Workflow "frps-private-beta": "comms[0].code" is required',
      );
    });

    it("rejects transitions that send comms the workflow does not define, naming each", () => {
      const published = sending(["DRAFT_AGREEMENT_READY", "NOT_DEFINED"]);

      expect(fromDefinition(published)).toThrow(
        'Invalid Workflow "frps-private-beta": it has transitions that send comms it does not define: ' +
          'PRE_AWARD:REVIEW:RECEIVED -> PRE_AWARD:REVIEW:APPROVED sends "NOT_DEFINED"',
      );
    });

    it("rejects a transition that sends comms when the workflow defines none", () => {
      const published = sending(["DRAFT_AGREEMENT_READY"]);
      delete published.comms;

      expect(fromDefinition(published)).toThrow(
        'PRE_AWARD:REVIEW:RECEIVED -> PRE_AWARD:REVIEW:APPROVED sends "DRAFT_AGREEMENT_READY"',
      );
    });

    it("rejects a transition that sends the same comms twice", () => {
      const published = sending([
        "DRAFT_AGREEMENT_READY",
        "DRAFT_AGREEMENT_READY",
      ]);

      expect(fromDefinition(published)).toThrow(
        '"transitions[0].sendComms[1]" repeats "DRAFT_AGREEMENT_READY"',
      );
    });

    it.each([
      ["not a list", "DRAFT_AGREEMENT_READY", "must be an array"],
      ["null", null, "must be an array"],
      ["not upper case codes", ["draft-agreement-ready"], "fails to match"],
    ])("rejects sendComms that is %s", (_, sendComms, reason) => {
      expect(fromDefinition(sending(sendComms))).toThrow(reason);
    });
  });

  describe("dedupe pages", () => {
    const dedupePage = (configOverrides = {}) => ({
      title: "Application checks",
      pageType: "dedupe",
      configuration: {
        content: {
          description: "Groups of applications from the same business.",
          emptyMessage: "There are no applications to check.",
          headings: { details: "Business", assignee: "Who" },
        },
        scope: {
          phase: "PRE_AWARD",
          stage: "REVIEW",
          excludeStatuses: ["APPROVED"],
        },
        groupBy: [{ label: "SBI", value: "$case.payload.identifiers.sbi" }],
        sort: [{ value: "@.details.sbi", order: "descending" }],
        data: { details: { sbi: "@.key.sbi" } },
        columns: {
          details: [{ component: "url", href: "@.groupHref", text: "@.sbi" }],
        },
        ...configOverrides,
      },
    });

    const withDedupe = (pageId, page) => {
      const published = definition();
      published.pages[pageId] = page;
      return published;
    };

    it("accepts a dedupe page beside the case pages", () => {
      const published = withDedupe("application-checks", dedupePage());
      const workflow = fromDefinition(published)();

      expect(workflow.dedupePages()).toEqual([
        expect.objectContaining({
          pageId: "application-checks",
          title: "Application checks",
        }),
      ]);
      expect(workflow.pages.cases).toEqual(definition().pages.cases);
    });

    it("still checks the case details tab actions beside a dedupe page", () => {
      const published = withDedupe("application-checks", dedupePage());
      published.pages.cases.details.tabs.calculations.action.rulesData =
        "MISSING_ACTION";

      expect(fromDefinition(published)).toThrow(
        'tab "calculations" action "rulesData" names external action "MISSING_ACTION", which is not defined',
      );
    });

    it("accepts a dedupe page with no excludeStatuses or sort", () => {
      const page = dedupePage({ sort: undefined });
      delete page.configuration.scope.excludeStatuses;

      const workflow = fromDefinition(withDedupe("application-checks", page))();

      expect(
        workflow.findDedupePage("application-checks").scope.excludeStatuses,
      ).toEqual([]);
    });

    it("leaves a workflow without dedupe pages as it was", () => {
      expect(fromDefinition(definition())().dedupePages()).toEqual([]);
    });

    it.each([
      [
        "content",
        '"pages.application-checks.configuration.content" is required',
      ],
      ["scope", '"pages.application-checks.configuration.scope" is required'],
      [
        "groupBy",
        '"pages.application-checks.configuration.groupBy" is required',
      ],
      ["data", '"pages.application-checks.configuration.data" is required'],
      [
        "columns",
        '"pages.application-checks.configuration.columns" is required',
      ],
    ])("rejects a dedupe page with no %s", (block, reason) => {
      const page = dedupePage();
      delete page.configuration[block];

      expect(fromDefinition(withDedupe("application-checks", page))).toThrow(
        reason,
      );
    });

    it("rejects content with no assignee heading", () => {
      const page = dedupePage();
      delete page.configuration.content.headings.assignee;

      expect(fromDefinition(withDedupe("application-checks", page))).toThrow(
        '"pages.application-checks.configuration.content.headings.assignee" is required',
      );
    });

    it("rejects an unknown pageType", () => {
      const page = { ...dedupePage(), pageType: "report" };

      expect(fromDefinition(withDedupe("application-checks", page))).toThrow(
        '"pages.application-checks.pageType" must be [dedupe]',
      );
    });

    it.each(["phase", "stage"])("rejects a scope.%s given as a list", (key) => {
      const page = dedupePage();
      page.configuration.scope[key] = [page.configuration.scope[key]];

      expect(fromDefinition(withDedupe("application-checks", page))).toThrow(
        `"pages.application-checks.configuration.scope.${key}" must be a string`,
      );
    });

    it("rejects a groupBy value that is not a $case path", () => {
      const page = dedupePage({
        groupBy: [{ label: "SBI", value: "$.payload.identifiers.sbi" }],
      });

      expect(fromDefinition(withDedupe("application-checks", page))).toThrow(
        "fails to match",
      );
    });

    it("rejects a sort order that is not ascending or descending", () => {
      const page = dedupePage({
        sort: [{ value: "@.details.sbi", order: "up" }],
      });

      expect(fromDefinition(withDedupe("application-checks", page))).toThrow(
        '"pages.application-checks.configuration.sort[0].order" must be one of [ascending, descending]',
      );
    });

    it("rejects a page id that is not lower-case and hyphenated", () => {
      expect(
        fromDefinition(withDedupe("Application_Checks", dedupePage())),
      ).toThrow('"pages.Application_Checks" is not allowed');
    });

    it('rejects a dedupe page with the id "cases"', () => {
      const published = definition();
      published.pages.cases = dedupePage();

      expect(fromDefinition(published)).toThrow(
        'Invalid Workflow "frps-private-beta": page "cases" is the case list, so it cannot be a dedupe page',
      );
    });

    it("rejects more than one dedupe page", () => {
      const published = withDedupe("application-checks", dedupePage());
      published.pages["more-checks"] = dedupePage();

      expect(fromDefinition(published)).toThrow(
        'it has more than one dedupe page ("application-checks", "more-checks"), it can have one',
      );
    });

    it("rejects a scope phase the workflow does not have", () => {
      const page = dedupePage();
      page.configuration.scope.phase = "MISSING_PHASE";

      expect(fromDefinition(withDedupe("application-checks", page))).toThrow(
        'page "application-checks" scope.phase "MISSING_PHASE" is not one of its phases',
      );
    });

    it("rejects a scope stage the phase does not have", () => {
      const page = dedupePage();
      page.configuration.scope.stage = "MONITOR";

      expect(fromDefinition(withDedupe("application-checks", page))).toThrow(
        'page "application-checks" scope.stage "MONITOR" is not one of its positions',
      );
    });

    it("rejects an excluded status the stage does not have", () => {
      const page = dedupePage();
      page.configuration.scope.excludeStatuses = ["APPROVED", "REJECTED"];

      expect(fromDefinition(withDedupe("application-checks", page))).toThrow(
        'page "application-checks" scope.excludeStatuses "REJECTED" is not one of its positions',
      );
    });

    it("rejects a column with no matching data", () => {
      const page = dedupePage();
      page.configuration.columns.total = [{ component: "text", text: "@.x" }];

      expect(fromDefinition(withDedupe("application-checks", page))).toThrow(
        'page "application-checks" columns.total has no matching data.total',
      );
    });

    it("rejects groupBy entries whose key names clash", () => {
      const page = dedupePage({
        groupBy: [
          { label: "SBI", value: "$case.payload.identifiers.sbi" },
          { label: "Other SBI", value: "$case.payload.answers.sbi" },
        ],
      });

      expect(fromDefinition(withDedupe("application-checks", page))).toThrow(
        'page "application-checks" groupBy has more than one entry ending in "sbi", so @.key.sbi would clash',
      );
    });

    it("finds no dedupe page for the case list or an unknown id", () => {
      const workflow = fromDefinition(
        withDedupe("application-checks", dedupePage()),
      )();

      expect(workflow.findDedupePage("cases")).toBeNull();
      expect(workflow.findDedupePage("missing")).toBeNull();
      expect(workflow.findDedupePage("toString")).toBeNull();
    });
  });

  it("rejects a definition with no phases in its list", () => {
    expect(fromDefinition(definition({ phases: [] }))).toThrow(
      'Invalid Workflow "frps-private-beta": it has no initial position, its first phase needs a stage with a status',
    );
  });

  it("rejects a first phase with no stages", () => {
    const published = definition();
    published.phases[0].stages = [];

    expect(fromDefinition(published)).toThrow("has no initial position");
  });

  it("rejects a first status with no code", () => {
    expect(
      fromDefinition(
        withStatuses([{ ...status("RECEIVED"), code: undefined }]),
      ),
    ).toThrow('"statuses[0].code" is required');
  });

  it("rejects a first stage with no statuses", () => {
    expect(fromDefinition(withStatuses([]))).toThrow("has no initial position");
  });

  it("rejects transitions to positions the workflow does not contain, naming each", () => {
    const published = withStatuses([
      status("RECEIVED", [
        "PRE_AWARD:REVIEW:MISSING_STATUS",
        "PRE_AWARD:MISSING_STAGE:RECEIVED",
        "MISSING_PHASE:REVIEW:RECEIVED",
        "PRE_AWARD:REVIEW:RECEIVED",
      ]),
    ]);

    expect(fromDefinition(published)).toThrow(
      'Invalid Workflow "frps-private-beta": it has transitions to positions it does not contain: ' +
        "PRE_AWARD:REVIEW:RECEIVED -> PRE_AWARD:REVIEW:MISSING_STATUS, " +
        "PRE_AWARD:REVIEW:RECEIVED -> PRE_AWARD:MISSING_STAGE:RECEIVED, " +
        "PRE_AWARD:REVIEW:RECEIVED -> MISSING_PHASE:REVIEW:RECEIVED",
    );
  });

  // The runtime stores a definition's targets as written, so a partial target
  // that the admin route would resolve moves a case nowhere.
  it("rejects a partial target position", () => {
    const published = withStatuses([status("RECEIVED", ["::RECEIVED"])]);

    expect(fromDefinition(published)).toThrow(
      "PRE_AWARD:REVIEW:RECEIVED -> ::RECEIVED",
    );
  });

  it("fails with a Boom, so the failure is known to be permanent", () => {
    let error;
    try {
      fromDefinition(definition({ phases: [] }))();
    } catch (e) {
      error = e;
    }

    expect(error.isBoom).toBe(true);
  });
});
