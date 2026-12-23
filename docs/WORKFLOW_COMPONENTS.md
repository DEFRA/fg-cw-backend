# Workflow Components

This document describes workflow definition components used in case details rendering.

## Repeat Component

Use `repeat` to render the same component structure for each item resolved by `itemsRef`.

### Properties

- `component`: must be `"repeat"`
- `itemsRef`: JSONPath or JSONata expression that resolves to an array
- `items`: component (or array of components) rendered for each item
- `beforeContent` (optional): array of components rendered once before repeated items, only when `itemsRef` resolves to at least one item
- `emptyContent` (optional): array of components rendered when `itemsRef` is empty or missing

### Behaviour

- If `itemsRef` resolves to one or more items:
  - render `beforeContent` (if present)
  - render `items` for each resolved row (with row context available via `@.`)
- If `itemsRef` resolves to no items:
  - render `emptyContent` (if present)
  - otherwise render nothing (`[]`)

### Example: Repeat with `beforeContent`

```json
{
  "component": "repeat",
  "id": "pig-counts",
  "itemsRef": "$.payload.answers.pigs[*]",
  "beforeContent": [
    {
      "component": "heading",
      "text": "Pig counts",
      "level": 3
    }
  ],
  "items": [
    {
      "label": "Total Pigs",
      "text": "@.totalPigs"
    }
  ]
}
```

### Example: Repeat with `emptyContent`

```json
{
  "component": "repeat",
  "id": "pig-counts",
  "itemsRef": "$.payload.answers.pigs[*]",
  "emptyContent": [
    {
      "component": "inset-text",
      "text": "No pig counts available"
    }
  ],
  "items": [
    {
      "label": "Total Pigs",
      "text": "@.totalPigs"
    }
  ]
}
```

### Example: Repeat with templates

```json
{
  "component": "repeat",
  "id": "pig-counts",
  "itemsRef": "$.payload.answers.pigs[*]",
  "beforeContent": [
    {
      "component": "heading",
      "text": "Pig counts",
      "level": 3
    }
  ],
  "emptyContent": [
    {
      "component": "text",
      "text": "No pig counts found."
    }
  ],
  "items": [
    {
      "component": "template",
      "templateRef": "$.templates.pig-count-templates",
      "templateKey": "@.code"
    }
  ]
}
```

## Template Component

Use `template` to render reusable component fragments defined in top-level workflow `templates`.

### Properties

- `component`: must be `"template"`
- `templateRef`: JSONPath to a template group object (for example `$.templates.pig-count-templates`)
- `templateKey`: key for the template entry in that group (can be static or row-relative with `@.`)
- `dataRef` (optional): JSONPath/JSONata resolving row context for template content (commonly used for singular usage)

### Expected template shape

```json
{
  "templates": {
    "pmf-template": {
      "pmf-example": {
        "content": [
          { "component": "heading", "text": "PMF Template", "level": 2 }
        ]
      }
    }
  }
}
```

### Behaviour

- Template content is resolved recursively like normal workflow content.
- If template group, key, or content is missing, rendering is skipped for that component (returns `[]`).
- In repeat context, row-relative `templateKey` (for example `@.code`) is supported.

### Example: Singular template usage

```json
{
  "component": "template",
  "dataRef": "$.payload.answers",
  "templateRef": "$.templates.pmf-template",
  "templateKey": "pmf-example"
}
```

### Example: Template usage inside repeat

```json
{
  "component": "repeat",
  "itemsRef": "$.payload.answers.pigs[*]",
  "items": [
    {
      "component": "template",
      "templateRef": "$.templates.pig-count-templates",
      "templateKey": "@.code"
    }
  ]
}
```

## Back Link Component

Use `back-link` for a link back to the previous page, above a page's heading. The frontend renders it with the GOV.UK `govukBackLink` component.

### Properties

- `component`: must be `"back-link"`
- `text`: the link text
- `href`: the address it links to, often a value the page supplies, such as `$.listHref` on a dedupe group page

On a dedupe page's `group.header`, a `back-link` without `text` or `href` is rejected when the workflow is built.

### Example

```json
{
  "component": "back-link",
  "text": "Back to application checks",
  "href": "$.listHref"
}
```

## Comparison Table Component

Use `comparison-table` in a dedupe page's `compare.content` to show the answers of every case in a group side by side: one column per case and one row per question, grouped into sections. The frontend lets it scroll sideways with the row labels kept in view.

### Properties

- `component`: must be `"comparison-table"`
- `columnsRef`: the items to give a column each, such as `"$.cases[*]"` on the Compare page, where the cases are in the group page's order
- `columnHeading`: required, each column's heading, read against its item, for example `"Case @.caseRef"`
- `caption`: optional, the table's caption, hidden but read out by screen readers
- `emptyValue`: optional, what a cell with no answer shows, for example `"Not asked"`
- `sections`: at least one, each with:
  - `title`: the section heading
  - `rows`: at least one, each with a `label`, a `text` read against each column's item in turn (`@.` is the item), and an optional `format`

