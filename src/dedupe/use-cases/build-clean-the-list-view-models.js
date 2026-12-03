import { resolveJSONPath } from "../../common/resolve-json.js";
import {
  buildFieldRow,
  evaluateField,
  resolveTable,
  sortRows,
} from "./build-configured-table.js";
import {
  hrefs,
  issueStatusComponent,
  issueStatusView,
  issueTitle,
} from "./dedupe-presentation.js";
import { isOpen } from "./load-issues.js";
import {
  button,
  buttonGroup,
  caption,
  form,
  heading,
  hidden,
  insetText,
  link,
  pagination,
  paragraph,
  select,
  table,
  text,
  textarea,
  textInput,
} from "./page-components.js";

// BFF view models for Clean the list. Every page is the same shape: a
// title, an optional back link and tabs, an error list, and the platform
// components to render. The page's type decides the interactive parts (its
// table, form and actions); its configured `title` and `content` decide the
// words around them.

const assigneeName = (issue) => issue.assignee?.name ?? "Not assigned";

// What the configured fields read. The summary's subject is the issue; the
// issue page's subject is one application, which can also see its issue.
const subjectsFor = (page, membership, issue) => {
  const subject = {
    key: membership.key.values,
    status: issueStatusView(
      page.definition.journey,
      issue.statusFor(membership),
    ),
    assignee: { name: assigneeName(issue) },
  };
  const toCase = (member) => ({
    id: member.id,
    caseRef: member.caseRef,
    createdAt: member.createdAt,
    status: page.caseStatus(member.statusCode),
    payload: member.payload ?? {},
    issue: subject,
  });
  subject.cases = membership.cases.map(toCase);
  return subject;
};

const issueName = (page, membership, issue) =>
  page.definition.issueName
    ? evaluateField(
        page.definition.issueName,
        subjectsFor(page, membership, issue),
      )
    : null;

const issueLabel = (page, membership, issue) =>
  [
    issueTitle(page.definition, membership.key),
    issueName(page, membership, issue),
  ]
    .filter(Boolean)
    .join(": ");

// What a page's configured title and content read with `@.`. The names are
// checked at publish time (`pageContentFields`).
const issueContentSubject = (page, membership, issue) => ({
  title: issueTitle(page.definition, membership.key),
  name: issueName(page, membership, issue) ?? "",
  status: page.definition.journey.status(issue.statusFor(membership)).text,
  assignee: assigneeName(issue),
  applications: membership.cases.length,
});

// The page's configured content, resolved by the platform against the
// page's subject. A conditional left out resolves to nothing.
const configuredContent = async (node, subject) => {
  if (!node.config.content) return [];
  const resolved = await resolveJSONPath({
    root: {},
    row: subject,
    path: node.config.content,
  });
  return resolved.filter(Boolean);
};

const configuredTitle = async (node, subject, fallback) =>
  node.config.title
    ? resolveJSONPath({ root: {}, row: subject, path: node.config.title })
    : fallback;

// A page's parent, where its back and cancel links go.
const parentHref = (page, node, key) =>
  hrefs.to(page, page.definition.pages.parentOf(node), key);

// Where a list row links, by the configured page id.
const rowLinkTarget = (page, node) =>
  page.definition.pages.get(node.config.rowLink.page);

const errorList = (error) =>
  error
    ? [{ text: error.message, href: `#${error.field ?? "main-content"}` }]
    : [];

const cancelLink = (textValue, href) => link(textValue, href);

// Bulk reassign is a column the BFF adds for users who can make changes.
const withSelectColumn = (resolved, rows, page) => ({
  ...resolved,
  head: [{ text: "Reassign" }, ...resolved.head],
  rows: resolved.rows.map((cells, index) => [
    {
      component: "checkbox",
      id: `issue-${index + 1}`,
      name: "issue",
      form: "assign-issues",
      value: rows[index].key.token,
      label: `Select ${issueTitle(page.definition, rows[index].key)}`,
    },
    ...cells,
  ]),
});

export const defaultPageSize = 50;

// One page of the sorted rows. A page past the end shows the last one.
const pageOf = (rows, size, requested) => {
  const count = Math.max(1, Math.ceil(rows.length / size));
  const number = Math.min(Math.max(1, requested), count);
  const start = (number - 1) * size;
  return {
    rows: rows.slice(start, start + size),
    number,
    count,
    start,
  };
};

