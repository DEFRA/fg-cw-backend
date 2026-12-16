import Boom from "@hapi/boom";
import { AccessControl } from "../../common/access-control.js";
import {
  auditActions,
  auditEntities,
  buildAuditSecurity,
} from "../../common/audit-constants.js";
import { buildSecurityContext } from "../../common/audit-security-context.js";
import { createPageResponse } from "../../common/create-page-response.js";
import { jp, resolveJSONPath } from "../../common/resolve-json.js";
import { withAudit } from "../../common/with-audit.js";
import { IdpRoles } from "../../users/models/idp-roles.js";
import { findCasesAtStage } from "../repositories/case.repository.js";
import { getDedupePageRoles } from "./get-dedupe-page-roles.js";
import { loadCaseTypeWorkflow } from "./load-case-type-workflow.js";

const findPage = (workflow, pageId) => {
  const page = workflow.findDedupePage(pageId);

  if (!page) {
    throw Boom.notFound(
      `Page "${pageId}" not found for case type "${workflow.code}"`,
    );
  }

  return page;
};

export const createGroupHref = ({ caseType, pageId, groupKey }) =>
  `/case-types/${encodeURIComponent(caseType)}/${encodeURIComponent(pageId)}/groups/${groupKey}`;

const resolveData = async (data, context) =>
  Object.fromEntries(
    await Promise.all(
      Object.entries(data).map(async ([key, fields]) => [
        key,
        await resolveJSONPath({ root: context, path: fields, row: context }),
      ]),
    ),
  );

const resolveGroupRow = async ({ page, group, caseType }) => {
  const { data, columns } = page.configuration;
  const context = {
    key: group.key,
    cases: group.cases,
    groupHref: createGroupHref({
      caseType,
      pageId: page.pageId,
      groupKey: group.groupKey,
    }),
  };

  const resolvedData = await resolveData(data, context);

  const cells = await Promise.all(
    Object.entries(columns).map(([key, components]) =>
      resolveJSONPath({
        root: context,
        path: components,
        row: { groupHref: context.groupHref, ...resolvedData[key] },
      }),
    ),
  );

  return { data: resolvedData, cells };
};

const sortValue = (row, value) =>
  String(jp({ root: row.data, path: value, row: row.data }) ?? "");

const compareBy =
  ({ value, order }) =>
  (a, b) => {
    const direction = order === "descending" ? -1 : 1;

    return (
      direction *
      sortValue(a, value).localeCompare(sortValue(b, value), "en", {
        numeric: true,
      })
    );
  };

const sortRows = (rows, sort) =>
  rows.toSorted((a, b) =>
    sort.reduce((result, entry) => result || compareBy(entry)(a, b), 0),
  );

const toTableHead = ({ columns, content }) =>
  Object.keys(columns).map((key) => content.headings[key] ?? "");

const viewDedupeList = async ({ user, caseType, pageId }) => {
  const workflow = await loadCaseTypeWorkflow(caseType);
  const page = findPage(workflow, pageId);

  AccessControl.authorise(user, {
    idpRoles: [IdpRoles.ReadWrite],
    appRoles: getDedupePageRoles(workflow, page),
  });

  const { phase, stage, excludeStatuses } = page.scope;
  const cases = await findCasesAtStage({
    workflowCode: workflow.code,
    phaseCode: phase,
    stageCode: stage,
    excludeStatuses,
  });

  const rows = await Promise.all(
    page
      .toGroups(cases)
      .map((group) => resolveGroupRow({ page, group, caseType })),
  );

  const { content, sort = [] } = page.configuration;

  return createPageResponse({
    user,
    data: {
      caseType,
      page: { id: page.pageId, title: page.title },
      content: {
        description: content.description,
        emptyMessage: content.emptyMessage,
        headings: content.headings,
      },
      table: {
        head: toTableHead(page.configuration),
        rows: sortRows(rows, sort).map(({ cells }) => cells),
      },
    },
  });
};

export const viewDedupeListAuditDataBuilder = ([
  { user, caseType, pageId },
]) => ({
  entities: [
    {
      entity: auditEntities.CASE,
      action: auditActions.VIEW_DEDUPE_LIST,
    },
  ],
  details: {
    security: buildSecurityContext(user),
    caseType,
    pageId,
  },
  security: buildAuditSecurity(auditActions.VIEW_DEDUPE_LIST),
  segregationRef: `view-dedupe-list-${user.id}`,
});

export const viewDedupeListUseCase = withAudit(
  viewDedupeList,
  viewDedupeListAuditDataBuilder,
);
