import { describe, expect, it } from "vitest";
import { readRooms } from "./read-rooms.js";

describe("readRooms", () => {
  it("admits at most so many reads at once", () => {
    const rooms = readRooms({ atOnce: 2, perQuery: 2 });
    const first = rooms.enter("a");

    expect(rooms.enter("b")).toEqual(expect.any(Function));
    expect(rooms.enter("c")).toBeNull();

    first();

    expect(rooms.enter("c")).toEqual(expect.any(Function));
    expect(rooms.running()).toBe(2);
  });

  it("admits at most so many reads at once for one query", () => {
    const rooms = readRooms({ atOnce: 8, perQuery: 2 });
    const first = rooms.enter("a");

    rooms.enter("a");

    expect(rooms.enter("a")).toBeNull();
    expect(rooms.enter("b")).toEqual(expect.any(Function));

    first();

    expect(rooms.enter("a")).toEqual(expect.any(Function));
  });

  it("releases a read once, however often it is released", () => {
    const rooms = readRooms({ atOnce: 2, perQuery: 2 });
    const release = rooms.enter("a");

    rooms.enter("a");
    release();
    release();

    expect(rooms.running()).toBe(1);
    expect(rooms.enter("a")).toEqual(expect.any(Function));
    expect(rooms.enter("a")).toBeNull();
  });
});