const pageControls = (page, current, total) => {
  if (current.count === 1) return [];
  const href = (number) =>
    number === 1 ? hrefs.page(page) : `${hrefs.page(page)}?page=${number}`;
  const items = Array.from({ length: current.count }, (_, index) => ({
    number: index + 1,
    href: href(index + 1),
    current: index + 1 === current.number,
  }));
  return [
    paragraph(
      `Showing ${current.start + 1} to ${current.start + current.rows.length} of ${total} issues`,
    ),
    pagination({
      previous: current.number > 1 && href(current.number - 1),
      next: current.number < current.count && href(current.number + 1),
      items,
    }),
  ];
};

export const buildSummaryViewModel = async ({
  page,
  node,
  entries,
  navigation,
  canWork,
  pageNumber = 1,
}) => {
  const definition = node.table;
  const target = node.config.rowLink && rowLinkTarget(page, node);
  const selectTo = canWork && node.config.select;
  const rows = sortRows(
    entries.map(({ membership, issue }) => ({
      ...buildFieldRow(
        definition,
        subjectsFor(page, membership, issue),
        target && hrefs.to(page, target, membership.key),
      ),
      key: membership.key,
    })),
    definition,
    (row) => row.key.hash,
  );
  const current = pageOf(
    rows,
    node.config.pageSize ?? defaultPageSize,
    pageNumber,
  );
  const resolved = await resolveTable(definition, current.rows, {
    caption: page.title,
  });
  const subject = {
    total: entries.length,
    resolved: entries.filter((entry) => !isOpen(entry)).length,
  };

  return {
    title: page.title,
    navigation,
    errorList: [],
    components: [
      heading(page.title),
      ...(await configuredContent(node, subject)),
      ...(selectTo
        ? [
            form({
              id: "assign-issues",
              method: "GET",
              action: hrefs.to(page, page.definition.pages.get(selectTo.page)),
              components: [button({ text: selectTo.text })],
            }),
          ]
        : []),
      ...(rows.length
        ? [
            table(
              selectTo
                ? withSelectColumn(resolved, current.rows, page)
                : resolved,
            ),
            ...pageControls(page, current, rows.length),
          ]
        : [paragraph("There are no issues to check.")]),
    ],
  };
};

// The configured actions for the issue's status, in their configured order.
// A command with a configured page (a form or a confirmation) opens it; one
// without posts straight to the issue page.
const issueActions = (page, membership, issue) =>
  issue.actionsFor(membership).map(({ command, text: label, variant }) => {
    const commandPage = page.definition.pages.commandPage(command);
    const classes = variant && `govuk-button--${variant}`;
    return commandPage
      ? button({
          text: label,
          href: hrefs.to(page, commandPage, membership.key),
          classes,
        })
      : button({ text: label, classes, name: "command", buttonValue: command });
  });

const actionsForm = (page, node, membership, issue, canWork) => {
  const actions = canWork ? issueActions(page, membership, issue) : [];
  if (!actions.length) return [];
  return [
    form({
      action: hrefs.to(page, node, membership.key),
      hiddenFields: [hidden("version", issue.version)],
      components: [buttonGroup(actions)],
    }),
  ];
};

export const buildIssueViewModel = async ({
  page,
  node,
  membership,
  issue,
  navigation,
  canWork,
}) => {
  const definition = node.table;
  const subject = subjectsFor(page, membership, issue);
  const rows = sortRows(
    subject.cases.map((kase) => ({
      ...buildFieldRow(definition, kase, hrefs.case(kase.id)),
      caseRef: kase.caseRef,
    })),
    definition,
    (row) => row.caseRef,
  );
  const title = issueTitle(page.definition, membership.key);
  const name = issueName(page, membership, issue);
  const status = issue.statusFor(membership);

  return {
    title,
    navigation,
    backLink: {
      href: parentHref(page, node, membership.key),
      text: `Back to ${page.title.toLowerCase()}`,
    },
    errorList: [],
    components: [
      heading(null, {
        items: [
          text(`${title}:`),
          issueStatusComponent(page.definition.journey, status),
        ],
      }),
      ...(name ? [paragraph(name)] : []),
      paragraph([
        text("Assigned to:", "govuk-!-font-weight-bold"),
        text(` ${assigneeName(issue)}`),
      ]),
      ...(issue.needsRecheck(membership)
        ? [
            insetText(
              "A new application has been added since this issue was resolved. Check it, then mark the issue resolved again.",
            ),
          ]
        : []),
      ...(await configuredContent(
        node,
        issueContentSubject(page, membership, issue),
      )),
      table(
        await resolveTable(definition, rows, {
          caption: `Applications for ${title}`,
        }),
      ),
      ...actionsForm(page, node, membership, issue, canWork),
    ],
  };
};

