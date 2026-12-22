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
import { viewDedupeGroupUseCase } from "../use-cases/view-dedupe-group.use-case.js";
import { findDedupeGroupRoute } from "./find-dedupe-group.route.js";

vi.mock("../use-cases/view-dedupe-group.use-case.js");

describe("findDedupeGroupRoute", () => {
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
    server.route(findDedupeGroupRoute);
    await server.initialize();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await server.stop();
  });

  it("returns the group of the case type's page", async () => {
    const response = { header: {}, data: { table: { head: [], rows: [] } } };
    viewDedupeGroupUseCase.mockResolvedValue(response);

    const { statusCode, result } = await inject(
      "/case-types/water-management/pages/application-checks/groups/900000001",
    );

    expect(statusCode).toEqual(200);
    expect(result).toEqual(response);
    expect(viewDedupeGroupUseCase).toHaveBeenCalledWith({
      user,
      caseType: "water-management",
      pageId: "application-checks",
      groupKey: "900000001",
    });
  });

  it("passes a compound group key as the group has it", async () => {
    viewDedupeGroupUseCase.mockResolvedValue({ data: {} });

    await inject(
      "/case-types/water-management/pages/application-checks/groups/900000001_A%252F1",
    );

    expect(viewDedupeGroupUseCase).toHaveBeenCalledWith(
      expect.objectContaining({ groupKey: "900000001_A%2F1" }),
    );
  });

  it.each([
    ["not found", Boom.notFound("Group not found"), 404],
    ["forbidden", Boom.forbidden("Missing roles"), 403],
  ])("returns %s from the use case", async (_, error, expected) => {
    viewDedupeGroupUseCase.mockRejectedValue(error);

    const { statusCode } = await inject(
      "/case-types/water-management/pages/application-checks/groups/900000009",
    );

    expect(statusCode).toEqual(expected);
  });

  it("returns 400 when the group key is too long", async () => {
    const { statusCode } = await inject(
      `/case-types/water-management/pages/application-checks/groups/${"1".repeat(501)}`,
    );

    expect(statusCode).toEqual(400);
    expect(viewDedupeGroupUseCase).not.toHaveBeenCalled();
  });
});
