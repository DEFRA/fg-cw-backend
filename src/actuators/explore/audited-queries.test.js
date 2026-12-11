import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auditedQueries } from "./audited-queries.js";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
});

afterEach(() => {
  vi.useRealTimers();
});

const writes = () => vi.fn().mockResolvedValue();

const pair = (queryId, collection = "cases") => ({ queryId, collection });

describe("auditedQueries", () => {
  it("writes a query's audit at its first read, and no other until its deadline", async () => {
    const queries = auditedQueries();
    const write = writes();

    await queries.auditOf(pair("a"), 2_000, write);
    await queries.auditOf(pair("a"), 2_000, write);
    await queries.auditOf(pair("b"), 2_000, write);

    expect(write).toHaveBeenCalledTimes(2);

    vi.setSystemTime(2_000);
    await queries.auditOf(pair("a"), 3_000, write);

    expect(write).toHaveBeenCalledTimes(3);
  });

  it("writes an audit for each collection a query reads, once each", async () => {
    const queries = auditedQueries();
    const write = writes();

    await queries.auditOf(pair("a", "outbox"), 2_000, write);
    await queries.auditOf(pair("a", "inbox"), 2_000, write);
    await queries.auditOf(pair("a", "outbox"), 2_000, write);
    await queries.auditOf(pair("a", "inbox"), 2_000, write);

    expect(write).toHaveBeenCalledTimes(2);
    expect(queries.size()).toBe(2);
  });

  it("has a concurrent read of the query's collection wait for the audit being written", async () => {
    const queries = auditedQueries();
    const { promise, resolve } = Promise.withResolvers();
    const write = vi.fn(() => promise);
    const read = vi.fn();

    const first = queries.auditOf(pair("a"), 2_000, write).then(read);
    const second = queries.auditOf(pair("a"), 2_000, write).then(read);

    await vi.advanceTimersByTimeAsync(0);

    expect(read).not.toHaveBeenCalled();

    resolve();
    await Promise.all([first, second]);

    expect(write).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("has a concurrent read of another collection of the query wait for its own audit", async () => {
    const queries = auditedQueries();
    const { promise, resolve } = Promise.withResolvers();
    const write = vi.fn(() => promise);
    const other = writes();

    const first = queries.auditOf(pair("a", "config_versions"), 2_000, write);
    await queries.auditOf(pair("a", "workflows"), 2_000, other);

    expect(other).toHaveBeenCalledOnce();

    resolve();
    await first;

    expect(write).toHaveBeenCalledOnce();
  });

  it("fails every read waiting on an audit that was not written, and writes it again at the next", async () => {
    const queries = auditedQueries();
    const { promise, reject } = Promise.withResolvers();
    const write = vi.fn(() => promise);
    const other = writes();

    const first = queries.auditOf(pair("a"), 2_000, write);
    const second = queries.auditOf(pair("a"), 5_000, write);
    await queries.auditOf(pair("a", "workflows"), 5_000, other);

    reject(new Error("audit down"));

    await expect(first).rejects.toThrow("audit down");
    await expect(second).rejects.toThrow("audit down");
    expect(queries.size()).toBe(1);

    write.mockResolvedValue();
    await queries.auditOf(pair("a"), 2_000, write);
    await queries.auditOf(pair("a", "workflows"), 5_000, other);

    expect(write).toHaveBeenCalledTimes(2);
    expect(other).toHaveBeenCalledOnce();
  });

  it("keeps a query's collection for as long as its latest read's deadline", async () => {
    const queries = auditedQueries();
    const write = writes();

    await queries.auditOf(pair("a"), 2_000, write);
    await queries.auditOf(pair("a"), 5_000, write);
    vi.setSystemTime(4_000);
    await queries.auditOf(pair("a"), 5_000, write);

    expect(write).toHaveBeenCalledOnce();
  });

  it("remembers at most so many, the expired and then the oldest forgotten first", async () => {
    const queries = auditedQueries({ most: 2 });
    const write = writes();
    const audited = async (queryId) => {
      const before = write.mock.calls.length;

      await queries.auditOf(pair(queryId), 5_000, write);

      return write.mock.calls.length === before;
    };

    await queries.auditOf(pair("a"), 5_000, write);
    await queries.auditOf(pair("b"), 1_500, write);
    vi.setSystemTime(2_000);
    await queries.auditOf(pair("c"), 5_000, write);

    expect(queries.size()).toBe(2);
    expect(await audited("a")).toBe(true);

    await queries.auditOf(pair("d"), 5_000, write);

    expect(queries.size()).toBe(2);
    expect(await audited("d")).toBe(true);
    expect(await audited("c")).toBe(false);
  });
});
