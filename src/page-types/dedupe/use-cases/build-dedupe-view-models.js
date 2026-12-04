import {
  interpolate,
  resolveCell,
  sortRows,
} from "../models/dedupe-columns.js";
import { evaluateData } from "../models/dedupe-expressions.js";
import { DedupePage, commandPages } from "../models/dedupe-pages.js";
import { IssueStatus } from "../models/dedupe-process.js";
import { assigneeName, hrefs, issueTitle } from "./dedupe-presentation.js";
import { isOpen } from "./load-issues.js";
import {
  button,
  buttonGroup,
  caption,
  form,
  heading,
  hidden,
  link,
  orderedList,
  pagination,
  paragraph,
  select,
  table,
  text,
  textarea,
  textInput,
} from "../../../pages/use-cases/page-components.js";

// BFF view models for a dedupe page. Every page is the same shape: a
// title, an optional back link and tabs, an error list, and the platform
// components to render. Which pages exist, what they do and the words of
// the process are code; each page's configured content, data and columns
// come from the definition.

export const defaultPageSize = 50;

// What a `$case.` path reads: one application, narrowed to what the
// configuration needs, with its status as the workflow names it.
export const caseContext = (page, member) => ({
  id: member.id,
  caseRef: member.caseRef,
  createdAt: member.createdAt,
  currentStatus: member.statusCode,
  currentStatusName: page.caseStatus(member.statusCode).name,
  payload: member.payload ?? {},
});

// One customer contact as configuration reads it: when, who, the CRM ID
// and the note.
const contactContext = (contact) => ({
  at: contact.at,
  by: contact.by?.name ?? contact.by?.id ?? null,
  crmId: contact.crmId,
  note: contact.note,
});

// What `$group.` reads: the issue's stored state and what is worked out
// from it on read (contacted, the latest contact, new applications). None
// of the worked out values is stored.
export const groupState = (membership, issue) => {
  const newCases = issue.newCaseRefs(membership.caseRefs);
  return {
    assignee: { name: assigneeName(issue) },
    status: issue.status,
    contacts: issue.contactsNewestFirst.map(contactContext),
    contacted: issue.contacted,
    contactCount: issue.contacts.length,
    lastContact: issue.lastContact && contactContext(issue.lastContact),
    newCasesCount: newCases.length,
    hasNewCases: newCases.length > 0,
  };
};

// What the list's data reads: the group (`@.`) and its state (`$group.`).
// Only live cases are members, so every case is active.
const groupContext = (page, membership, issue) => {
  const cases = membership.cases.map((member) => caseContext(page, member));
  return {
    "@": { key: membership.key.values, cases, activeCases: cases },
    $group: groupState(membership, issue),
  };
};

const listData = (page, membership, issue) =>
  evaluateData(
    page.definition.list.data,
    groupContext(page, membership, issue),
  );

// "SBI 244666513: Elmwood Land Co": the group's title, with the business
// name when the list's data has one (`businessName`).
export const issueLabel = (page, membership, issue) => {
  const name = Object.values(listData(page, membership, issue))
    .map((values) => values.businessName)
    .find((value) => typeof value === "string" && value.trim() !== "");
  return [issueTitle(page.definition, membership.key), name]
    .filter(Boolean)
    .join(": ");
};

const businessName = (page, membership, issue) => {
  const label = issueLabel(page, membership, issue);
  const title = issueTitle(page.definition, membership.key);
  return label === title ? null : label.slice(title.length + 2);
};

const errorList = (error) =>
  error
    ? [{ text: error.message, href: `#${error.field ?? "main-content"}` }]
    : [];

const headFor = (columns, headings) =>
  Object.keys(columns).map((column) => ({ text: headings[column] ?? "" }));

const cellsFor = (columns, data, extra = {}) =>
  Object.entries(columns).map(([column, components]) =>
    resolveCell(components, { ...data[column], ...extra }),
  );

