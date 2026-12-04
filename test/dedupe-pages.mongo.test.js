import Hapi from "@hapi/hapi";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Position } from "../src/cases/models/position.js";
import { findByCaseRefAndWorkflowCode } from "../src/cases/repositories/case.repository.js";
import { db, mongoClient } from "../src/common/mongo-client.js";
import { requestContext } from "../src/common/request-context.js";
import { setAuditActor } from "../src/common/set-audit-actor.js";
import { Workflow } from "../src/cases/models/workflow.js";
import { pageRoutes } from "../src/pages/pages.routes.js";
import {
  assertGroupingUnchanged,
  ensureGroupingIndexes,
} from "../src/page-types/dedupe/use-cases/prepare-dedupe-pages.js";
import { IdpRoles } from "../src/users/models/idp-roles.js";
import { User } from "../src/users/models/user.js";
import { save as saveUser } from "../src/users/repositories/user.repository.js";
import { CASE_TYPE, PAGE_KEY, seedDedupePage } from "./helpers/dedupe-seed.js";

// Real routes, use cases and repositories against a disposable Mongo
// database. Only authentication is replaced, with the seeded users.
describe("Dedupe pages against MongoDB", () => {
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
  // A status tag shows its label from the configured labelsMap.
  const labelOf = (tag) => tag && (tag.labelsMap?.[tag.text] ?? tag.text);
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
      status: labelOf(of("status")[0]),
      name: paragraphs.find((item) => !item.items)?.text,
      assignedTo: assigned?.items[1].text.trim(),
      notice: of("inset-text")[0]?.text,
      progress: paragraphs.find((item) => /issues resolved/.test(item.text))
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
  const textOf = (cell) =>
    cell.component === "container"
      ? cell.items.map((item) => item.text).join(" ")
      : cell.text;
  // The Items column: one bold "label: value" line per item, as FGP-1680 configures.
  const itemsOf = (cell) =>
    (cell.component === "container" ? cell.items : [cell]).map((line) =>
      line.items.map((item) => item.text).join(""),
    );
  // The Customer contacts section: its rows (date, who, CRM ID, message),
  // or its empty message.
  const contactsOf = (view) => {
    const at = view.components.findIndex(
      (item) => item.text === "Customer contacts",
    );
    const next = view.components[at + 1];
    return next.component === "table"
      ? next.rows.map((cells) => cells.map(textOf))
      : next.text;
  };
  const rowFor = async (sbi) =>
    (await summaryRows()).find((row) => textOf(row.cells[0]).includes(sbi));
  const issuePath = async (sbi) => {
    const href = (await rowFor(sbi)).cells[0].items[0].href;
    return `${page}/issues/${href.split("/issues/")[1]}`;
  };
  // Start and re-open have no page of their own, so they post to the issue
  // page; contact and resolve post to their pages below it.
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
    server.route(pageRoutes);
  });

  beforeEach(async () => {
    await db.dropDatabase();
    seed = await seedDedupePage();
    actor = seed.user;
  });

  afterAll(async () => {
    await server?.stop();
    await db.dropDatabase();
    await mongoClient.close();
  });

  it("adds the dedupe page's tab with the number of open issues", async () => {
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
        badge: { text: "3", label: "Issues not resolved:" },
        current: false,
      },
    ]);
  });

  it("lists one issue per SBI with more than one application", async () => {
    const view = await summary();
    const rows = await summaryRows();

    expect(view.progress).toBe("0 of 3 issues resolved.");
    expect(view.table.head.map(({ text }) => text)).toEqual([
      "Reassign",
      "Issue",
      "Who",
      "Customer contacted",
      "Status",
    ]);
    expect(view.components[1].text).toMatch(/^Where SBIs have more than one/);
    // The epic sorts by SBI, descending.
    expect(rows.map((row) => textOf(row.cells[0]))).toEqual([
      "SBI 824231248 2 applications, £122,000",
      "SBI 613048257 2 applications, £320,000",
      "SBI 244666513 2 applications, £245,000",
    ]);
    expect(rows[0].cells[0].items[0]).toEqual({
      component: "url",
      text: "SBI 824231248",
      href: expect.stringMatching(
        new RegExp(`^/case-types/${CASE_TYPE}/pages/${PAGE_KEY}/issues/`),
      ),
    });
    expect(rows[0].cells[0].items[1].component).toBe("hint");
    expect(rows[0].cells[1]).toEqual({
      component: "text",
      text: "Not assigned",
    });
    expect(textOf(rows[0].cells[2]).trim()).toBe("");
    expect(rows[0].cells[3]).toMatchObject({
      component: "status",
      text: "NOT_STARTED",
      labelsMap: { NOT_STARTED: "Not started" },
      classesMap: { NOT_STARTED: "govuk-tag--blue" },
    });
    expect(rows[0].select).toMatchObject({
      component: "checkbox",
      name: "issue",
      form: "assign-issues",
      label: "Select SBI 824231248",
    });
    expect(
      view.components.find((item) => item.id === "assign-issues").components[0]
        .text,
    ).toBe("Reassign issues");
    expect(await db.collection("dedupe_issues").countDocuments()).toBe(0);
  });

  it("shows the configured columns for each application on an issue", async () => {
    const issue = await get(await issuePath("244666513"));

    expect(issue.heading).toBe("SBI 244666513");
    // As in the prototype, the issue page does not name the business.
    expect(JSON.stringify(issue.components)).not.toContain("Elmwood Land Co");
    expect(issue.status).toBe("Not started");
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
    expect(first[1].text).toBe("E:412427 N:287572");
    expect(first[2].text).toBe("82%");
    expect(first[3].text).toBe("£150,000");
    expect(itemsOf(first[4])).toEqual([
      "Reservoir: Lined reservoir, 12,000 cubic metres",
      "Water source: River abstraction",
    ]);
    expect(first[5].text).toBe("2 Nov 2026");
    expect(first[6]).toEqual({
      component: "text",
      text: "Application Received",
    });
    // Compare and its CSV, as the prototype links them.
    const links = issue.components.find(
      (item) => item.classes === "govuk-body app-group-links",
    ).items;
    expect(
      links.map(({ text, target, download, icon }) => ({
        text,
        target,
        download,
        icon,
      })),
    ).toEqual([
      {
        text: "Compare all applications (opens in new tab)",
        target: "_blank",
        download: undefined,
        icon: undefined,
      },
      {
        text: "Download as CSV",
        target: undefined,
        download: true,
        icon: "csv",
      },
    ]);
    expect(issue.actions).toEqual([
      {
        component: "button",
        name: "command",
        value: "start",
        text: "Start",
      },
    ]);
    expect(contactsOf(issue)).toEqual(
      "The customer has not been contacted about this SBI.",
    );
  });

  it("works an issue through repeat contacts to resolved and re-opens it", async () => {
    await act("244666513", "start");
    const started = await get(await issuePath("244666513"));
    expect(started.status).toBe("In progress");
    expect(started.actions.map(({ text }) => text)).toEqual([
      "Contact customer",
      "Resolve",
    ]);
    expect(started.actions[1].classes).toBe("govuk-button--secondary");
    const stored = () => db.collection("dedupe_issues").findOne();
    expect((await stored()).casesAtStart).toEqual(["WM-300241", "WM-300242"]);

    const form = await get(`${await issuePath("244666513")}/contact`);
    expect(form.heading).toBe("Contact customer");
    expect(form.components[0].text).toBe("SBI 244666513: Elmwood Land Co");

    const missing = await act("244666513", "contact", { crmId: "" }, 400);
    expect(read(missing.data).title).toBe("Contact customer");
    expect(read(missing.data).crmId.errorMessage.text).toBe("Enter the CRM ID");
    expect((await stored()).contacts).toEqual([]);

    const contacted = await act("244666513", "contact", {
      crmId: "CRM-1001",
      note: "Asked which application to keep",
    });
    expect(contacted.redirect).toMatch(/\/issues\/[\w-]+$/);
    // As in the prototype, no success message.
    expect(contacted.notification).toBeUndefined();
    // The existing add-note use case, on every case, each audited as an
    // ordinary note.
    for (const caseRef of ["WM-300241", "WM-300242"]) {
      const kase = await findByCaseRefAndWorkflowCode(caseRef, CASE_TYPE);
      expect(kase.timeline[0].eventType).toBe("NOTE_ADDED");
      expect(kase.timeline[0].comment.text).toBe(
        "Customer contacted\nCRM ID: CRM-1001\nAsked which application to keep",
      );
    }

    // Contact is not a status: it stays In progress and can be repeated.
    const afterContact = await get(await issuePath("244666513"));
    expect(afterContact.status).toBe("In progress");
    expect(afterContact.actions.map(({ text }) => text)).toEqual([
      "Contact customer",
      "Resolve",
    ]);
    await act("244666513", "contact", { crmId: "CRM-1002" });
    const notes = await db
      .collection("outbox")
      .find({ "event.audit.entities.action": "ADD_NOTE_TO_CASE" })
      .toArray();
    expect(notes.length).toBe(4);

    const twice = await get(await issuePath("244666513"));
    expect(twice.status).toBe("In progress");
    expect(contactsOf(twice)).toEqual([
      [expect.any(String), "Test ReaderWriter", "CRM-1002", ""],
      [
        expect.any(String),
        "Test ReaderWriter",
        "CRM-1001",
        "Asked which application to keep",
      ],
    ]);
    const saved = await stored();
    expect(saved.status).toBe("IN_PROGRESS");
    expect(
      saved.contacts.map(({ crmId, note, by }) => [crmId, note, by]),
    ).toEqual([
      [
        "CRM-1001",
        "Asked which application to keep",
        { id: actor.id, name: "Test ReaderWriter" },
      ],
      ["CRM-1002", "", { id: actor.id, name: "Test ReaderWriter" }],
    ]);
    expect(saved.casesAtStart).toEqual(["WM-300241", "WM-300242"]);
    const listRow = await rowFor("244666513");
    expect(textOf(listRow.cells[2])).toMatch(/^✓ \d{1,2} \w{3} \d{4}$/);

    const confirm = await get(`${await issuePath("244666513")}/resolve`);
    expect(confirm.heading).toBe("Are you sure SBI 244666513 is resolved?");
    expect(confirm.components.map((item) => item.text)).toEqual(
      expect.arrayContaining([
        "Elmwood Land Co",
        "It will be set to Resolved and become read only until you re-open it.",
      ]),
    );

    const resolved = await act("244666513", "resolve");
    expect(resolved.notification).toBeUndefined();
    expect(resolved.redirect).toBe(
      `/case-types/${CASE_TYPE}/pages/${PAGE_KEY}`,
    );
    expect((await summary()).progress).toBe("1 of 3 issues resolved.");
    expect(
      (await get(`/types/${CASE_TYPE}/navigation`)).items[1].badge.text,
    ).toBe("2");

    const after = await get(await issuePath("244666513"));
    expect(after.status).toBe("Resolved");
    expect(after.actions.map(({ text, value }) => [text, value])).toEqual([
      ["Re-open", "reopen"],
    ]);
    // A resolved issue cannot be contacted.
    await act("244666513", "contact", { crmId: "CRM-1003" }, 400);

    // Re-open: straight back to In progress, no confirmation, contacts kept.
    const reopened = await act("244666513", "reopen");
    expect(reopened.redirect).toMatch(/\/issues\/[\w-]+$/);
    const back = await get(await issuePath("244666513"));
    expect(back.status).toBe("In progress");
    expect(contactsOf(back)).toHaveLength(2);
    expect((await stored()).history.map(({ type }) => type)).toEqual([
      "START",
      "CONTACT",
      "CONTACT",
      "RESOLVE",
      "REOPEN",
    ]);
  });

  it("saves nothing when the contact form is cancelled", async () => {
    await act("244666513", "start");
    const path = await issuePath("244666513");
    const form = await get(`${path}/contact`);
    const cancel = walk(form.components).find(
      (item) => item.text === "Cancel and return",
    );

    // Cancel is a link back to the issue: it posts nothing.
    expect(cancel).toMatchObject({
      component: "url",
      href: expect.any(String),
    });
    expect(`/types${cancel.href.slice("/case-types".length)}`).toBe(path);
    const before = await db.collection("dedupe_issues").findOne();
    await get(path);
    expect(await db.collection("dedupe_issues").findOne()).toEqual(before);
    expect(before.contacts).toEqual([]);
    expect(
      await db
        .collection("outbox")
        .countDocuments({ "event.audit.entities.action": "ADD_NOTE_TO_CASE" }),
    ).toBe(0);
  });

  const newApplication = (caseRef, sbi, createdAt) =>
    seed.addCase({
      caseRef,
      sbi,
      business: "Hill Top Estates",
      value: 30000,
      score: 60,
      statusCode: "APPLICATION_RECEIVED",
      items: [],
      createdAt,
    });
  const newTagsOf = (issue) =>
    issue.table.rows.map((cells) =>
      cells[0].component === "container"
        ? cells[0].items.map((item) => item.text)
        : [cells[0].text],
    );
  const listTagsOf = async (sbi) => {
    const cell = (await rowFor(sbi)).cells[3];
    return cell.component === "container"
      ? cell.items.map((item) => item.text)
      : [cell.text];
  };

  it("flags an application that arrives after an issue is started", async () => {
    await act("613048257", "start");
    expect(await listTagsOf("613048257")).toEqual(["IN_PROGRESS"]);
    await newApplication("WM-300252", "613048257", "2026-11-22T10:00:00.000Z");

    const issue = await get(await issuePath("613048257"));
    expect(issue.status).toBe("In progress");
    expect(newTagsOf(issue).at(-1)).toEqual(["WM-300252", "New"]);
    expect(newTagsOf(issue).slice(0, -1).flat()).not.toContain("New");
    expect(await listTagsOf("613048257")).toEqual([
      "IN_PROGRESS",
      "New application",
    ]);
    const tag = (await rowFor("613048257")).cells[3].items[1];
    expect(tag).toMatchObject({ component: "status", colour: "orange" });

    // Still new after a contact: contacting does not move the starting point.
    await act("613048257", "contact", { crmId: "CRM-2001" });
    expect(newTagsOf(await get(await issuePath("613048257"))).at(-1)).toEqual([
      "WM-300252",
      "New",
    ]);
  });

  it("flags an application that arrives after a contact", async () => {
    await act("613048257", "start");
    await act("613048257", "contact", { crmId: "CRM-2002" });
    await newApplication("WM-300253", "613048257", "2026-11-23T10:00:00.000Z");

    const issue = await get(await issuePath("613048257"));
    expect(issue.status).toBe("In progress");
    expect(newTagsOf(issue).at(-1)).toEqual(["WM-300253", "New"]);
    expect(await listTagsOf("613048257")).toEqual([
      "IN_PROGRESS",
      "New application",
    ]);
  });

  it("shows no New tags on an issue that has not been started", async () => {
    await newApplication("WM-300254", "613048257", "2026-11-24T10:00:00.000Z");

    const issue = await get(await issuePath("613048257"));
    expect(issue.status).toBe("Not started");
    expect(newTagsOf(issue).flat()).not.toContain("New");
    expect(await listTagsOf("613048257")).toEqual(["NOT_STARTED"]);
  });

  it("refuses a change made against an out of date issue", async () => {
    const path = await issuePath("824231248");
    await call("POST", path, { version: 0, command: "start" });

    const stale = await call("POST", `${path}/resolve`, { version: 0 }, 409);

    expect(stale.data.errorList[0].text).toMatch(/changed by someone else/);
    expect(read(stale.data).status).toBe("In progress");
  });

  it("refuses an action the issue does not offer", async () => {
    const refused = await act("824231248", "resolve", {}, 400);

    expect(read(refused.data).actions[0].value).toBe("start");
    expect(refused.data.errorList).toHaveLength(1);
  });

  it("keeps a resolved issue resolved, but flagged, when an application arrives", async () => {
    const [alex] = seed.colleagues;
    const token = (await rowFor("613048257")).select.value;
    await call("POST", `${page}/assign`, {
      issue: [token],
      assignee: alex.id,
    });
    await act("613048257", "start");
    await act("613048257", "resolve");
    await seed.addCase({
      caseRef: "WM-300250",
      sbi: "613048257",
      business: "Hill Top Estates",
      value: 30000,
      score: 60,
      statusCode: "APPLICATION_RECEIVED",
      items: [],
      createdAt: "2026-11-20T10:00:00.000Z",
    });

    const issue = await get(await issuePath("613048257"));

    // As in the prototype, nothing re-opens it: a caseworker re-opens it by
    // hand. The new application shows in its table.
    expect(issue.status).toBe("Resolved");
    expect(issue.assignedTo).toBe("Alex Morgan");
    expect(issue.notice).toBeUndefined();
    expect(issue.actions.map(({ text }) => text)).toEqual(["Re-open"]);
    expect(issue.table.rows).toHaveLength(3);
    expect(issue.table.rows[2][4].items).toEqual([]);
    expect(newTagsOf(issue).at(-1)).toEqual(["WM-300250", "New"]);
    expect(await listTagsOf("613048257")).toEqual([
      "RESOLVED",
      "New application",
    ]);
    expect((await summary()).progress).toBe("1 of 3 issues resolved.");

    await act("613048257", "reopen");
    const reopened = await get(await issuePath("613048257"));
    expect(reopened.status).toBe("In progress");
    expect(reopened.assignedTo).toBe("Alex Morgan");
    // Re-opening does not move the starting point: it is still new.
    expect(newTagsOf(reopened).at(-1)).toEqual(["WM-300250", "New"]);
  });

  it("keeps a resolved issue resolved when an application is withdrawn", async () => {
    await seed.addCase({
      caseRef: "WM-300251",
      sbi: "613048257",
      business: "Hill Top Estates",
      value: 30000,
      score: 60,
      statusCode: "APPLICATION_RECEIVED",
      items: [],
      createdAt: "2026-11-21T10:00:00.000Z",
    });
    await act("613048257", "start");
    await act("613048257", "resolve");
    await db
      .collection("cases")
      .updateOne(
        { caseRef: "WM-300251" },
        { $set: { currentStatus: "APPLICATION_WITHDRAWN" } },
      );

    const issue = await get(await issuePath("613048257"));

    expect(issue.status).toBe("Resolved");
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
    expect((await summary()).progress).toBe("0 of 2 issues resolved.");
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
      "SBI 824231248: Brook Farm Partners",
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
    const [, sam] = seed.colleagues;
    const token = (await summaryRows())[0].select.value;

    const form = await get(`${page}/assign?issue=${token}`);
    expect(form.assignee.items.map(({ text }) => text)).toEqual([
      "Select a caseworker",
      "Alex Morgan",
      "Test ReaderWriter",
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

  it("only lets users holding the page's assign roles assign", async () => {
    const [, sam] = seed.colleagues;
    const token = (await summaryRows())[0].select.value;
    actor = sam;

    const view = await summary();
    expect(view.table.head[0].text).toBe("Issue");
    expect(view.components.some((item) => item.id === "assign-issues")).toBe(
      false,
    );
    await call("GET", `${page}/assign?issue=${token}`, null, 403);
    await call(
      "POST",
      `${page}/assign`,
      { issue: [token], assignee: sam.id },
      403,
    );
    // Sam can still work a group.
    await act("824231248", "start");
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

  it("shows the badge only when the page asks for it", async () => {
    await db.collection("workflows").updateOne(
      { code: CASE_TYPE },
      {
        $set: {
          [`pages.${PAGE_KEY}.page-type.configuration.content.showBadge`]: false,
        },
      },
    );

    const navigation = await get(`/types/${CASE_TYPE}/navigation`);

    expect(navigation.items[1].badge).toBeUndefined();
  });

  it("answers 404 for an unknown issue or page", async () => {
    await call("GET", `${page}/issues/bm90LWEta2V5`, null, 404);
    await call("GET", `/types/${CASE_TYPE}/pages/other`, null, 404);
    // Only the dedupe page type's own pages exist.
    const path = await issuePath("244666513");
    await call("GET", `${path}/history`, null, 404);
    await call("GET", `${page}/issues`, null, 404);
    await call("GET", `${page}/assign/extra`, null, 404);
    await call("POST", page, { version: 0 }, 405);
  });

  it("locks groupBy once an issue has stored progress", async () => {
    const versionWith = (groupBy, label = "SBI") => {
      const name = groupBy.split(".").at(-1);
      const definition = JSON.parse(
        JSON.stringify(seed.definition).replaceAll(
          "@.key.sbi",
          `@.key.${name}`,
        ),
      );
      definition.pages[PAGE_KEY]["page-type"].configuration.groupBy[0] = {
        label,
        value: groupBy,
      };
      return Workflow.fromDefinition(definition, "1.1.0");
    };
    const regroup = versionWith("$case.payload.business.sbi");
    const rename = versionWith("$case.payload.identifiers.crn");
    const relabel = versionWith(
      "$case.payload.identifiers.sbi",
      "Single business ID",
    );

    // Nothing stored yet: the grouping is still free to change.
    await expect(assertGroupingUnchanged(regroup)).resolves.toBeUndefined();

    await act("824231248", "start");

    await expect(assertGroupingUnchanged(regroup)).rejects.toThrow(
      'page "clean-the-list": groupBy cannot change once issues have stored progress (stored sbi = payload.identifiers.sbi, new sbi = payload.business.sbi)',
    );
    await expect(assertGroupingUnchanged(rename)).rejects.toThrow(
      "groupBy cannot change",
    );
    await expect(assertGroupingUnchanged(relabel)).resolves.toBeUndefined();
    await expect(
      assertGroupingUnchanged(seed.workflow),
    ).resolves.toBeUndefined();
  });

  it("indexes the page's grouping when a version is published", async () => {
    const definition = JSON.parse(
      JSON.stringify(seed.definition).replaceAll("@.key.sbi", "@.key.crn"),
    );
    definition.pages[PAGE_KEY]["page-type"].configuration.groupBy[0].value =
      "$case.payload.identifiers.crn";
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
    // One group's lookup reads that index, not the whole collection.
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

  it("compares a group's applications side by side", async () => {
    const compare = (
      await call("GET", `${await issuePath("244666513")}/compare`)
    ).data;

    expect(compare.title).toBe("Compare the applications for this SBI");
    expect(compare.fullWidth).toBe(true);
    expect(compare.navigation).toBeUndefined();
    expect(compare.components.slice(0, 3).map((item) => item.text)).toEqual([
      "SBI 244666513",
      "Compare the applications for this SBI",
      "Elmwood Land Co: 2 applications. Scroll sideways to see them all.",
    ]);
    const table = compare.components[3];
    expect(table).toMatchObject({
      component: "comparison-table",
      caption: "Applications for SBI 244666513, one column for each case ID",
      emptyValue: "Not asked",
      columns: [{ text: "Case WM-300241" }, { text: "Case WM-300242" }],
    });
    expect(
      table.sections.map(({ title, rows }) => [
        title,
        rows.map(({ label, values }) => [label, ...values]),
      ]),
    ).toEqual([
      [
        "Confirm your details",
        [
          ["Business name", "Elmwood Land Co", "Elmwood Land Co"],
          ["Single business identifier (SBI)", "244666513", "244666513"],
        ],
      ],
      [
        "Project location",
        [
          ["Easting", "412427", "412419"],
          ["Northing", "287572", "287580"],
        ],
      ],
      [
        "Water source",
        [
          [
            "Where the water will come from",
            ["River abstraction"],
            ["River abstraction"],
          ],
        ],
      ],
      [
        "Items and estimated cost",
        [
          ["Total estimated cost", "£375,000", "£237,500"],
          [
            "Grant available (up to 40%, maximum £300,000)",
            "£150,000",
            "£95,000",
          ],
        ],
      ],
    ]);
  });

  it("downloads a group's comparison as CSV", async () => {
    await db
      .collection("cases")
      .updateOne(
        { caseRef: "WM-300242" },
        { $unset: { "payload.answers.waterSources": "" } },
      );

    const { download } = await call(
      "GET",
      `${await issuePath("244666513")}/compare.csv`,
    );

    expect(download.filename).toBe("compare-sbi-244666513.csv");
    expect(download.contentType).toBe("text/csv; charset=utf-8");
    expect(download.content.split("\r\n").slice(0, 7)).toEqual([
      '\ufeff"Section","Question","Case WM-300241","Case WM-300242"',
      '"Confirm your details","Business name","Elmwood Land Co","Elmwood Land Co"',
      '"Confirm your details","Single business identifier (SBI)","244666513","244666513"',
      '"Project location","Easting","412427","412419"',
      '"Project location","Northing","287572","287580"',
      '"Water source","Where the water will come from","River abstraction","Not asked"',
      '"Items and estimated cost","Total estimated cost","£375,000","£237,500"',
    ]);
  });

  it("has no Compare or CSV when the page does not configure them", async () => {
    await db.collection("workflows").updateOne(
      { code: CASE_TYPE },
      {
        $unset: {
          [`pages.${PAGE_KEY}.page-type.configuration.compare`]: "",
          [`pages.${PAGE_KEY}.page-type.configuration.csv`]: "",
        },
      },
    );
    const path = await issuePath("244666513");

    const issue = await get(path);

    expect(
      issue.components.some(
        (item) => item.classes === "govuk-body app-group-links",
      ),
    ).toBe(false);
    await call("GET", `${path}/compare`, null, 404);
    await call("GET", `${path}/compare.csv`, null, 404);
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
