import Hapi from "@hapi/hapi";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Position } from "../src/cases/models/position.js";
import { findByCaseRefAndWorkflowCode } from "../src/cases/repositories/case.repository.js";
import { db, mongoClient } from "../src/common/mongo-client.js";
import { requestContext } from "../src/common/request-context.js";
import { setAuditActor } from "../src/common/set-audit-actor.js";
import { Workflow } from "../src/cases/models/workflow.js";
import { cleanTheListRoutes } from "../src/dedupe/routes/clean-the-list.routes.js";
import {
  assertGroupingUnchanged,
  ensureGroupingIndexes,
} from "../src/dedupe/use-cases/prepare-case-list-pages.js";
import { IdpRoles } from "../src/users/models/idp-roles.js";
import { User } from "../src/users/models/user.js";
import { save as saveUser } from "../src/users/repositories/user.repository.js";
import {
  CASE_TYPE,
  PAGE_KEY,
  seedCleanTheList,
} from "./helpers/clean-the-list-seed.js";

// Real routes, use cases and repositories against a disposable Mongo
// database. Only authentication is replaced, with the seeded users.
describe("Clean the list against MongoDB", () => {
  let server;
  let seed;
  let actor;
  const page = `/types/${CASE_TYPE}/pages/${PAGE_KEY}`;

  const call = async (method, url, payload, status = 200) => {
    const response = await server.inject({
      method,
      url,
      ...(payload && { payload }),
    });
    expect(response.statusCode, response.payload).toBe(status);
    return response.result;
  };
  // Every page is a list of platform components. These read back what the
  // caseworker sees, so the tests check the page rather than its markup.
  const walk = (node, found = []) => {
    if (Array.isArray(node)) node.forEach((item) => walk(item, found));
    else if (node && typeof node === "object") {
      if (node.component) found.push(node);
      walk(node.items, found);
      walk(node.components, found);
    }
    return found;
  };
  const headingText = (heading) =>
    heading.text ?? heading.items[0].text.replace(/:$/, "");
  const actionsIn = (form) =>
    form
      ? walk(form.components).filter((item) => item.component === "button")
      : [];
  const selectedRows = (table) =>
    table?.rows.map(([issue, , remove]) => ({ issue: issue.text, remove }));
  const read = (data) => {
    if (!data.components) return data;
    const all = walk(data.components);
    const of = (component) =>
      all.filter((item) => item.component === component);
    const paragraphs = of("paragraph");
    const actionsForm = of("form").find((form) =>
      form.formAction?.includes("/issues/"),
    );
    const fieldNamed = (name) =>
      all.find((item) => item.name === name && item.component !== "checkbox");
    const assigned = paragraphs.find(
      (item) => item.items?.[0].text === "Assigned to:",
    );
    return {
      ...data,
      heading: headingText(of("heading")[0]),
      table: of("table")[0],
      status: of("status")[0],
      name: paragraphs.find((item) => !item.items)?.text,
      assignedTo: assigned?.items[1].text.trim(),
      notice: of("inset-text")[0]?.text,
      progress: paragraphs.find((item) => /issues completed/.test(item.text))
        ?.text,
      version: actionsForm && Number(actionsForm.hiddenFields[0].value),
      actions: actionsIn(actionsForm),
      crmId: fieldNamed("crmId"),
      assignee: fieldNamed("assignee"),
      rows: selectedRows(
        of("table").find((table) => table.caption === "Selected issues"),
      ),
    };
  };
  const get = async (url, status) =>
    read((await call("GET", url, null, status)).data);
  const summary = () => get(page);
  // Both pages return one platform table; the summary adds a checkbox column
  // first for users who can make changes.
  const summaryRows = async () => {
    const { table } = await summary();
    const selectable = table.head[0].text === "Reassign";
    return table.rows.map((cells) => ({
      select: selectable ? cells[0] : undefined,
      cells: selectable ? cells.slice(1) : cells,
    }));
  };
  const lineText = (paragraph) =>
    paragraph.items.map((item) => item.text).join("");
  const textOf = (cell) =>
    cell.component === "container"
      ? cell.items.map((item) => item.text).join(" ")
      : cell.text;
  const rowFor = async (sbi) =>
    (await summaryRows()).find((row) => textOf(row.cells[0]).includes(sbi));
  const issuePath = async (sbi) => {
    const href = (await rowFor(sbi)).cells[0].items[0].href;
    return `${page}/issues/${href.split("/issues/")[1]}`;
  };
  // Start and re-open have no page of their own, so they post to the issue
  // page; contact and complete post to their configured pages below it.
  const act = async (sbi, action, payload = {}, status = 200) => {
    const path = await issuePath(sbi);
    const { version } = await get(path);
    return ["start", "reopen"].includes(action)
      ? call("POST", path, { version, command: action, ...payload }, status)
      : call("POST", `${path}/${action}`, { version, ...payload }, status);
  };

  beforeAll(async () => {
    await mongoClient.connect();
    server = Hapi.server();
    await server.register(requestContext);
    server.auth.scheme("test-user", () => ({
      authenticate: (_request, h) =>
        h.authenticated({ credentials: { user: actor } }),
    }));
    server.auth.strategy("test-user", "test-user");
    server.auth.default("test-user");
    server.ext("onPostAuth", setAuditActor);
    server.route(cleanTheListRoutes);
  });

  beforeEach(async () => {
    await db.dropDatabase();
    seed = await seedCleanTheList();
    actor = seed.user;
  });

  afterAll(async () => {
    await server?.stop();
    await db.dropDatabase();
    await mongoClient.close();
  });

  it("adds a Clean the list tab with the number of open issues", async () => {
    const navigation = await get(`/types/${CASE_TYPE}/navigation`);

    expect(navigation.items).toEqual([
      {
        id: "cases",
        text: "Cases",
        href: `/case-types/${CASE_TYPE}/cases`,
        current: true,
      },
      {
        id: PAGE_KEY,
        text: "Clean the list",
        href: `/case-types/${CASE_TYPE}/pages/${PAGE_KEY}`,
        badge: { text: "3", label: "Issues not completed:" },
        current: false,
      },
    ]);
  });

  it("lists one issue per SBI with more than one application", async () => {
    const view = await summary();
    const rows = await summaryRows();

    expect(view.progress).toBe("0 of 3 issues completed.");
    expect(view.table.head.map(({ text }) => text)).toEqual([
      "Reassign",
      "Issue",
      "Who",
      "Status",
    ]);
    expect(rows.map((row) => textOf(row.cells[0]))).toEqual([
      "SBI 244666513 2 applications, £245,000",
      "SBI 613048257 2 applications, £320,000",
      "SBI 824231248 2 applications, £122,000",
    ]);
    expect(rows[0].cells[1]).toEqual({
      component: "text",
      text: "Not assigned",
    });
    expect(rows[0].cells[2]).toEqual({
      component: "status",
      text: "Not started",
      colour: "blue",
    });
    expect(rows[0].select).toMatchObject({
      component: "checkbox",
      name: "issue",
      form: "assign-issues",
      label: "Select SBI 244666513",
    });
    expect(await db.collection("dedupe_issues").countDocuments()).toBe(0);
  });

  it("shows the configured columns for each application on an issue", async () => {
    const issue = await get(await issuePath("244666513"));

    expect(issue.heading).toBe("SBI 244666513");
    // As in the prototype, the issue page does not name the business.
    expect(issue.name).toBeUndefined();
    expect(issue.status.text).toBe("Not started");
    expect(issue.table.head.map(({ text }) => text)).toEqual([
      "Case ID",
      "Location",
      "Score (%)",
      "Grant value",
      "Items",
      "Date",
      "Status",
    ]);
    // The rejected WM-300243 shares the SBI but is not part of the issue.
    expect(issue.table.rows.map((cells) => cells[0].text)).toEqual([
      "WM-300241",
      "WM-300242",
    ]);
    const [first] = issue.table.rows;
    expect(first[0].href).toMatch(/^\/cases\/[0-9a-f]{24}$/);
    expect(first[2].text).toBe("82%");
    expect(first[3].text).toBe("£150,000");
    // Platform components only: an empty item's conditional line is dropped.
    expect(first[4].items.map(lineText)).toEqual([
      "Reservoir: Lined reservoir, 12,000 cubic metres",
      "Water source: River abstraction",
    ]);
    expect(first[1].items.map(lineText)).toEqual(["E: 412427", "N: 287572"]);
    expect(first[5].text).toBe("2 Nov 2026");
    expect(issue.table.rows[1][6]).toMatchObject({ component: "status" });
    expect(issue.actions).toEqual([
      {
        component: "button",
        name: "command",
        value: "start",
        text: "Set to In progress",
      },
    ]);
  });

  it("works an issue through contact to completed and re-opens it", async () => {
    await act("244666513", "start");
    const started = await get(await issuePath("244666513"));
    expect(started.status.text).toBe("In progress");
    expect(started.actions.map(({ text }) => text)).toEqual([
      "Contact customer",
      "Completed",
    ]);
    expect(started.actions[1].classes).toBe("govuk-button--secondary");

    const missing = await act("244666513", "contact", { crmId: "" }, 400);
    expect(read(missing.data).title).toBe("Contact customer");
    expect(read(missing.data).crmId.errorMessage.text).toBe("Enter the CRM ID");

    const contacted = await act("244666513", "contact", {
      crmId: "CRM-1001",
      note: "Asked which application to keep",
    });
    expect(contacted.redirect).toMatch(/\/issues\/[\w-]+$/);
    // The existing add-note use case, on every case, with the configured
    // template, each audited as an ordinary note.
    for (const caseRef of ["WM-300241", "WM-300242"]) {
      const kase = await findByCaseRefAndWorkflowCode(caseRef, CASE_TYPE);
      expect(kase.timeline[0].eventType).toBe("NOTE_ADDED");
      expect(kase.timeline[0].comment.text).toBe(
        "Customer contacted\nCRM ID: CRM-1001\nAsked which application to keep",
      );
    }
    const notes = await db
      .collection("outbox")
      .find({ "event.audit.entities.action": "ADD_NOTE_TO_CASE" })
      .toArray();
    expect(notes.length).toBe(2);

    // As in the prototype, no success message.
    expect(contacted.notification).toBeUndefined();
    const afterContact = await get(await issuePath("244666513"));
    expect(afterContact.actions).toEqual([
      expect.objectContaining({ text: "Completed" }),
    ]);
    expect(afterContact.actions[0].classes).toBeUndefined();

    const confirm = await get(`${await issuePath("244666513")}/complete`);
    expect(confirm.heading).toBe("Are you sure SBI 244666513 is completed?");
    expect(confirm.components.map((item) => item.text)).toEqual(
      expect.arrayContaining([
        "Elmwood Land Co",
        "It will be set to Completed and become read only until you re-open it.",
      ]),
    );

    const completed = await act("244666513", "complete");
    expect(completed.notification).toBeUndefined();
    expect(completed.redirect).toBe(
      `/case-types/${CASE_TYPE}/pages/${PAGE_KEY}`,
    );
    expect((await summary()).progress).toBe("1 of 3 issues completed.");
    expect(
      (await get(`/types/${CASE_TYPE}/navigation`)).items[1].badge.text,
    ).toBe("2");

    const after = await get(await issuePath("244666513"));
    expect(after.status.text).toBe("Completed");
    expect(after.actions.map(({ text, value }) => [text, value])).toEqual([
      ["Re-open checks", "reopen"],
    ]);

    // Re-open checks: straight back to In progress, no confirmation.
    const reopened = await act("244666513", "reopen");
    expect(reopened.redirect).toMatch(/\/issues\/[\w-]+$/);
    expect((await get(await issuePath("244666513"))).status.text).toBe(
      "In progress",
    );
    const stored = await db.collection("dedupe_issues").findOne();
    expect(stored.history.map(({ type }) => type)).toEqual([
      "START",
      "CONTACT",
      "COMPLETE",
      "REOPEN",
    ]);
  });

  it("refuses a change made against an out of date issue", async () => {
    const path = await issuePath("824231248");
    await call("POST", path, { version: 0, command: "start" });

    const stale = await call("POST", `${path}/complete`, { version: 0 }, 409);

    expect(stale.data.errorList[0].text).toMatch(/changed by someone else/);
    expect(read(stale.data).status.text).toBe("In progress");
  });

  it("refuses an action the issue does not offer", async () => {
    const refused = await act("824231248", "complete", {}, 400);

    expect(read(refused.data).actions[0].value).toBe("start");
    expect(refused.data.errorList).toHaveLength(1);
  });

  it("keeps a completed issue completed when an application arrives", async () => {
    const [alex] = seed.colleagues;
    const token = (await rowFor("613048257")).select.value;
    await call("POST", `${page}/assign`, {
      issue: [token],
      assignee: alex.id,
    });
    await act("613048257", "start");
    await act("613048257", "complete");
    await seed.addCase({
      caseRef: "WM-300250",
      sbi: "613048257",
      business: "Hill Top Estates",
      value: 30000,
      score: 60,
      statusCode: "APPLICATION_RECEIVED",
      items: {},
      createdAt: "2026-11-20T10:00:00.000Z",
    });

    const issue = await get(await issuePath("613048257"));

    // As in the prototype, nothing re-opens it: a caseworker re-opens it by
    // hand. The new application shows in its table.
    expect(issue.status.text).toBe("Completed");
    expect(issue.assignedTo).toBe("Alex Morgan");
    expect(issue.notice).toBeUndefined();
    expect(issue.actions.map(({ text }) => text)).toEqual(["Re-open checks"]);
    expect(issue.table.rows).toHaveLength(3);
    expect(issue.table.rows[2][4].items).toEqual([]);
    expect((await summary()).progress).toBe("1 of 3 issues completed.");

    await act("613048257", "reopen");
    const reopened = await get(await issuePath("613048257"));
    expect(reopened.status.text).toBe("In progress");
    expect(reopened.assignedTo).toBe("Alex Morgan");
  });

  it("keeps a completed issue completed when an application is withdrawn", async () => {
    await seed.addCase({
      caseRef: "WM-300251",
      sbi: "613048257",
      business: "Hill Top Estates",
      value: 30000,
      score: 60,
      statusCode: "APPLICATION_RECEIVED",
      items: {},
      createdAt: "2026-11-21T10:00:00.000Z",
    });
    await act("613048257", "start");
    await act("613048257", "complete");
    await db
      .collection("cases")
      .updateOne(
        { caseRef: "WM-300251" },
        { $set: { currentStatus: "APPLICATION_WITHDRAWN" } },
      );

    const issue = await get(await issuePath("613048257"));

    expect(issue.status.text).toBe("Completed");
    expect(issue.table.rows).toHaveLength(2);
  });

  it("drops an issue when withdrawals leave it with one live application", async () => {
    await db
      .collection("cases")
      .updateOne(
        { caseRef: "WM-300245" },
        { $set: { currentStatus: "APPLICATION_WITHDRAWN" } },
      );

    expect(await rowFor("824231248")).toBeUndefined();
    expect((await summary()).progress).toBe("0 of 2 issues completed.");
  });

  it("reassigns several issues at once", async () => {
    const [alex] = seed.colleagues;
    const tokens = (await summaryRows())
      .slice(0, 2)
      .map((row) => row.select.value);

    const form = await get(
      `${page}/assign?issue=${tokens[0]}&issue=${tokens[1]}`,
    );
    expect(form.title).toBe("Assign issues");
    expect(form.rows.map(({ issue }) => issue)).toEqual([
      "SBI 244666513: Elmwood Land Co",
      "SBI 613048257: Hill Top Estates",
    ]);
    expect(form.rows[0].remove.href).toBe(
      `/case-types/${CASE_TYPE}/pages/${PAGE_KEY}/assign?issue=${tokens[1]}`,
    );

    const none = await call(
      "POST",
      `${page}/assign`,
      { issue: tokens, assignee: "" },
      400,
    );
    expect(read(none.data).assignee.errorMessage.text).toBe(
      "Select a caseworker",
    );
    expect(none.data.errorList).toEqual([
      { text: "Select a caseworker", href: "#assignee" },
    ]);

    const assigned = await call("POST", `${page}/assign`, {
      issue: tokens,
      assignee: alex.id,
    });
    expect(assigned.notification).toBeUndefined();
    const who = (await summaryRows()).map((row) => row.cells[1].text);
    expect(who).toEqual(["Alex Morgan", "Alex Morgan", "Not assigned"]);
    expect((await get(`${page}/assign?issue=${tokens[0]}`)).title).toBe(
      "Reassign issue",
    );
  });

  it("only offers users holding the page's assign roles", async () => {
    const [alex, sam] = seed.colleagues;
    await db
      .collection("users")
      .updateOne(
        { email: alex.email },
        { $set: { "appRoles.ROLE_WATER_MANAGEMENT_LEAD": {} } },
      );
    await db.collection("workflows").updateOne(
      { code: CASE_TYPE },
      {
        $set: {
          [`pages.case-list.tabs.${PAGE_KEY}.page-type.configuration.pages.assign.requiredRoles`]:
            { allOf: [], anyOf: ["ROLE_WATER_MANAGEMENT_LEAD"] },
        },
      },
    );
    const token = (await summaryRows())[0].select.value;

    const form = await get(`${page}/assign?issue=${token}`);
    expect(form.assignee.items.map(({ text }) => text)).toEqual([
      "Select a caseworker",
      "Alex Morgan",
    ]);
    expect(form.assignee.placeholder).toBe("Start typing a caseworker name");
    const refused = await call(
      "POST",
      `${page}/assign`,
      { issue: [token], assignee: sam.id },
      400,
    );
    expect(read(refused.data).assignee.errorMessage.text).toBe(
      "Select a caseworker from the list",
    );
  });

  it("lets a read-only user see issues but not change them", async () => {
    actor = User.createMock({
      idpId: "1d9b3e5a-7c2f-4a6b-8e0d-000000000099",
      name: "Read Only",
      email: "read.only@example.com",
      appRoles: {},
      idpRoles: [IdpRoles.Read],
    });
    await saveUser(actor);
    const path = await issuePath("244666513");

    expect((await get(path)).actions).toEqual([]);
    expect((await summaryRows())[0].select).toBeUndefined();
    await call("POST", path, { version: 0, command: "start" }, 403);
  });

  it("hides the tab from users without the page's roles", async () => {
    await db.collection("workflows").updateOne(
      { code: CASE_TYPE },
      {
        $set: {
          [`pages.case-list.tabs.${PAGE_KEY}.requiredRoles`]: {
            allOf: ["ROLE_CLEAN_THE_LIST"],
            anyOf: [],
          },
        },
      },
    );

    const navigation = await get(`/types/${CASE_TYPE}/navigation`);

    expect(navigation.items.map(({ id }) => id)).toEqual(["cases"]);
    await call("GET", page, null, 403);
  });

  it("answers 404 for an unknown issue or page", async () => {
    await call("GET", `${page}/issues/bm90LWEta2V5`, null, 404);
    await call("GET", `/types/${CASE_TYPE}/pages/other`, null, 404);
    // Only paths the configured page tree defines exist.
    const path = await issuePath("244666513");
    await call("GET", `${path}/compare`, null, 404);
    await call("GET", `${page}/issues`, null, 404);
    await call("GET", `${page}/assign/extra`, null, 404);
    await call("POST", page, { version: 0 }, 405);
  });

  it("locks groupBy once an issue has stored progress", async () => {
    const versionWith = (change) => {
      const definition = JSON.parse(
        JSON.stringify(seed.definition).replaceAll(
          "@.key.sbi",
          change.renamesTo ? `@.key.${change.renamesTo}` : "@.key.sbi",
        ),
      );
      change(
        definition.pages["case-list"].tabs[PAGE_KEY]["page-type"].configuration
          .groupBy[0],
      );
      return Workflow.fromDefinition(definition, "1.1.0");
    };
    const regroup = versionWith(
      (key) => (key.value = "@.payload.identifiers.crn"),
    );
    const rename = versionWith(
      Object.assign((key) => (key.name = "businessSbi"), {
        renamesTo: "businessSbi",
      }),
    );
    const relabel = versionWith((key) => (key.label = "Single business ID"));

    // Nothing stored yet: the grouping is still free to change.
    await expect(assertGroupingUnchanged(regroup)).resolves.toBeUndefined();

    await act("824231248", "start");

    await expect(assertGroupingUnchanged(regroup)).rejects.toThrow(
      'case list page "clean-the-list": groupBy cannot change once issues have stored progress (stored sbi = payload.identifiers.sbi, new sbi = payload.identifiers.crn)',
    );
    await expect(assertGroupingUnchanged(rename)).rejects.toThrow(
      "groupBy cannot change",
    );
    await expect(assertGroupingUnchanged(relabel)).resolves.toBeUndefined();
    await expect(
      assertGroupingUnchanged(seed.workflow),
    ).resolves.toBeUndefined();
  });

  it("indexes each page's grouping when a version is published", async () => {
    const definition = structuredClone(seed.definition);
    definition.pages["case-list"].tabs[PAGE_KEY][
      "page-type"
    ].configuration.groupBy[0].value = "@.payload.identifiers.crn";
    const regrouped = Workflow.fromDefinition(definition, "1.1.0");
    const indexed = async () =>
      (await db.collection("cases").indexes()).map(({ key }) =>
        Object.keys(key).join(","),
      );

    await ensureGroupingIndexes(regrouped);

    expect(await indexed()).toEqual(
      expect.arrayContaining([
        "workflowCode,currentPhase,currentStage,payload.identifiers.sbi",
        "workflowCode,currentPhase,currentStage,payload.identifiers.crn",
      ]),
    );
    // One issue's lookup reads that index, not the whole collection.
    const plan = await db
      .collection("cases")
      .find({
        workflowCode: CASE_TYPE,
        currentPhase: "PRE_AWARD",
        currentStage: "REVIEW_APPLICATION",
        currentStatus: { $nin: ["APPLICATION_WITHDRAWN"] },
        "payload.identifiers.sbi": { $eq: "244666513" },
      })
      .explain();
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).toContain(
      '"indexName":"workflowCode_1_currentPhase_1_currentStage_1_payload.identifiers.sbi_1"',
    );
  });

  it("pages the list by the configured page size", async () => {
    await db.collection("workflows").updateOne(
      { code: CASE_TYPE },
      {
        $set: {
          [`pages.case-list.tabs.${PAGE_KEY}.page-type.configuration.pages.summary.pageSize`]: 2,
        },
      },
    );
    const sbisOn = async (url) => {
      const view = await get(url);
      return {
        sbis: view.table.rows.map((cells) => textOf(cells[1]).split(" ")[1]),
        showing: view.components.find((item) =>
          /^Showing/.test(item.text ?? ""),
        ).text,
        pager: view.components.find((item) => item.component === "pagination"),
      };
    };

    const first = await sbisOn(page);
    const second = await sbisOn(`${page}?page=2`);

    expect(first.sbis).toEqual(["244666513", "613048257"]);
    expect(first.showing).toBe("Showing 1 to 2 of 3 issues");
    expect(first.pager).toEqual({
      component: "pagination",
      next: { href: `/case-types/${CASE_TYPE}/pages/${PAGE_KEY}?page=2` },
      items: [
        {
          number: 1,
          href: `/case-types/${CASE_TYPE}/pages/${PAGE_KEY}`,
          current: true,
        },
        {
          number: 2,
          href: `/case-types/${CASE_TYPE}/pages/${PAGE_KEY}?page=2`,
          current: false,
        },
      ],
    });
    expect(second.sbis).toEqual(["824231248"]);
    expect(second.showing).toBe("Showing 3 to 3 of 3 issues");
    // Progress and the badge still count every issue.
    expect((await get(`${page}?page=2`)).progress).toBe(
      "0 of 3 issues completed.",
    );
    // Past the end shows the last page.
    expect((await sbisOn(`${page}?page=9`)).sbis).toEqual(["824231248"]);
  });

  it("only groups cases in the configured stage", async () => {
    await db.collection("cases").updateOne(
      { caseRef: "WM-300247" },
      {
        $set: {
          currentStage: new Position({
            phaseCode: "PRE_AWARD",
            stageCode: "REVIEW_OFFER",
            statusCode: "AGREEMENT_DRAFTED",
          }).stageCode,
        },
      },
    );

    const sbis = (await summaryRows()).map((row) => textOf(row.cells[0]));

    expect(sbis.some((text) => text.includes("613048257"))).toBe(false);
  });
});
