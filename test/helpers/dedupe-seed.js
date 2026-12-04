import { readFile } from "node:fs/promises";
import { Case } from "../../src/cases/models/case.js";
import { CasePhase } from "../../src/cases/models/case-phase.js";
import { CaseSeries } from "../../src/cases/models/case-series.js";
import { Position } from "../../src/cases/models/position.js";
import { Workflow } from "../../src/cases/models/workflow.js";
import { save as saveCase } from "../../src/cases/repositories/case.repository.js";
import { save as saveSeries } from "../../src/cases/repositories/case-series.repository.js";
import { ensureGroupingIndexes } from "../../src/page-types/dedupe/use-cases/prepare-dedupe-pages.js";
import { save as saveWorkflow } from "../../src/cases/repositories/workflow.repository.js";
import { createCaseStage } from "../../src/cases/use-cases/ensure-case-position.use-case.js";
import { db } from "../../src/common/mongo-client.js";
import { AppRole } from "../../src/users/models/app-role.js";
import { IdpRoles } from "../../src/users/models/idp-roles.js";
import { User } from "../../src/users/models/user.js";
import { save as saveUser } from "../../src/users/repositories/user.repository.js";
import { up } from "../../migrations/20261202120000-create-dedupe-issues.js";
import { FetchStatus, seedConfigVersion } from "./config-versions.js";

export const CASE_TYPE = "water-management";
export const PAGE_KEY = "clean-the-list";

export const dedupePage = JSON.parse(
  await readFile(new URL("../fixtures/dedupe-page.json", import.meta.url)),
);

const position = (statusCode = "APPLICATION_RECEIVED") =>
  new Position({
    phaseCode: "PRE_AWARD",
    stageCode: "REVIEW_APPLICATION",
    statusCode,
  });

// The page's `assign.requiredRoles`: who can assign groups and be assigned.
export const LEAD_ROLE = "ROLE_WATER_MANAGEMENT_LEAD";

export const leadRoles = () => ({
  [LEAD_ROLE]: new AppRole({
    name: LEAD_ROLE,
    startDate: "2025-01-01",
    endDate: "2100-01-01",
  }),
});

const item = (label, value) => ({ label, value });

// Synthetic applications: three SBIs with more than one application, one of
// them with a rejected duplicate, plus applications that are not groups.
// Payload paths follow the epic's (illustrative) Water Management paths.
const applications = [
  [
    "WM-300241",
    "244666513",
    "Elmwood Land Co",
    150000,
    82,
    "APPLICATION_RECEIVED",
    [
      item("Reservoir", "Lined reservoir, 12,000 cubic metres"),
      item("Water source", "River abstraction"),
    ],
  ],
  [
    "WM-300242",
    "244666513",
    "Elmwood Land Co",
    95000,
    74,
    "APPLICATION_RECEIVED",
    [
      item("Pipework", "1,200 metres"),
      item("Water source", "River abstraction"),
    ],
  ],
  [
    "WM-300243",
    "244666513",
    "Elmwood Land Co",
    150000,
    82,
    "APPLICATION_REJECTED",
    [item("Reservoir", "Lined reservoir, 12,000 cubic metres")],
  ],
  [
    "WM-300244",
    "824231248",
    "Brook Farm Partners",
    60000,
    68,
    "APPLICATION_RECEIVED",
    [item("Storage tank", "250 cubic metres")],
  ],
  [
    "WM-300245",
    "824231248",
    "Brook Farm Partners",
    62000,
    69,
    "IN_REVIEW",
    [item("Storage tank", "260 cubic metres")],
  ],
  [
    "WM-300246",
    "613048257",
    "Hill Top Estates",
    180000,
    77,
    "APPLICATION_RECEIVED",
    [
      item("Reservoir", "Unlined reservoir, 8,000 cubic metres"),
      item("Pipework", "400 metres"),
    ],
  ],
  [
    "WM-300247",
    "613048257",
    "Hill Top Estates",
    140000,
    71,
    "APPLICATION_RECEIVED",
    [item("Reservoir", "Unlined reservoir, 6,000 cubic metres")],
  ],
  [
    "WM-300248",
    "106284117",
    "Ash Lane Farm",
    40000,
    65,
    "APPLICATION_RECEIVED",
    [item("Storage tank", "120 cubic metres")],
  ],
  [
    "WM-300249",
    "551902344",
    "Meadow End Ltd",
    75000,
    70,
    "APPLICATION_RECEIVED",
    [item("Pipework", "800 metres")],
  ],
];

