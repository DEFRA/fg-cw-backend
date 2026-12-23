import Boom from "@hapi/boom";
import hapi from "@hapi/hapi";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { User } from "../../../users/models/user.js";
import { downloadDedupeCompareUseCase } from "../use-cases/download-dedupe-compare.use-case.js";
import { downloadDedupeCompareRoute } from "./download-dedupe-compare.route.js";

vi.mock("../use-cases/download-dedupe-compare.use-case.js");

describe("downloadDedupeCompareRoute", () => {
  let server;
  const user = User.createMock();

  const inject = (url) =>
    server.inject({
      method: "GET",
      url,
      auth: { strategy: "entra", credentials: { user } },
    });

  beforeAll(async () => {
    server = hapi.server();
    server.route(downloadDedupeCompareRoute);
    await server.initialize();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await server.stop();
  });

  it("returns the file as a UTF-8 CSV attachment", async () => {
    downloadDedupeCompareUseCase.mockResolvedValue({
      filename: "compare-sbi-900000001.csv",
      content: '\uFEFF"Grant","£1,000"\r\n',
    });

    const { statusCode, headers, rawPayload } = await inject(
      "/case-types/water-management/pages/application-checks/groups/900000001/compare.csv",
    );

    expect(statusCode).toEqual(200);
    expect(headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(headers["content-disposition"]).toBe(
      'attachment; filename="compare-sbi-900000001.csv"',
    );
    expect(rawPayload).toEqual(Buffer.from('\uFEFF"Grant","£1,000"\r\n'));
    expect(downloadDedupeCompareUseCase).toHaveBeenCalledWith({
      user,
      caseType: "water-management",
      pageId: "application-checks",
      groupKey: "900000001",
    });
  });

  it("passes a compound group key as the group has it", async () => {
    downloadDedupeCompareUseCase.mockResolvedValue({
      filename: "a.csv",
      content: "",
    });

    await inject(
      "/case-types/water-management/pages/application-checks/groups/900000001_A%252F1/compare.csv",
    );

    expect(downloadDedupeCompareUseCase).toHaveBeenCalledWith(
      expect.objectContaining({ groupKey: "900000001_A%2F1" }),
    );
  });

  it.each([
    ["not found", Boom.notFound("Group not found"), 404],
    ["forbidden", Boom.forbidden("Missing roles"), 403],
  ])("returns %s from the use case", async (_, error, expected) => {
    downloadDedupeCompareUseCase.mockRejectedValue(error);

    const { statusCode, headers } = await inject(
      "/case-types/water-management/pages/application-checks/groups/900000009/compare.csv",
    );

    expect(statusCode).toEqual(expected);
    expect(headers["content-disposition"]).toBeUndefined();
  });

  it("returns 400 when the group key is too long", async () => {
    const { statusCode } = await inject(
      `/case-types/water-management/pages/application-checks/groups/${"1".repeat(501)}/compare.csv`,
    );

    expect(statusCode).toEqual(400);
    expect(downloadDedupeCompareUseCase).not.toHaveBeenCalled();
  });
});
