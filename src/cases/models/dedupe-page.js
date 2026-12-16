import { caseRefName, resolveCaseRef } from "../../common/resolve-json.js";
import { DEDUPE_PAGE_TYPE } from "../schemas/dedupe-page.schema.js";

const MIN_GROUP_SIZE = 2;

const isBlank = (value) =>
  value === undefined || value === null || String(value).trim() === "";

const submittedAt = (kase) => new Date(kase.createdAt).getTime();

const earliestSubmittedFirst = (a, b) =>
  submittedAt(a) - submittedAt(b) || a._id.localeCompare(b._id);

// encodeURIComponent leaves "_" as is, so it is encoded here to keep the
// separator unique: otherwise a_b + c and a + b_c would share a group key.
const encodeGroupValue = (value) =>
  encodeURIComponent(String(value)).replaceAll("_", "%5F");

export class DedupePage {
  constructor({ pageId, title, configuration }) {
    this.pageId = pageId;
    this.title = title;
    this.configuration = configuration;
  }

  static isDedupePage(page) {
    return page?.pageType === DEDUPE_PAGE_TYPE;
  }

  // The workflow keeps its definition as written, so optional settings left
  // out of it are defaulted here rather than by the schema.
  static from(pageId, page) {
    const { scope, sort = [] } = page.configuration;
    const { excludeStatuses = [] } = scope;

    return new DedupePage({
      pageId,
      title: page.title,
      configuration: {
        ...page.configuration,
        scope: { ...scope, excludeStatuses },
        sort,
      },
    });
  }

  get scope() {
    const { phase, stage, excludeStatuses } = this.configuration.scope;

    return { phase, stage, excludeStatuses };
  }

  get sort() {
    return this.configuration.sort;
  }

  get groupKeyNames() {
    return this.configuration.groupBy.map(({ value }) => caseRefName(value));
  }

  #groupValues(kase) {
    return this.configuration.groupBy.map(({ value }) =>
      resolveCaseRef({ kase, path: value }),
    );
  }

  #toGroup(values) {
    const names = this.groupKeyNames;

    return {
      key: Object.fromEntries(names.map((name, i) => [name, values[i]])),
      groupKey: values.map(encodeGroupValue).join("_"),
      cases: [],
    };
  }

  // Cases must already be the counting cases: in scope and not excluded.
  toGroups(cases) {
    const groups = new Map();

    for (const kase of cases) {
      const values = this.#groupValues(kase);

      if (values.some(isBlank)) {
        continue;
      }

      const group = this.#toGroup(values);
      const existing = groups.get(group.groupKey) ?? group;
      existing.cases.push(kase);
      groups.set(group.groupKey, existing);
    }

    return [...groups.values()]
      .filter((group) => group.cases.length >= MIN_GROUP_SIZE)
      .map((group) => ({
        ...group,
        cases: group.cases.toSorted(earliestSubmittedFirst),
      }));
  }
}