// One page of the sorted rows. A page past the end shows the last one.
const pageOf = (rows, size, requested) => {
  const count = Math.max(1, Math.ceil(rows.length / size));
  const number = Math.min(Math.max(1, requested), count);
  const start = (number - 1) * size;
  return { rows: rows.slice(start, start + size), number, count, start };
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

// Bulk reassign is a column the BFF adds for users who can assign.
const selectCell = (page, row, index) => ({
  component: "checkbox",
  id: `issue-${index + 1}`,
  name: "issue",
  form: "assign-issues",
  value: row.key.token,
  label: `Select ${issueTitle(page.definition, row.key)}`,
});

const progress = (content, entries) => {
  if (!content.progressText) return [];
  const resolved = entries.filter((entry) => !isOpen(entry)).length;
  return [
    paragraph(
      String(
        interpolate(content.progressText, {
          total: entries.length,
          resolved,
          completed: resolved,
          open: entries.length - resolved,
        }),
      ),
      "govuk-body govuk-!-margin-bottom-6",
    ),
  ];
};

const listRows = (page, entries) =>
  sortRows(
    entries.map(({ membership, issue }) => ({
      key: membership.key,
      data: listData(page, membership, issue),
      groupHref: hrefs.to(page, DedupePage.GROUP, membership.key),
    })),
    page.definition.list.sort,
    (row) => row.key.hash,
  );

const assignForm = (page) => [
  form({
    id: "assign-issues",
    method: "GET",
    action: hrefs.to(page, DedupePage.ASSIGN),
    components: [
      button({
        text: page.definition.content.assignButtonText ?? "Reassign issues",
      }),
    ],
  }),
];

const listTable = (page, rows, canAssign) => {
  const { list } = page.definition;
  const head = headFor(list.columns, list.headings);
  return table({
    caption: page.title,
    captionClasses: "govuk-visually-hidden",
    head: canAssign
      ? [{ text: list.headings.select ?? "Reassign" }, ...head]
      : head,
    rows: rows.map((row, index) => [
      ...(canAssign ? [selectCell(page, row, index)] : []),
      ...cellsFor(list.columns, row.data, { groupHref: row.groupHref }),
    ]),
  });
};

const emptyList = (content) => [
  paragraph(content.emptyMessage ?? "There are no issues to check."),
];

export const buildListViewModel = ({
  page,
  entries,
  navigation,
  canAssign,
  pageNumber = 1,
  pageSize = defaultPageSize,
}) => {
  const { content } = page.definition;
  const rows = listRows(page, entries);
  const current = pageOf(rows, pageSize, pageNumber);
  const body = rows.length
    ? [
        ...(canAssign ? assignForm(page) : []),
        listTable(page, current.rows, canAssign),
        ...pageControls(page, current, rows.length),
      ]
    : emptyList(content);

  return {
    title: page.title,
    navigation,
    errorList: [],
    components: [
      heading(page.title),
      ...(content.description ? [paragraph(content.description)] : []),
      ...progress(content, entries),
      ...body,
    ],
  };
};

// The actions the group's status offers, in order. A command with a page of
// its own (a form or a confirmation) opens it; the others post straight to
// the group page.
const groupActions = (page, membership, issue) =>
  issue.actions.map(({ command, text: label, variant }) => {
    const classes = variant && `govuk-button--${variant}`;
    return commandPages[command]
      ? button({
          text: label,
          href: hrefs.to(page, commandPages[command], membership.key),
          classes,
        })
      : button({ text: label, classes, name: "command", buttonValue: command });
  });

const actionsForm = (page, membership, issue, canWork) => {
  const actions = canWork ? groupActions(page, membership, issue) : [];
  if (!actions.length) return [];
  return [
    form({
      action: hrefs.to(page, DedupePage.GROUP, membership.key),
      hiddenFields: [hidden("version", issue.version)],
      components: [buttonGroup(actions)],
    }),
  ];
};

// Compare and Download as CSV, side by side, when they are configured.
const compareLinks = (page, key) => {
  const { compare, csv } = page.definition;
  if (!compare) return [];
  return [
    paragraph(
      [
        link(
          "Compare all applications (opens in new tab)",
          hrefs.to(page, DedupePage.COMPARE, key),
          { target: "_blank" },
        ),
        ...(csv
          ? [
              link("Download as CSV", hrefs.to(page, DedupePage.CSV, key), {
                download: true,
                icon: "csv",
              }),
            ]
          : []),
      ],
      "govuk-body app-group-links",
    ),
  ];
};

const groupRows = (page, membership, issue) => {
  const { group } = page.definition;
  const $group = groupState(membership, issue);
  const newCases = new Set(issue.newCaseRefs(membership.caseRefs));
  return sortRows(
    membership.cases.map((member) => ({
      caseRef: member.caseRef,
      data: evaluateData(group.data, {
        $case: caseContext(page, member),
        "@": {
          caseHref: hrefs.case(member.id),
          isExcluded: false,
          isNew: newCases.has(member.caseRef),
        },
        $group,
      }),
    })),
    group.sort,
    (row) => row.caseRef,
  );
};

// The customer contacts recorded on the issue, as the configured table, or
// its empty message when there are none.
const contactsSection = (page, membership, issue) => {
  const { contacts } = page.definition;
  if (!contacts) return [];
  const $group = groupState(membership, issue);
  const rows = sortRows(
    issue.contacts.map((contact, index) => ({
      index: String(index).padStart(6, "0"),
      data: evaluateData(contacts.data, {
        "@": contactContext(contact),
        $group,
      }),
    })),
    contacts.sort,
    (row) => row.index,
  );
  return [
    heading(contacts.heading, { level: 2, size: "m" }),
    rows.length
      ? table({
          caption: contacts.heading,
          captionClasses: "govuk-visually-hidden",
          head: headFor(contacts.columns, contacts.headings),
          rows: rows.map((row) => cellsFor(contacts.columns, row.data)),
        })
      : paragraph(contacts.emptyMessage),
  ];
};

export const buildGroupViewModel = ({
  page,
  membership,
  issue,
  navigation,
  canWork,
}) => {
  const { definition } = page;
  const { group } = definition;
  const title = issueTitle(definition, membership.key);

  return {
    title,
    navigation,
    backLink: {
      href: hrefs.page(page),
      text: `Back to ${page.title.toLowerCase()}`,
    },
    errorList: [],
    components: [
      heading(null, {
        items: [text(`${title}:`), definition.statusTag(issue.status)],
      }),
      paragraph([
        text("Assigned to:", "govuk-!-font-weight-bold"),
        text(` ${assigneeName(issue)}`),
      ]),
      ...compareLinks(page, membership.key),
      table({
        caption: `Applications for ${title}`,
        captionClasses: "govuk-visually-hidden",
        head: headFor(group.columns, group.headings),
        rows: groupRows(page, membership, issue).map((row) =>
          cellsFor(group.columns, row.data),
        ),
      }),
      ...contactsSection(page, membership, issue),
      ...actionsForm(page, membership, issue, canWork),
    ],
  };
};

// The pages a command asks on first. Their words are the process's, so they
// are code, as in the prototype.
const commandPageContent = {
  [DedupePage.CONTACT]: ({ page, membership, issue, values, error }) => ({
    title: "Contact customer",
    caption: issueLabel(page, membership, issue),
    components: [
      orderedList([
        "Write to the customer using the CRM and ask them which applications they would like to take forward.",
        "When you have done this, enter the CRM ID here and add any comments needed.",
      ]),
    ],
    fields: [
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
            text: `This is saved on the issue and as a case note on each of the ${membership.cases.length} applications.`,
          },
          rows: 5,
          value: values.note ?? "",
        },
        error,
      ),
    ],
  }),
  [DedupePage.RESOLVE]: ({ page, membership, issue }) => {
    const name = businessName(page, membership, issue);
    const resolved = page.definition.statusLabel(IssueStatus.RESOLVED);
    return {
      title: `Are you sure ${issueTitle(page.definition, membership.key)} is ${resolved.toLowerCase()}?`,
      components: [
        ...(name ? [paragraph(name)] : []),
        paragraph(
          `It will be set to ${resolved} and become read only until you re-open it.`,
        ),
      ],
      fields: [],
    };
  },
};

