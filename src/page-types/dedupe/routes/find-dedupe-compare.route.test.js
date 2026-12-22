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
import { viewDedupeCompareUseCase } from "../use-cases/view-dedupe-compare.use-case.js";
import { findDedupeCompareRoute } from "./find-dedupe-compare.route.js";

vi.mock("../use-cases/view-dedupe-compare.use-case.js");

describe("findDedupeCompareRoute", () => {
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
    server.route(findDedupeCompareRoute);
    await server.initialize();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await server.stop();
  });

  it("returns the comparison of the group's cases", async () => {
    const response = { header: {}, data: { content: [] } };
    viewDedupeCompareUseCase.mockResolvedValue(response);

    const { statusCode, result } = await inject(
      "/case-types/water-management/pages/application-checks/groups/900000001/compare",
    );

    expect(statusCode).toEqual(200);
    expect(result).toEqual(response);
    expect(viewDedupeCompareUseCase).toHaveBeenCalledWith({
      user,
      caseType: "water-management",
      pageId: "application-checks",
      groupKey: "900000001",
    });
  });

  it("passes a compound group key as the group has it", async () => {
    viewDedupeCompareUseCase.mockResolvedValue({ data: {} });

    await inject(
      "/case-types/water-management/pages/application-checks/groups/900000001_A%252F1/compare",
    );

    expect(viewDedupeCompareUseCase).toHaveBeenCalledWith(
      expect.objectContaining({ groupKey: "900000001_A%2F1" }),
    );
  });

  it.each([
    ["not found", Boom.notFound("Group not found"), 404],
    ["forbidden", Boom.forbidden("Missing roles"), 403],
  ])("returns %s from the use case", async (_, error, expected) => {
    viewDedupeCompareUseCase.mockRejectedValue(error);

    const { statusCode } = await inject(
      "/case-types/water-management/pages/application-checks/groups/900000009/compare",
    );

    expect(statusCode).toEqual(expected);
  });

  it("returns 400 when the group key is too long", async () => {
    const { statusCode } = await inject(
      `/case-types/water-management/pages/application-checks/groups/${"1".repeat(501)}/compare`,
    );

    expect(statusCode).toEqual(400);
    expect(viewDedupeCompareUseCase).not.toHaveBeenCalled();
  });
});
