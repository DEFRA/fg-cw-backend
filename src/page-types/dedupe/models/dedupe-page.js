import { caseRefName, resolveCaseRef } from "../../../common/resolve-json.js";

export const DEDUPE_PAGE_TYPE = "dedupe";

export const COMPARISON_TABLE = "comparison-table";

const MIN_GROUP_SIZE = 2;

const COMPARE_HREF_REF = /\$\.compareHref\b/;

const linksToCompare = (item) => COMPARE_HREF_REF.test(JSON.stringify(item));

const isBlank = (value) =>
  value === undefined || value === null || String(value).trim() === "";

const submittedAt = (kase) => new Date(kase.createdAt).getTime();

const earliestSubmittedFirst = (a, b) =>
  submittedAt(a) - submittedAt(b) || a._id.localeCompare(b._id);

// encodeURIComponent leaves "_" as is, so it is encoded here to keep the
// separator unique: otherwise a_b + c and a + b_c would share a group key.
const encodeGroupValue = (value) =>
  encodeURIComponent(String(value)).replaceAll("_", "%5F");

const withGroupDefaults = ({ sort = [], ...group }) => ({ ...group, sort });

export class DedupePage {
  constructor({ pageId, title, configuration }) {
    this.pageId = pageId;
    this.title = title;
    this.configuration = configuration;
  }

  // The workflow keeps its definition as written, so optional settings left
  // out of it are defaulted here rather than by the schema.
  static from(pageId, page) {
    const { scope, sort = [], group } = page.configuration;
    const { excludeStatuses = [] } = scope;

    return new DedupePage({
      pageId,
      title: page.title,
      configuration: {
        ...page.configuration,
        scope: { ...scope, excludeStatuses },
        sort,
        ...(group && { group: withGroupDefaults(group) }),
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

  get group() {
    return this.configuration.group;
  }

  get compare() {
    return this.configuration.compare;
  }

  // $.compareHref is only given when the page has a compare block, so without
  // one the header items that link to the Compare page are left out whole.
  get groupHeader() {
    const { header } = this.group;

    return this.compare
      ? header
      : header.filter((item) => !linksToCompare(item));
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

  // groupKey is as it arrives in a route parameter: the group link encodes it
  // once more, so it decodes back to the key exactly.
  findGroup(cases, groupKey) {
    return (
      this.toGroups(cases).find((group) => group.groupKey === groupKey) ?? null
    );
  }

  // Cases must already be the counting cases: in scope and not excluded.
  // Groups are held by their values as JSON, so no value can be read as a
  // separator and merge two groups.
  toGroups(cases) {
    const groups = new Map();

    for (const kase of cases) {
      const values = this.#groupValues(kase);

      if (values.some(isBlank)) {
        continue;
      }

      const id = JSON.stringify(values);
      const group = groups.get(id) ?? this.#toGroup(values);
      group.cases.push(kase);
      groups.set(id, group);
    }

    return [...groups.values()]
      .filter((group) => group.cases.length >= MIN_GROUP_SIZE)
      .map((group) => ({
        ...group,
        cases: group.cases.toSorted(earliestSubmittedFirst),
      }));
  }
}