// A command's page: its words and fields, then Confirm.
export const buildCommandViewModel = ({
  page,
  pageType,
  membership,
  issue,
  form: values = {},
  error,
}) => {
  const groupHref = hrefs.to(page, DedupePage.GROUP, membership.key);
  const content = commandPageContent[pageType]({
    page,
    membership,
    issue,
    values,
    error,
  });
  return {
    title: content.title,
    backLink: { href: groupHref, text: "Back" },
    errorList: errorList(error),
    components: [
      ...(content.caption ? [caption(content.caption)] : []),
      heading(content.title),
      ...content.components,
      form({
        action: hrefs.to(page, pageType, membership.key),
        hiddenFields: [hidden("version", issue.version)],
        components: [
          ...content.fields,
          buttonGroup([
            button({ text: "Confirm" }),
            link("Cancel and return", groupHref),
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
      autocomplete: true,
      placeholder: "Start typing a caseworker name",
      items: [
        { value: "", text: "Select a caseworker" },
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
  entries,
  users,
  form: values = {},
  error,
}) => {
  const anyAssigned = entries.some(({ issue }) => issue.assignee);
  const verb = anyAssigned ? "Reassign" : "Assign";
  const noun = entries.length === 1 ? "issue" : "issues";
  const tokens = entries.map(({ membership }) => membership.key.token);
  const listHref = hrefs.page(page);
  const assignHref = hrefs.to(page, DedupePage.ASSIGN);
  const without = (token) =>
    `${assignHref}?${tokens
      .filter((other) => other !== token)
      .map((other) => `issue=${other}`)
      .join("&")}`;
  const title = `${verb} ${noun}`;

  const body = entries.length
    ? [
        selectedTable(page, entries, without),
        form({
          action: assignHref,
          hiddenFields: tokens.map((token) => hidden("issue", token)),
          components: [
            caseworkerPicker(users, values, error),
            buttonGroup([button({ text: verb }), link("Cancel", listHref)]),
          ],
        }),
      ]
    : [
        paragraph([
          text("No issues were selected. "),
          link(`Return to ${page.title.toLowerCase()}`, listHref),
          text(" and tick one or more, then choose Assign."),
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
