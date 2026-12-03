import { InvalidDefinitionError } from "./dedupe-errors.js";
import { IssueCommand } from "./issue-journey.js";

// The kinds of page a Clean the list configuration can define. The kind
// decides what the page shows and does; the configuration decides which
// pages exist, how they nest and where their rows link.
export const PageType = Object.freeze({
  // The list of issues. The root page, shown as the tab.
  ISSUE_LIST: "issue-list",
  // One issue: its applications and the journey's actions.
  ISSUE: "issue",
  // Assign the issues selected on a list.
  ASSIGN: "assign",
  // A command that asks for something first: a form or a confirmation.
  COMMAND: "command",
});

// Pages about one issue take its grouping key from the URL. Their children
// inherit it, so a page below the issue page needs no key of its own.
const groupScoped = new Set([PageType.ISSUE, PageType.COMMAND]);

const allowedParents = {
  [PageType.ISSUE_LIST]: [],
  [PageType.ISSUE]: [PageType.ISSUE_LIST],
  [PageType.ASSIGN]: [PageType.ISSUE_LIST],
  [PageType.COMMAND]: [PageType.ISSUE],
};

// What a page's rows are, and so what a row link can carry.
const rowsOf = {
  [PageType.ISSUE_LIST]: "issue",
  [PageType.ISSUE]: "application",
};

// Platform pages a row may link to by name; the code builds their URLs.
export const casePages = Object.freeze({ "case-details": "case-details" });

// Commands that cannot run without a page, because they need input.
const commandsNeedingPage = new Set([IssueCommand.CONTACT]);

const invalid = (location, message) => {
  throw new InvalidDefinitionError(
    `Invalid Clean the list configuration at ${location}: ${message}`,
  );
};

export class PageNode {
  constructor({ id, type, parent, config, table }) {
    this.id = id;
    this.type = type;
    this.parent = parent;
    this.config = config;
    this.table = table;
  }

  get needsKey() {
    return groupScoped.has(this.type);
  }

  get command() {
    return this.config.command ?? null;
  }
}

// The configured pages as a tree rooted at the tab. Code builds every URL
// from it: a page's URL is its parent's plus its id, plus the issue's token
// where the page is the first in its line to be about one issue.
export class PageTree {
  #pages;

  constructor(pages) {
    this.#pages = pages;
  }

  // `compileTable(table, rows, location)` compiles a page's table for the
  // kind of rows the page shows.
  static compile(config, journey, compileTable) {
    const pages = new Map(
      Object.entries(config).map(([id, page]) => [
        id,
        new PageNode({
          id,
          type: page.type,
          parent: page.parent ?? null,
          config: page,
          table: page.table
            ? compileTable(page.table, rowsOf[page.type], `pages.${id}.table`)
            : null,
        }),
      ]),
    );
    const tree = new PageTree(pages);
    tree.#assertOneRoot();
    tree.#assertParents();
    tree.#assertNoCycles();
    tree.#assertLinks();
    tree.#assertCommands(journey);
    return tree;
  }

