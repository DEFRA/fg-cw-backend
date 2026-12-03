import { describe, expect, it } from "vitest";
import { applyFormat, formatFunctions, parseFormatString } from "./format.js";

describe("formatFunctions", () => {
  describe("formatDate", () => {
    it("should format a date string to gov uk format", () => {
      const result = formatFunctions.formatDate("2025-09-01T10:07:55.256+0000");
      expect(result).toBe("1 Sept 2025");
    });

    it("should format a Date object to gov uk format", () => {
      const date = new Date("2025-09-11T10:07:55.256+0000");
      const result = formatFunctions.formatDate(date);
      expect(result).toBe("11 Sept 2025");
    });

    it("should handle different date formats", () => {
      const result = formatFunctions.formatDate("2025-01-15");
      expect(result).toBe("15 Jan 2025");
    });
  });

  describe("fixed", () => {
    it("should format a number to fixed decimal places", () => {
      const result = formatFunctions.fixed(3.14159, 2);
      expect(result).toBe("3.14");
    });

    it("should handle zero decimals", () => {
      const result = formatFunctions.fixed(3.14159, 0);
      expect(result).toBe("3");
    });

    it("should handle more decimals than available", () => {
      const result = formatFunctions.fixed(3, 4);
      expect(result).toBe("3.0000");
    });
  });

  describe("yesNo", () => {
    it("should return 'Yes' for true boolean", () => {
      const result = formatFunctions.yesNo(true);
      expect(result).toBe("Yes");
    });

    it("should return 'No' for false boolean", () => {
      const result = formatFunctions.yesNo(false);
      expect(result).toBe("No");
    });

    it("should return 'Yes' for 'true' string", () => {
      const result = formatFunctions.yesNo("true");
      expect(result).toBe("Yes");
    });

    it("should return 'Yes' for 'TRUE' string", () => {
      const result = formatFunctions.yesNo("TRUE");
      expect(result).toBe("Yes");
    });

    it("should return 'No' for 'false' string", () => {
      const result = formatFunctions.yesNo("false");
      expect(result).toBe("No");
    });

    it("should return 'No' for other values", () => {
      expect(formatFunctions.yesNo("yes")).toBe("No");
      expect(formatFunctions.yesNo(1)).toBe("No");
      expect(formatFunctions.yesNo(null)).toBe("No");
      expect(formatFunctions.yesNo(undefined)).toBe("No");
    });
  });

  describe("pounds", () => {
    it("shows whole pounds with thousands separators", () => {
      expect(formatFunctions.pounds(150000)).toBe("£150,000");
      expect(formatFunctions.pounds(95000.4)).toBe("£95,000");
    });

    it("leaves a missing value blank", () => {
      expect(formatFunctions.pounds("")).toBe("");
    });
  });

  describe("percentage", () => {
    it("adds a percent sign", () => {
      expect(formatFunctions.percentage(82)).toBe("82%");
    });

    it("leaves a missing value blank", () => {
      expect(formatFunctions.percentage("")).toBe("");
    });
  });

  describe("money", () => {
    it("shows whole pounds with thousands separators", () => {
      expect(formatFunctions.money(68900)).toBe("£68,900");
      expect(formatFunctions.money(95000.4)).toBe("£95,000");
    });

    it("shows another currency by its code", () => {
      expect(formatFunctions.money(68900, "EUR")).toBe("€68,900");
    });

    it("leaves a missing value blank", () => {
      expect(formatFunctions.money("")).toBe("");
      expect(formatFunctions.money(null)).toBe("");
    });
  });

  describe("currency", () => {
    it("shows whole pounds", () => {
      expect(formatFunctions.currency(411500)).toBe("£411,500");
    });

    it("leaves a missing value blank", () => {
      expect(formatFunctions.currency(undefined)).toBe("");
    });
  });

  describe("penniesToPounds", () => {
    it("should convert pennies to pounds with proper formatting", () => {
      const result = formatFunctions.penniesToPounds(35150);
      expect(result).toBe("£351.50");
    });

    it("should handle zero", () => {
      const result = formatFunctions.penniesToPounds(0);
      expect(result).toBe("£0.00");
    });

    it("should handle small amounts", () => {
      const result = formatFunctions.penniesToPounds(50);
      expect(result).toBe("£0.50");
    });

    it("should handle large amounts", () => {
      const result = formatFunctions.penniesToPounds(123456789);
      expect(result).toBe("£1234567.89");
    });

    it("should always show two decimal places", () => {
      const result = formatFunctions.penniesToPounds(100);
      expect(result).toBe("£1.00");
    });
  });

  describe("formatDateTime", () => {
    it("should format date with time in 12-hour format", () => {
      const result = formatFunctions.formatDateTime("2025-09-01T14:30:00.000Z");
      expect(result).toMatch(/\d{1,2}:\d{2}[ap]m \d{1,2} \w+ \d{4}$/);
    });

    it("should remove leading zero from single digit hours", () => {
      const result = formatFunctions.formatDateTime("2025-09-01T09:15:00.000Z");
      // Should not have leading zero like "09:15am"
      expect(result).not.toMatch(/^0\d:/);
    });

    it("should format AM times correctly", () => {
      const result = formatFunctions.formatDateTime("2025-09-01T08:00:00.000Z");
      expect(result).toContain("am");
    });

    it("should format PM times correctly", () => {
      const result = formatFunctions.formatDateTime("2025-09-01T16:00:00.000Z");
      expect(result).toContain("pm");
    });

    it("should handle midnight", () => {
      const result = formatFunctions.formatDateTime("2025-09-01T00:00:00.000Z");
      expect(result).toBeDefined();
      expect(typeof result).toBe("string");
      expect(result).toMatch(/\d{1,2}:\d{2}[ap]m/);
    });

    it("should handle noon", () => {
      const result = formatFunctions.formatDateTime("2025-09-01T12:00:00.000Z");
      expect(result).toBeDefined();
      expect(typeof result).toBe("string");
      expect(result).toMatch(/\d{1,2}:\d{2}[ap]m/);
    });

    it("should format Date object correctly", () => {
      const date = new Date("2025-09-01T14:30:00.000Z");
      const result = formatFunctions.formatDateTime(date);
      expect(result).toMatch(/\d{1,2}:\d{2}[ap]m \d{1,2} \w+ \d{4}$/);
    });
  });
});

