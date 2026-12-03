import { logger } from "./logger.js";

const isBlank = (value) =>
  value === "" || value === null || value === undefined;

export const formatFunctions = {
  formatDate: (value) => {
    const date = new Date(value);
    return date.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  },

  fixed: (value, decimals) => Number(value).toFixed(decimals),

  yesNo: (value) =>
    value === true ||
    (typeof value === "string" && value.toLowerCase() === "true")
      ? "Yes"
      : "No",

  penniesToPounds: (value) => {
    const pounds = Number(value) / 100;
    return `£${pounds.toFixed(2)}`;
  },

  // Whole pounds, as grant values are shown in lists: 150000 -> "£150,000".
  pounds: (value) =>
    isBlank(value)
      ? ""
      : `£${Number(value).toLocaleString("en-GB", { maximumFractionDigits: 0 })}`,

  percentage: (value) => (isBlank(value) ? "" : `${value}%`),

  // Whole units with thousands separators, pounds unless another ISO
  // currency code is given: 68900 -> "£68,900", money(EUR) -> "€68,900".
  money: (value, currency = "GBP") =>
    isBlank(value) || Number.isNaN(Number(value))
      ? ""
      : new Intl.NumberFormat("en-GB", {
          style: "currency",
          currency,
          maximumFractionDigits: 0,
          minimumFractionDigits: 0,
        }).format(Number(value)),

  // The epic's name for whole pounds: 411500 -> "£411,500".
  currency: (value) => formatFunctions.money(value),

  formatDateTime: (value) => {
    const date = new Date(value);
    const time = date
      .toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      })
      .replace(/^0/, "") // Remove leading zero: "09:00 am" -> "9:00 am"
      .replace(/\s/g, ""); // Remove space: "9:15 am" -> "9:15am"
    const dateStr = date.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    return `${time} ${dateStr}`;
  },
};

export const parseFormatString = (formatString) => {
  const match = formatString.match(/^(\w+)(?:\(([^)]*)\))?$/);
  if (!match) {
    throw new Error(`Invalid format: ${formatString}`);
  }

  const [, name, paramString] = match;
  const params = paramString
    ? paramString.split(",").map((p) => {
        const trimmed = p.trim();
        const num = Number(trimmed);
        return isNaN(num) ? trimmed : num;
      })
    : [];

  return { name, params };
};

export const applyFormat = (value, formatString) => {
  try {
    const { name, params } = parseFormatString(formatString);
    const formatFn = formatFunctions[name];

    if (!formatFn) {
      logger.warn(`Unknown format: "${name}"`);
      return value;
    }

    return formatFn(value, ...params);
  } catch (error) {
    logger.warn(`Format error: "${error.message}"`);
    return value;
  }
};