A `comparison-table` with no `columnsRef`, `columnHeading` or `sections`, a section with no `title` or `rows`, or a row with no `label` or `text` is rejected when the workflow is built.

### Behaviour

- Every row is shown, even when no item has an answer.
- A cell's value is a list of lines. A list answer gives one line per item, each with the row's `format` applied; a missing answer gives no lines, and the frontend shows `emptyValue`.
- On the Compare page, `$.group.key` holds the group's values and `$.cases` the group's cases with all their data, plus `@.caseHref`, `@.statusName` and `@.statusTheme`.

### Resolved shape

```json
{
  "component": "comparison-table",
  "caption": "Applications for SBI 900000001",
  "emptyValue": "Not asked",
  "columns": [{ "text": "Case CASE-1" }, { "text": "Case CASE-2" }],
  "sections": [
    {
      "title": "Items and estimated cost",
      "rows": [{ "label": "Total estimated cost", "values": [["£68,900"], []] }]
    }
  ]
}
```

### Example

```json
{
  "component": "comparison-table",
  "caption": "Applications for SBI $.group.key.sbi, one column for each case ID",
  "columnsRef": "$.cases[*]",
  "columnHeading": "Case @.caseRef",
  "emptyValue": "Not asked",
  "sections": [
    {
      "title": "Items and estimated cost",
      "rows": [
        {
          "label": "Total estimated cost",
          "text": "@.payload.answers.totalEstimatedCost",
          "format": "money"
        }
      ]
    }
  ]
}
```

### The link to the Compare page

A dedupe page's group page gets `$.compareHref`, the address of the group's Compare page, only when the page has a `compare` block. Wrap the link line in a `conditional` on it, so that the line is left out when there is no Compare page:

```json
{
  "component": "conditional",
  "condition": "$.compareHref",
  "whenTrue": {
    "component": "url",
    "text": "Online (opens in a new tab)",
    "href": "$.compareHref",
    "target": "_blank"
  }
}
```

### CSV download

A dedupe page with a `csv` block alongside `compare` lets users download the comparison as a CSV file. The group page gets `$.csvHref` only when both `csv` and `compare` are configured; use a `conditional` on `$.csvHref` in the `group.header` to show or hide the download link.

The `csv` block has:

- `filename` (required): the file's name, such as `"compare-sbi-{groupKey}.csv"`, with `{groupKey}` filled in: each `groupBy` value URI-encoded, and several values joined with `_`, such as `900000001_A%2F1`. The pattern must end in `.csv` and use only letters, numbers, `_`, `-`, `.`, `{` and `}`
- `caseColumnHeading` (required): each case column's heading, such as `"Case {caseRef}"`, with `{caseRef}` filled in
- `fixedColumns` (optional): the headings of the first two columns, default `["Section", "Question"]`
- `emptyValue` (optional): what a cell with no answer shows, default `"Not asked"`

The file has the same columns and rows as the Compare page's `comparison-table`, as plain text: money is formatted, HTML tags are removed, and the items of a list are on separate lines in one cell. Other text in angle brackets, such as an email address, is kept. HTML entities, such as `&amp;`, are left as they are. It starts with a UTF-8 BOM so that Excel shows `£` correctly. A cell starting with `=`, `+`, `-` or `@` is given a leading `'`, so that a spreadsheet doesn't run it as a formula. That includes `emptyValue`, so `"-"` is written as `'-`.

A `csv` block without a `compare` block, or whose `compare` doesn't have exactly one `comparison-table`, is rejected when the workflow is built.

## Formats

A component with `text` can set `format` to show its value formatted. An unknown format, or a value the format cannot handle, logs a warning and shows the value as it is.

### `money`

Shows an amount in whole units with thousands separators, in pounds by default. Give another currency by its code.

| Format       | Value   | Shows     |
| ------------ | ------- | --------- |
| `money`      | `68900` | `£68,900` |
| `money(EUR)` | `68900` | `€68,900` |

```json
{ "component": "text", "text": "@.value", "format": "money" }
```

## References inside text

A `$.` or `@.` reference can sit inside text, including with other characters stuck to it. A reference that resolves to nothing is left out; the rest of the text, including a trailing space, is kept.

| Text                       | Row                     | Shows              |
| -------------------------- | ----------------------- | ------------------ |
| `"SBI @.sbi"`              | `{ "sbi": 900000001 }`  | `SBI 900000001`    |
| `"E:@.easting"`            | `{ "easting": 100200 }` | `E:100200`         |
| `"@.score%"`               | `{ "score": 95 }`       | `95%`              |
| `"@.count applications, "` | `{ "count": 5 }`        | `5 applications, ` |

A text that is only a reference, such as `"@.amount"`, gives the value as it is, so a number stays a number. Escape a reference with `\` to show it literally, for example `"\\$.caseRef"`.
