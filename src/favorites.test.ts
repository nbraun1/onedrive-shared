import { describe, expect, it } from "vitest";
import { canFavorite, isFavorite, loadFavorites, toggleFavorite, type Favorite } from "./favorites";

function memory(initial: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(initial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as unknown as Storage;
}
const photo: Favorite = {
  driveId: "D",
  crumbs: [{ id: "root", name: "Link" }, { id: "a", name: "Alpha" }],
  item: { id: "p", name: "p.jpg", size: 5, file: { mimeType: "image/jpeg" }, webUrl: "https://onedrive.example/p" },
};

describe("toggleFavorite", () => {
  it("adds, then removes", () => {
    const st = memory();
    expect(isFavorite(toggleFavorite(photo, st), photo)).toBe(true);
    expect(loadFavorites(st)).toEqual([photo]);
    expect(isFavorite(toggleFavorite(photo, st), photo)).toBe(false);
    expect(loadFavorites(st)).toEqual([]);
  });

  it("saves no addresses that expire", () => {
    const st = memory();
    const full = { ...photo, item: { ...photo.item, "@microsoft.graph.downloadUrl": "https://dl/x", thumbnails: [{ small: { url: "https://t/x" } }] } };
    toggleFavorite(full, st);
    expect(loadFavorites(st)).toEqual([photo]);
  });

  it("keeps the same file seen through another link apart", () => {
    const st = memory();
    toggleFavorite(photo, st);
    const other = { ...photo, crumbs: [{ id: "a", name: "Alpha" }] };
    expect(isFavorite(loadFavorites(st), other)).toBe(false);
    expect(toggleFavorite(other, st)).toHaveLength(2);
    expect(toggleFavorite(photo, st)).toEqual([other]);
  });
});

it.each([
  ["nothing", undefined],
  ["broken JSON", "{oops"],
  ["not a list", '{"a":1}'],
  ["entries of the wrong shape", JSON.stringify([null, 5, {}, { ...photo, driveId: 1 }, { ...photo, crumbs: [] }, { ...photo, crumbs: "x" }, { ...photo, crumbs: [{ id: "a" }] }, { ...photo, item: null }, { ...photo, item: { id: "p" } }])],
])("ignores %s in the storage", (_, saved) => {
  expect(loadFavorites(memory(saved === undefined ? {} : { favorites: saved }))).toEqual([]);
});

it("keeps the good entries next to a broken one", () => {
  expect(loadFavorites(memory({ favorites: JSON.stringify([null, photo]) }))).toEqual([photo]);
});

it.each([
  [{ name: "Trips", folder: {} }, true],
  [{ name: "a.jpg", file: {} }, true],
  [{ name: "a.mov", file: {} }, true],
  [{ name: "a.mp3", file: {} }, false],
  [{ name: "a.txt", file: {} }, false],
  [{ name: "a.pdf", file: {} }, false],
])("%j can be a favorite: %s", (item, yes) => {
  expect(canFavorite({ id: "1", ...item })).toBe(yes);
});
