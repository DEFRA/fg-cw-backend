import { jp, resolveJSONPath } from "../../../common/resolve-json.js";

const resolveData = async (data, context) =>
  Object.fromEntries(
    await Promise.all(
      Object.entries(data).map(async ([key, fields]) => [
        key,
        await resolveJSONPath({ root: context, path: fields, row: context }),
      ]),
    ),
  );

// Resolves the row's data from the context, then each column against its data.
export const resolveTableRow = async ({
  data,
  columns,
  context,
  rowDefaults = {},
}) => {
  const resolvedData = await resolveData(data, context);

  const cells = await Promise.all(
    Object.entries(columns).map(([key, components]) =>
      resolveJSONPath({
        root: context,
        path: components,
        row: { ...rowDefaults, ...resolvedData[key] },
      }),
    ),
  );

  return { data: resolvedData, cells };
};

const sortValue = (root, value) =>
  String(jp({ root, path: value, row: root }) ?? "");

const compareBy =
  ({ value, order }, toSortRoot) =>
  (a, b) => {
    const direction = order === "descending" ? -1 : 1;

    return (
      direction *
      sortValue(toSortRoot(a), value).localeCompare(
        sortValue(toSortRoot(b), value),
        "en",
        { numeric: true },
      )
    );
  };

export const sortBy = (items, sort, toSortRoot = (item) => item) =>
  items.toSorted((a, b) =>
    sort.reduce(
      (result, entry) => result || compareBy(entry, toSortRoot)(a, b),
      0,
    ),
  );

export const toTableHead = (columns, headings) =>
  Object.keys(columns).map((key) => headings[key] ?? "");
