import { describe, expect, it } from "vitest";
import { createTree, filterHits, matches, type FolderHit } from "./search";
import type { DriveItem } from "./graph";

describe("matches", () => {
  it.each([
    ["Über Reise", "uber", true],
    ["U\u0308ber", "über", true], // decomposed umlaut in the name
    ["Ärger", "ÄR", true],
    ["Trip 2024", "2024 trip", true],
    ["Trip 2024", "  trip  ", true],
    ["Trip", "trip x", false],
    ["axb", "a.b", false],
    ["a(b", "a(", true],
  ])("%s ~ %s → %s", (name, query, want) => {
    expect(matches(name, query)).toBe(want);
  });
});

describe("filterHits", () => {
  const hit = (name: string): FolderHit => ({ item: { id: name, name, folder: {} }, crumbs: [{ id: "r", name: "Root" }, { id: name, name }] });
  it("keeps matches sorted like the folder list", () => {
    expect(filterHits([hit("x10"), hit("y"), hit("x9")], "x")).toEqual({ shown: [hit("x9"), hit("x10")], total: 2 });
  });
  it("shows at most 200 but counts all", () => {
    const r = filterHits(Array.from({ length: 205 }, (_, i) => hit(`x${i}`)), "x");
    expect(r.shown).toHaveLength(200);
    expect(r.total).toBe(205);
  });
});

describe("createTree", () => {
  // id → children; names equal ids
  const fakeTree: Record<string, string[]> = { r: ["A", "B", "f.txt"], A: ["A1", "a.jpg"], A1: ["A2"], A2: [], B: [] };
  const item = (id: string): DriveItem => (id.includes(".") ? { id, name: id, file: {} } : { id, name: id, folder: {} });
  const list = async (id: string) => (fakeTree[id] ?? []).map(item);
  const root = { id: "r", name: "Root" };

  it("finds every folder with its path, and no files", async () => {
    const t = createTree(list, root);
    await t.run(() => {});
    expect(t.done).toBe(true);
    expect(t.hits.map((h) => h.crumbs.map((c) => c.name).join("/"))).toEqual(["Root/A", "Root/B", "Root/A/A1", "Root/A/A1/A2"]);
  });

  it("asks at most 4 folders at once", async () => {
    let now = 0, most = 0;
    const wide = async (id: string) => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 1));
      now--;
      return id === "r" ? Array.from({ length: 10 }, (_, i) => item(`s${i}`)) : [];
    };
    const t = createTree(wide, root);
    await t.run(() => {});
    expect(t.hits).toHaveLength(10);
    expect(most).toBe(4);
  });

  it("keeps what it found when a folder fails, and Retry asks only that folder", async () => {
    const asked: string[] = [];
    let failA = true;
    const flaky = async (id: string) => {
      asked.push(id);
      if (id === "A" && failA) throw new Error("boom");
      return list(id);
    };
    const t = createTree(flaky, root);
    await t.run(() => {});
    expect(t.done).toBe(false);
    expect(String(t.error)).toContain("boom");
    expect(t.hits.map((h) => h.item.name)).toEqual(["A", "B"]);
    failA = false;
    asked.length = 0;
    await t.run(() => {});
    expect(asked).toEqual(["A", "A1", "A2"]);
    expect(t.done).toBe(true);
    expect(t.error).toBeUndefined();
  });

  it("a second run while one is going joins it", async () => {
    let calls = 0;
    const t = createTree(async (id) => (calls++, list(id)), root);
    await Promise.all([t.run(() => {}), t.run(() => {})]);
    expect(calls).toBe(5);
  });

  it("reports progress as folders arrive", async () => {
    const t = createTree(list, root);
    const seen: number[] = [];
    await t.run(() => seen.push(t.hits.length));
    expect(seen[0]).toBe(2);
    expect(seen.at(-1)).toBe(4);
  });
});
