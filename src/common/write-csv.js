// UTF-8 BOM so Excel opens the file with the right encoding.
const BOM = "\uFEFF";

const CRLF = "\r\n";

// OWASP formula-injection guard: cells starting with these characters get a
// leading apostrophe so spreadsheet apps do not interpret them as formulas.
const FORMULA_PREFIXES = /^[=+\-@\t\r]/;

// Tags that end a line, so that the words either side of one stay apart.
const LINE_END_TAG = /<br(?:\s[^<>]*)?\/?>|<\/(?:p|div|li|h[1-6])>/gi;

const TAG = /<\/?([a-z][a-z0-9]*)(?=[\s/>])[^<>]*>/gi;

// Only these are removed, so that other text in angle brackets, such as an email
// address, is kept as the Compare page shows it.
const HTML_TAG_NAMES = new Set(
  (
    "a abbr b blockquote br code dd del div dl dt em h1 h2 h3 h4 h5 h6 hr i " +
    "img ins li ol p pre s small span strong sub sup table tbody td tfoot th " +
    "thead tr u ul"
  ).split(" "),
);

const removeHtmlTag = (tag, name) =>
  HTML_TAG_NAMES.has(name.toLowerCase()) ? "" : tag;

const stripHtml = (text) =>
  String(text ?? "")
    .replace(LINE_END_TAG, "\n")
    .replace(TAG, removeHtmlTag)
    .trim();

const escapeCell = (value) => {
  const cleaned = stripHtml(value);
  const safe = FORMULA_PREFIXES.test(cleaned) ? `'${cleaned}` : cleaned;

  return `"${safe.replaceAll('"', '""')}"`;
};

export const writeCsv = (rows) =>
  BOM + rows.map((row) => row.map(escapeCell).join(",")).join(CRLF) + CRLF;
