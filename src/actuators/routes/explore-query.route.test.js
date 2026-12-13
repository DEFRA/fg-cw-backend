import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asGas, serverFor } from "../../../test/helpers/case-route-server.js";
import { OPERATOR_ID, OPERATOR_NAME } from "../../../test/helpers/operator.js";
import { logger } from "../../common/logger.js";
import { exploreQueryUseCase } from "../use-cases/explore-query.use-case.js";
import { exploreQueryRoute } from "./explore-query.route.js";

vi.mock("../use-cases/explore-query.use-case.js");
vi.mock("../../common/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const QUERY_ID = "0b6f2c3e-8d4a-4f5b-9c1d-2e3f4a5b6c7d";
const SENTINEL = "Sentinel Farm 4417";

const READ = {
  collection: "cases",
  op: "find",
  filter: { caseRef: SENTINEL },
  hint: { _id: 1 },
  limit: 10,
};

const asGasReading = (headers = {}) =>
  asGas({
    "x-explore-protocol": "1",
    "x-explore-query-id": QUERY_ID,
    "x-explore-time-left-ms": "4500",
    ...headers,
  });

const post = async (payload, headers = asGasReading()) =>
  (await serverFor(exploreQueryRoute)).inject({
    method: "POST",
    url: "/actuators/explore/query",
    headers,
    payload,
  });

const REFUSED = {
  statusCode: 400,
  reason: "EXPLORE_QUERY_REFUSED",
  refusal: "INVALID",
};

beforeEach(() => {
  exploreQueryUseCase.mockResolvedValue({
    count: { status: "done", count: 3 },
  });
});

describe("exploreQueryRoute", () => {
  it("is a POST on the public API, its body at most 4 MiB", () => {
    expect(exploreQueryRoute.method).toBe("POST");
    expect(exploreQueryRoute.path).toBe("/actuators/explore/query");
    expect(exploreQueryRoute.options.auth).toBe("public-api");
    expect(exploreQueryRoute.options.payload.maxBytes).toBe(4 * 1024 * 1024);
  });

  it("passes the read, the operator, the query and the time left", async () => {
    const response = await post({ ...READ, op: "countDocuments" });

    expect(response.statusCode).toBe(200);
    expect(response.result).toEqual({ status: "done", count: 3 });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(exploreQueryUseCase).toHaveBeenCalledWith({
      body: { ...READ, op: "countDocuments" },
      operator: { id: OPERATOR_ID, name: OPERATOR_NAME },
      queryId: QUERY_ID,
      timeLeftMs: 4500,
    });
  });

  it("takes more time left than Caseworking gives, for the use case to cap", async () => {
    await post(READ, asGasReading({ "x-explore-time-left-ms": "60000" }));

    expect(exploreQueryUseCase.mock.calls[0][0].timeLeftMs).toBe(60_000);
  });

  it("streams records as octet-stream, never stored", async () => {
    exploreQueryUseCase.mockResolvedValue({
      records: Readable.from([Buffer.of(1, 2, 3)], { objectMode: false }),
    });

    const response = await post(READ, asGasReading());

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("application/octet-stream");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.rawPayload).toEqual(Buffer.of(1, 2, 3));
  });

  it.each([
    ["no query id", { "x-explore-query-id": undefined }],
    [
      "a query id in upper case",
      { "x-explore-query-id": QUERY_ID.toUpperCase() },
    ],
    ["a query id that is not a UUID", { "x-explore-query-id": "query-1" }],
    ["no time left", { "x-explore-time-left-ms": undefined }],
    ["no time at all", { "x-explore-time-left-ms": "0" }],
    ["a time that is not a whole number", { "x-explore-time-left-ms": "1.5" }],
    ["no operator", { "x-actor-id": undefined }],
  ])("refuses %s as INVALID", async (_, headers) => {
    const response = await post(READ, asGasReading(headers));

    expect(response.statusCode).toBe(400);
    expect(response.result).toEqual(REFUSED);
    expect(exploreQueryUseCase).not.toHaveBeenCalled();
  });

  it.each([
    ["no protocol", { "x-explore-protocol": undefined }],
    ["protocol 2", { "x-explore-protocol": "2" }],
    ["protocol 0", { "x-explore-protocol": "0" }],
    [
      "another protocol and no query id",
      { "x-explore-protocol": "2", "x-explore-query-id": undefined },
    ],
  ])("refuses %s as PROTOCOL", async (_, headers) => {
    const response = await post(READ, asGasReading(headers));

    expect(response.statusCode).toBe(400);
    expect(response.result).toEqual({ ...REFUSED, refusal: "PROTOCOL" });
    expect(exploreQueryUseCase).not.toHaveBeenCalled();
  });

  it("refuses a body of another protocol as PROTOCOL", async () => {
    const response = await post(
      { ...READ, op: "distinct" },
      asGasReading({ "x-explore-protocol": "2" }),
    );

    expect(response.result).toEqual({ ...REFUSED, refusal: "PROTOCOL" });
  });

  it.each([
    ["a source", { source: "cases" }],
    ["no collection", { collection: undefined }],
    ["another op", { op: "distinct" }],
    ["a write", { op: "insertOne" }],
    ["an unknown field", { allowDiskUse: true }],
    ["a maxTimeMS of its own", { maxTimeMS: 60_000 }],
    ["a read preference of its own", { readPreference: "primary" }],
    ["no limit", { limit: undefined }],
    ["a limit as text", { limit: "10" }],
    ["a fractional limit", { limit: 1.5 }],
    ["a skip as text", { skip: "1" }],
    ["no filter on find", { filter: undefined }],
    ["a filter that is a list", { filter: [] }],
    ["a pipeline on find", { pipeline: [{ $match: {} }] }],
    ["a preview with a field on find", { preview: { field: "d" } }],
    ["a preview of false on find", { preview: false }],
  ])("refuses a find with %s as INVALID", async (_, overrides) => {
    const response = await post({ ...READ, ...overrides });

    expect(response.statusCode).toBe(400);
    expect(response.result).toEqual(REFUSED);
    expect(exploreQueryUseCase).not.toHaveBeenCalled();
  });

  const COUNT = { ...READ, op: "countDocuments" };
  const ESTIMATE = {
    collection: "config_versions",
    op: "estimatedDocumentCount",
  };
  const AGGREGATE = {
    collection: "cases",
    op: "aggregate",
    pipeline: [{ $match: {} }],
    hint: { _id: 1 },
    limit: 5,
  };

  it.each([
    ["a count with a projection", { ...COUNT, projection: { a: 1 } }],
    ["a count with a sort", { ...COUNT, sort: { a: 1 } }],
    ["a count with a skip", { ...COUNT, skip: 1 }],
    ["a count with a preview", { ...COUNT, preview: true }],
    ["a count with no limit", { ...COUNT, limit: undefined }],
    ["an estimate with a filter", { ...ESTIMATE, filter: {} }],
    ["an estimate with a hint", { ...ESTIMATE, hint: { _id: 1 } }],
    ["an estimate with a limit", { ...ESTIMATE, limit: 1 }],
    ["an aggregate with a filter", { ...AGGREGATE, filter: {} }],
    ["an aggregate with no pipeline", { ...AGGREGATE, pipeline: undefined }],
    ["an aggregate with no stage", { ...AGGREGATE, pipeline: [] }],
    [
      "an aggregate with 21 stages",
      { ...AGGREGATE, pipeline: Array(21).fill({ $match: {} }) },
    ],
    ["an aggregate with a skip", { ...AGGREGATE, skip: 1 }],
    ["an aggregate with a projection", { ...AGGREGATE, projection: {} }],
    ["an aggregate with no limit", { ...AGGREGATE, limit: undefined }],
    ["an aggregate with a preview of true", { ...AGGREGATE, preview: true }],
    ["an aggregate with a preview of no field", { ...AGGREGATE, preview: {} }],
    [
      "an aggregate with a preview of a path",
      { ...AGGREGATE, preview: { field: "d.x" } },
    ],
  ])("refuses %s as INVALID", async (_, payload) => {
    const response = await post(payload);

    expect(response.statusCode).toBe(400);
    expect(response.result).toEqual(REFUSED);
  });

  it.each([
    ["a count", COUNT],
    ["an estimate", ESTIMATE],
    ["an aggregate with a preview", { ...AGGREGATE, preview: { field: "d" } }],
    ["a find with a preview", { ...READ, preview: true, skip: 0 }],
  ])("passes %s", async (_, payload) => {
    expect((await post(payload)).statusCode).toBe(200);
  });

  it("refuses a body over 4 MiB as too large", async () => {
    const response = await post({
      ...READ,
      filter: { caseRef: { $in: ["x".repeat(4 * 1024 * 1024)] } },
    });

    expect(response.statusCode).toBe(413);
  });

  it("logs a refusal by its code alone, never a value", async () => {
    await post({ ...READ, limit: SENTINEL });

    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain("Sentinel");
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain("Sentinel");
  });

  it("destroys the records once GAS has gone", async () => {
    let destroyed = false;
    const records = new Readable({
      read() {},
      destroy(error, callback) {
        destroyed = true;
        callback(error);
      },
    });

    exploreQueryUseCase.mockResolvedValue({ records });

    const server = await serverFor(exploreQueryRoute);

    await server.start();

    try {
      const { port } = server.info;
      const http = await import("node:http");

      await new Promise((resolve) => {
        const request = http.request(
          {
            port,
            method: "POST",
            path: "/actuators/explore/query",
            headers: { ...asGasReading(), "content-type": "application/json" },
          },
          (response) => {
            response.once("data", () => {});
            request.destroy();
            setTimeout(resolve, 50);
          },
        );

        request.end(JSON.stringify(READ));
        records.push(Buffer.of(1));
      });
    } finally {
      await server.stop();
    }

    expect(destroyed).toBe(true);
  });
});