  #assertOneRoot() {
    const roots = this.all.filter((page) => !page.parent);
    if (roots.length !== 1) {
      invalid(
        "pages",
        `there must be exactly one root page (the tab), found ${roots.length}: ${roots.map(({ id }) => id).join(", ") || "none"}`,
      );
    }
    if (roots[0].type !== PageType.ISSUE_LIST) {
      invalid(`pages.${roots[0].id}`, "the root page must be an issue-list");
    }
  }

  #assertParents() {
    for (const page of this.all) {
      if (!page.parent) continue;
      const parent = this.#pages.get(page.parent);
      if (!parent) {
        invalid(`pages.${page.id}.parent`, `${page.parent} is not a page`);
      }
      if (!allowedParents[page.type].includes(parent.type)) {
        invalid(
          `pages.${page.id}.parent`,
          `a ${page.type} page cannot sit below a ${parent.type} page`,
        );
      }
    }
  }

  #assertNoCycles() {
    for (const page of this.all) {
      const seen = new Set([page.id]);
      for (let at = page.parent; at; at = this.#pages.get(at).parent) {
        if (seen.has(at)) {
          invalid(`pages.${page.id}.parent`, `pages loop back to ${at}`);
        }
        seen.add(at);
      }
    }
  }

  // A link must lead to a page that exists and that its row can open: an
  // issue row opens a page about one issue, an application row opens the
  // case. A table that shows `@.href` needs a row link to fill it.
  #assertLinks() {
    for (const page of this.all) {
      const { rowLink, select } = page.config;
      const location = `pages.${page.id}`;
      if (page.table?.usesHref && !rowLink) {
        invalid(`${location}.table`, "uses @.href but the page has no rowLink");
      }
      if (rowLink) this.#assertRowLink(page, rowLink, `${location}.rowLink`);
      if (select) this.#assertSelect(page, select, `${location}.select`);
    }
  }

  #assertSelect(page, select, location) {
    const target = this.#target(select.page, `${location}.page`);
    if (page.type !== PageType.ISSUE_LIST || target.type !== PageType.ASSIGN) {
      invalid(location, "selected issues can only go to an assign page");
    }
  }

  #assertRowLink(page, rowLink, location) {
    const rows = rowsOf[page.type];
    if (!rows) invalid(location, `a ${page.type} page has no rows to link`);
    if (rows === "application") {
      if (!rowLink.case) {
        invalid(location, "application rows can only link to a case page");
      }
      if (!Object.hasOwn(casePages, rowLink.case)) {
        invalid(location, `${rowLink.case} is not a case page`);
      }
      return;
    }
    if (!rowLink.page) invalid(location, "issue rows link to a page");
    const target = this.#target(rowLink.page, `${location}.page`);
    if (!target.needsKey) {
      invalid(
        location,
        `${target.id} is not about one issue, so an issue row cannot open it`,
      );
    }
  }

  #target(id, location) {
    const target = this.#pages.get(id);
    if (!target) invalid(location, `${id} is not a page`);
    return target;
  }

  // Each command has at most one page. A command that needs input (contact)
  // must have one if any status offers it.
  #assertCommands(journey) {
    const seen = new Map();
    for (const page of this.all.filter(
      (item) => item.type === PageType.COMMAND,
    )) {
      if (!page.command)
        invalid(`pages.${page.id}`, "a command page names its command");
      if (seen.has(page.command)) {
        invalid(
          `pages.${page.id}.command`,
          `${page.command} already has page ${seen.get(page.command)}`,
        );
      }
      seen.set(page.command, page.id);
    }
    for (const command of commandsNeedingPage) {
      if (journey.isOffered(command) && !seen.has(command)) {
        invalid("pages", `${command} is offered but has no command page`);
      }
    }
  }

  get all() {
    return [...this.#pages.values()];
  }

  get root() {
    return this.all.find((page) => !page.parent);
  }

  get(id) {
    return this.#pages.get(id);
  }

  parentOf(page) {
    return page.parent ? this.#pages.get(page.parent) : null;
  }

  childrenOf(page) {
    return this.all.filter((child) => child.parent === page.id);
  }

  commandPage(command) {
    return this.all.find((page) => page.command === command) ?? null;
  }

  // Root first.
  lineOf(page) {
    const line = [];
    for (let at = page; at; at = this.parentOf(at)) line.unshift(at);
    return line;
  }

  // The path below the tab: each page's id, then the token after the first
  // page in the line that is about one issue.
  segmentsFor(page, token) {
    const segments = [];
    let keyed = false;
    for (const at of this.lineOf(page).slice(1)) {
      segments.push(at.id);
      if (at.needsKey && !keyed) {
        if (!token) throw new Error(`Page ${page.id} needs an issue key`);
        segments.push(token);
        keyed = true;
      }
    }
    return segments;
  }

  // The page a URL below the tab names, and the issue token it carries.
  // Null when the path is not one the configuration defines.
  resolve(segments) {
    let page = this.root;
    let token = null;
    const rest = [...segments];
    while (rest.length) {
      const next = this.childrenOf(page).find((child) => child.id === rest[0]);
      if (!next) return null;
      rest.shift();
      page = next;
      if (page.needsKey && !token) {
        if (!rest.length) return null;
        token = rest.shift();
      }
    }
    return { page, token };
  }
}