// What each command's page asks for before it runs. The page's words come
// from its configured title and content.
const commandFields = {
  contact: ({ membership, values, error }) => [
    textInput(
      {
        id: "crmId",
        name: "crmId",
        label: { text: "CRM ID", classes: "govuk-label--s" },
        classes: "govuk-input--width-20",
        attributes: { maxlength: "40", autocomplete: "off" },
        value: values.crmId ?? "",
      },
      error,
    ),
    textarea(
      {
        id: "note",
        name: "note",
        label: { text: "Note (optional)", classes: "govuk-label--s" },
        hint: {
          text: `This is saved as a case note on each of the ${membership.cases.length} applications.`,
        },
        rows: 5,
        value: values.note ?? "",
      },
      error,
    ),
  ],
  resolve: () => [],
};

// A command's page: the configured title and content, the fields the
// command needs, and Confirm, under the issue as a caption.
export const buildCommandViewModel = async ({
  page,
  node,
  membership,
  issue,
  form: values = {},
  error,
}) => {
  const issueHref = parentHref(page, node, membership.key);
  const subject = issueContentSubject(page, membership, issue);
  const title = await configuredTitle(node, subject, subject.title);
  return {
    title,
    backLink: { href: issueHref, text: "Back" },
    errorList: errorList(error),
    components: [
      caption(issueLabel(page, membership, issue)),
      heading(title),
      ...(await configuredContent(node, subject)),
      form({
        action: hrefs.to(page, node, membership.key),
        hiddenFields: [hidden("version", issue.version)],
        components: [
          ...commandFields[node.command]({ membership, values, error }),
          buttonGroup([
            button({ text: "Confirm" }),
            cancelLink("Cancel and return", issueHref),
          ]),
        ],
      }),
    ],
  };
};

const selectedTable = (page, entries, without) =>
  table({
    caption: "Selected issues",
    captionClasses: "govuk-visually-hidden",
    head: [
      { text: "Issue" },
      { text: "Current assignee" },
      {
        component: "text",
        text: "Actions",
        classes: "govuk-visually-hidden",
      },
    ],
    rows: entries.map(({ membership, issue }) => [
      text(issueLabel(page, membership, issue)),
      text(assigneeName(issue)),
      link("Remove", without(membership.key.token), {
        visuallyHiddenText: ` ${issueTitle(page.definition, membership.key)} from the list`,
      }),
    ]),
  });

const caseworkerPicker = (users, values, error) =>
  select(
    {
      id: "assignee",
      name: "assignee",
      label: { text: "Caseworker", classes: "govuk-label--s" },
      hint: { text: "Start typing a name, or pick from the list." },
      autocomplete: true,
      items: [
        { value: "", text: "" },
        ...users.map((user) => ({
          value: user.id,
          text: user.name,
          selected: user.id === values.assignee,
        })),
      ],
    },
    error,
  );

export const buildAssignViewModel = ({
  page,
  node,
  entries,
  users,
  form: values = {},
  error,
}) => {
  const anyAssigned = entries.some(({ issue }) => issue.assignee);
  const verb = anyAssigned ? "Reassign" : "Assign";
  const noun = entries.length === 1 ? "issue" : "issues";
  const tokens = entries.map(({ membership }) => membership.key.token);
  const listHref = parentHref(page, node);
  const without = (token) =>
    `${hrefs.to(page, node)}?${tokens
      .filter((other) => other !== token)
      .map((other) => `issue=${other}`)
      .join("&")}`;
  const title = `${verb} ${noun}`;

  const body = entries.length
    ? [
        insetText(`${verb}ing ${entries.length} selected ${noun}.`),
        selectedTable(page, entries, without),
        form({
          action: hrefs.to(page, node),
          hiddenFields: tokens.map((token) => hidden("issue", token)),
          components: [
            caseworkerPicker(users, values, error),
            buttonGroup([
              button({ text: verb }),
              cancelLink("Cancel", listHref),
            ]),
          ],
        }),
      ]
    : [
        paragraph([
          text(
            "No issues were selected. Return to the list, select one or more issues, then choose Reassign issues. ",
          ),
          link("Return to the list", listHref),
        ]),
      ];

  return {
    title,
    backLink: {
      href: listHref,
      text: `Back to ${page.title.toLowerCase()}`,
    },
    errorList: errorList(error),
    components: [heading(title), ...body],
  };
};
