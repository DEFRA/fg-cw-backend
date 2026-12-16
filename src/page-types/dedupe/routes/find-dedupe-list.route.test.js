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
import { viewDedupeListUseCase } from "../use-cases/view-dedupe-list.use-case.js";
import { findDedupeListRoute } from "./find-dedupe-list.route.js";

vi.mock("../use-cases/view-dedupe-list.use-case.js");

describe("findDedupeListRoute", () => {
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
    server.route(findDedupeListRoute);
    await server.initialize();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await server.stop();
  });

  it("returns the dedupe list for the case type's page", async () => {
    const response = { header: {}, data: { table: { head: [], rows: [] } } };
    viewDedupeListUseCase.mockResolvedValue(response);

    const { statusCode, result } = await inject(
      "/case-types/water-management/pages/application-checks",
    );

    expect(statusCode).toEqual(200);
    expect(result).toEqual(response);
    expect(viewDedupeListUseCase).toHaveBeenCalledWith({
      user,
      caseType: "water-management",
      pageId: "application-checks",
    });
  });

  it.each([
    ["not found", Boom.notFound("Page not found"), 404],
    ["forbidden", Boom.forbidden("Missing roles"), 403],
  ])("returns %s from the use case", async (_, error, expected) => {
    viewDedupeListUseCase.mockRejectedValue(error);

    const { statusCode } = await inject(
      "/case-types/water-management/pages/not-a-page",
    );

    expect(statusCode).toEqual(expected);
  });

  it("returns 400 when the page id is too long", async () => {
    const { statusCode } = await inject(
      `/case-types/water-management/pages/${"a".repeat(101)}`,
    );

    expect(statusCode).toEqual(400);
    expect(viewDedupeListUseCase).not.toHaveBeenCalled();
  });
});
