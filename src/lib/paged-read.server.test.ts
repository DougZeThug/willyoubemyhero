import { describe, expect, it } from "vitest";
import { readAllRows, readAllRowsById } from "./paged-read.server";

/** A table of `total` rows that answers `.range(from, to)` the way PostgREST does. */
function table(total: number) {
  const ranges: [number, number][] = [];
  const page = async (from: number, to: number) => {
    ranges.push([from, to]);
    const data = Array.from({ length: Math.max(0, Math.min(to + 1, total) - from) }, (_, i) => ({
      id: from + i,
    }));
    return { data, error: null };
  };
  return { page, ranges };
}

describe("readAllRows", () => {
  it("reads past the 1000-row cap rather than stopping at it", async () => {
    const { page, ranges } = table(2_350);
    const rows = await readAllRows(page);
    expect(rows.map((r) => r.id)).toEqual(Array.from({ length: 2_350 }, (_, i) => i));
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
      [2350, 3349],
    ]);
  });

  it("reads every row from a server that caps pages below the page size", async () => {
    const capped = async (from: number, to: number) => {
      const end = Math.min(to + 1, from + 500, 1_300);
      return {
        data: Array.from({ length: Math.max(0, end - from) }, (_, i) => ({ id: from + i })),
        error: null,
      };
    };
    const rows = await readAllRows(capped);
    expect(rows.map((r) => r.id)).toEqual(Array.from({ length: 1_300 }, (_, i) => i));
  });

  it("asks once more when the table is an exact multiple of a page", async () => {
    const { page, ranges } = table(1_000);
    expect(await readAllRows(page)).toHaveLength(1_000);
    expect(ranges).toHaveLength(2);
  });

  it("reads an empty table as no rows, in one query", async () => {
    const { page, ranges } = table(0);
    expect(await readAllRows(page)).toEqual([]);
    expect(ranges).toHaveLength(1);
  });

  it("treats a null page as empty", async () => {
    expect(await readAllRows(async () => ({ data: null, error: null }))).toEqual([]);
  });

  it("throws on a failed page instead of returning what was read so far", async () => {
    let calls = 0;
    const failing = async (from: number, to: number) => {
      calls++;
      if (calls === 2) return { data: null, error: { message: "page 2 failed" } };
      return { data: Array.from({ length: to - from + 1 }, (_, i) => from + i), error: null };
    };
    await expect(readAllRows(failing)).rejects.toMatchObject({ message: "page 2 failed" });
  });
});

describe("readAllRowsById", () => {
  const row = (n: number) => ({ id: `10000000-0000-4000-8000-${String(n).padStart(12, "0")}` });

  /** A table that answers at most `cap` rows after an id, and changes after its first page. */
  function changing(before: { id: string }[], after: { id: string }[], cap = 1_000) {
    const asked: string[] = [];
    const page = async (from: string) => {
      const rows = asked.push(from) === 1 ? before : after;
      return { data: rows.filter((r) => r.id > from).slice(0, cap), error: null };
    };
    return { page, asked };
  }

  it("goes on after the last row it got, whatever the server's cap, until there are none", async () => {
    const rows = Array.from({ length: 1_200 }, (_, i) => row(i));
    const { page, asked } = changing(rows, rows, 500);
    expect(await readAllRowsById(page)).toEqual(rows);
    expect(asked.slice(1)).toEqual([row(499).id, row(999).id, row(1_199).id]);
  });

  it("repeats nobody and skips nobody when an earlier row comes or goes in between", async () => {
    const rows = Array.from({ length: 6 }, (_, i) => row(i + 1));
    for (const now of [[row(0), ...rows], rows.slice(2)]) {
      expect(await readAllRowsById(changing(rows, now, 3).page)).toEqual(rows);
    }
  });

  it("throws on a failed page instead of returning what was read so far", async () => {
    let calls = 0;
    const failing = async () =>
      ++calls === 1
        ? { data: [row(1)], error: null }
        : { data: null, error: { message: "page 2 failed" } };
    await expect(readAllRowsById(failing)).rejects.toMatchObject({ message: "page 2 failed" });
  });
});