export const seedDedupePage = async () => {
  const definition = JSON.parse(
    await readFile(
      new URL("../fixtures/frps-workflow-definition.json", import.meta.url),
    ),
  );
  definition.code = CASE_TYPE;
  definition.requiredRoles = { allOf: [], anyOf: [] };
  definition.pages[PAGE_KEY] = structuredClone(dedupePage);
  const workflow = Workflow.fromDefinition(definition, "1.0.0");
  await saveWorkflow(workflow);
  // As publishing the version would.
  await ensureGroupingIndexes(workflow);
  await seedConfigVersion(db, workflow.code, "1.0.0", {
    fetchStatus: FetchStatus.Fetched,
  });

  const user = User.createMock({
    idpId: "df20f4bd-d009-4bf4-b499-46e93e0f005a",
    name: "Test ReaderWriter",
    email: "readerwriter@t.gov.uk",
    appRoles: leadRoles(),
    idpRoles: [IdpRoles.ReadWrite],
  });
  await saveUser(user);
  const colleagues = [];
  // Alex can be assigned groups; Sam does not hold the page's assign role.
  for (const [index, name] of ["Alex Morgan", "Sam Patel"].entries()) {
    const colleague = User.createMock({
      idpId: `0f9c7d2e-5b1a-4c3e-9d8f-00000000000${index}`,
      name,
      email: `${name.toLowerCase().replace(" ", ".")}@example.com`,
      appRoles: index === 0 ? leadRoles() : {},
      idpRoles: [IdpRoles.ReadWrite],
    });
    await saveUser(colleague);
    colleagues.push(colleague);
  }

  const addCase = async ({
    caseRef,
    sbi,
    business,
    value,
    score,
    statusCode,
    items,
    createdAt,
    crn,
    location = { easting: 412345 + score, northing: 287654 - score },
  }) => {
    const at = position(statusCode);
    const payload = {
      submittedAt: createdAt,
      identifiers: { sbi, ...(crn && { crn }) },
      answers: {
        applicant: { business: { name: business } },
        grantAmount: value,
        totalEstimatedCost: Math.round(value / 0.4),
        score,
        projectLocation: location,
        waterSources: items
          .filter(({ label }) => label === "Water source")
          .map(({ value: source }) => source),
        items,
      },
    };
    const stage = await createCaseStage(workflow.getStage(at), { payload });
    const kase = Case.new({
      workflowCode: workflow.code,
      caseRef,
      configVersion: "1.0.0",
      phases: [new CasePhase({ code: at.phaseCode, stages: [stage] })],
      position: at,
      payload,
    });
    kase.createdAt = createdAt;
    await saveCase(kase);
    await saveSeries(
      CaseSeries.new({
        workflowCode: workflow.code,
        caseRef,
        caseId: kase._id,
      }),
    );
    return kase;
  };

  for (const [index, row] of applications.entries()) {
    const [caseRef, sbi, business, value, score, statusCode, items] = row;
    await addCase({
      caseRef,
      sbi,
      business,
      value,
      score,
      statusCode,
      items,
      createdAt: `2026-11-${String(index + 2).padStart(2, "0")}T10:00:00.000Z`,
    });
  }

  await up(db);
  return { user, colleagues, workflow, definition, addCase };
};
