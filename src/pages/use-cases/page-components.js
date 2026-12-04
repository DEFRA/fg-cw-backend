// The platform's dynamic content components, as configured pages send them.
// The frontend renders every configured page with one template that walks
// these, so a page is data: nothing here is specific to one page.

export const heading = (text, { level = 1, size = "l", items } = {}) => ({
  component: "heading",
  level,
  size,
  ...(items ? { items } : { text }),
});

export const caption = (text) => ({
  component: "text",
  text,
  classes: "govuk-caption-l",
});

export const text = (value, classes) => ({
  component: "text",
  text: value,
  ...(classes && { classes }),
});

export const paragraph = (value, classes) => ({
  component: "paragraph",
  ...(Array.isArray(value) ? { items: value } : { text: value }),
  ...(classes && { classes }),
});

// `target`, `download` and `icon` (such as "csv") are for links that open
// or save a file rather than a page.
export const link = (
  value,
  href,
  { visuallyHiddenText, classes, target, download, icon } = {},
) => ({
  component: "url",
  text: value,
  href,
  classes: classes ?? "govuk-link",
  ...(visuallyHiddenText && { visuallyHiddenText }),
  ...(target && { target }),
  ...(download && { download: true }),
  ...(icon && { icon }),
});

export const orderedList = (items) => ({
  component: "ordered-list",
  items: items.map((item) => text(item)),
});

export const buttonGroup = (items) => ({
  component: "container",
  classes: "govuk-button-group",
  items,
});

// A link styled as a button when given `href`; otherwise a submit button,
// which posts `name=value` when both are set.
export const button = ({ text: value, href, classes, name, buttonValue }) => ({
  component: "button",
  text: value,
  ...(href && { href }),
  ...(classes && { classes }),
  ...(name && { name, value: buttonValue }),
});

export const form = ({ id, method, action, hiddenFields, components }) => ({
  component: "form",
  ...(id && { id }),
  ...(method && { method }),
  formAction: action,
  hiddenFields: hiddenFields ?? [],
  components,
});

export const hidden = (name, value) => ({ name, value: String(value) });

const fieldError = (error, field) =>
  error?.field === field ? { errorMessage: { text: error.message } } : {};

export const textInput = (params, error) => ({
  component: "text-input",
  ...params,
  ...fieldError(error, params.name),
});

export const textarea = (params, error) => ({
  component: "textarea",
  ...params,
  ...fieldError(error, params.name),
});

// A select the frontend enhances into an autocomplete when `autocomplete` is
// set; without JavaScript it stays a select.
export const select = (params, error) => ({
  component: "select",
  ...params,
  ...fieldError(error, params.name),
});

export const table = (params) => ({ component: "table", ...params });

// GOV.UK pagination: previous, the numbered pages and next.
export const pagination = ({ previous, next, items }) => ({
  component: "pagination",
  ...(previous && { previous: { href: previous } }),
  ...(next && { next: { href: next } }),
  items,
});
