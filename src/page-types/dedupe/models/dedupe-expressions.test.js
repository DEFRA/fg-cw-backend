import { describe, expect, it } from "vitest";
import {
  ExpressionCompiler,
  Scope,
  evaluate,
  evaluateData,
} from "./dedupe-expressions.js";

const compilerFor = (scope) =>
  new ExpressionCompiler({
    scope,
    keyNames: new Set(["sbi"]),
    payloadPaths: new Set(),
  });

const cases = [
  {
    caseRef: "WM-1",
    payload: { answers: { name: "Elmwood", grantAmount: 150000 } },
  },
  {
    caseRef: "WM-2",
    payload: { answers: { name: "Elmwood Ltd", grantAmount: "95000" } },
  },
];

const groupContext = {
  "@": { key: { sbi: "244666513" }, cases, activeCases: cases },
  $group: { assignee: { name: "Alex Morgan" }, status: "IN_PROGRESS" },
};

const listValue = (text) =>
  evaluate(compilerFor(Scope.LIST).compile(text, "test"), groupContext);

describe("dedupe expressions", () => {
  it("reads the group's key and stored state", () => {
    expect(listValue("@.key.sbi")).toBe("244666513");
    expect(listValue("$group.assignee.name")).toBe("Alex Morgan");
  });

  it.each([
    ["function:count(@.cases)", 2],
    ["function:first(@.cases, '$case.payload.answers.name')", "Elmwood"],
    [
      "function:sum(@.activeCases, '$case.payload.answers.grantAmount')",
      245000,
    ],
    [
      "function:formatCurrency(function:sum(@.cases, '$case.payload.answers.grantAmount'))",
      "£245,000",
    ],
    ["function:groupStatus(@.activeCases)", "IN_PROGRESS"],
  ])("evaluates %s", (text, expected) => {
    expect(listValue(text)).toBe(expected);
  });

  it("keeps literals as they are", () => {
    expect(listValue("Water management")).toBe("Water management");
    expect(
      evaluate(compilerFor(Scope.LIST).compile(3, "test"), groupContext),
    ).toBe(3);
  });

  it("reads one case on the group page, and the BFF's row values", () => {
    const compiler = compilerFor(Scope.GROUP);
    const data = {
      caseRef: {
        text: compiler.compile("$case.caseRef", "a"),
        href: compiler.compile("@.caseHref", "b"),
      },
      items: { list: compiler.compile("$case.payload.answers.items[*]", "c") },
      missing: { value: compiler.compile("$case.payload.answers.none", "d") },
    };

    expect(
      evaluateData(data, {
        $case: { caseRef: "WM-1", payload: { answers: { items: [1, 2] } } },
        "@": { caseHref: "/cases/1" },
        $group: {},
      }),
    ).toEqual({
      caseRef: { text: "WM-1", href: "/cases/1" },
      items: { list: [1, 2] },
      missing: { value: null },
    });
  });

  it("collects the payload paths it reads", () => {
    const payloadPaths = new Set();
    const compiler = new ExpressionCompiler({
      scope: Scope.LIST,
      keyNames: new Set(["sbi"]),
      payloadPaths,
    });

    compiler.compile(
      "function:first(@.cases, '$case.payload.answers.name')",
      "a",
    );

    expect([...payloadPaths]).toEqual(["payload.answers.name"]);
  });

  it.each([
    ["function:count(@.cases", 'expected ")"'],
    ["function:first(@.cases, '$case.payload.x)", "unclosed quote"],
    ["function:count(@.cases) extra", "unexpected text"],
    ["function:(@.cases)", "missing function name"],
    ["function:formatCurrency('$case.caseRef')", "unexpected quoted text"],
    ["function:count('$case.caseRef')", "expected a collection"],
  ])("refuses %s", (text, message) => {
    expect(() => compilerFor(Scope.LIST).compile(text, "test")).toThrow(
      message,
    );
  });
});