describe("parseFormatString", () => {
  it("should parse a simple format name", () => {
    const result = parseFormatString("formatDate");
    expect(result).toEqual({ name: "formatDate", params: [] });
  });

  it("should parse a format with single parameter", () => {
    const result = parseFormatString("fixed(2)");
    expect(result).toEqual({ name: "fixed", params: [2] });
  });

  it("should parse a format with multiple parameters", () => {
    const result = parseFormatString("custom(1,2,3)");
    expect(result).toEqual({ name: "custom", params: [1, 2, 3] });
  });

  it("should parse string parameters", () => {
    const result = parseFormatString("custom(a,b,c)");
    expect(result).toEqual({ name: "custom", params: ["a", "b", "c"] });
  });

  it("should parse mixed parameters", () => {
    const result = parseFormatString("custom(1,abc,2)");
    expect(result).toEqual({ name: "custom", params: [1, "abc", 2] });
  });

  it("should throw error for invalid format", () => {
    expect(() => parseFormatString("invalid format")).toThrow(
      "Invalid format: invalid format",
    );
  });

  it("should throw error for empty string", () => {
    expect(() => parseFormatString("")).toThrow("Invalid format: ");
  });
});

describe("applyFormat", () => {
  it("should apply formatDate function", () => {
    const result = applyFormat("2025-09-11", "formatDate");
    expect(result).toBe("11 Sept 2025");
  });

  it("should apply fixed function with parameters", () => {
    const result = applyFormat(3.14159, "fixed(2)");
    expect(result).toBe("3.14");
  });

  it("should apply yesNo function", () => {
    expect(applyFormat(true, "yesNo")).toBe("Yes");
    expect(applyFormat(false, "yesNo")).toBe("No");
  });

  it("should return original value for unknown format", () => {
    const result = applyFormat("test", "unknownFormat");
    expect(result).toBe("test");
  });

  it("should return original value when format parsing fails", () => {
    const result = applyFormat("test", "invalid format");
    expect(result).toBe("test");
  });

  it("should handle format function errors gracefully", () => {
    // Mock a format function that throws an error
    const originalFormatDate = formatFunctions.formatDate;
    formatFunctions.formatDate = () => {
      throw new Error("Test error");
    };

    const result = applyFormat("2025-09-11", "formatDate");
    expect(result).toBe("2025-09-11");

    // Restore original function
    formatFunctions.formatDate = originalFormatDate;
  });
});
