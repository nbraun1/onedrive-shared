import type { DriveItem } from "./graph";
import { viewKind } from "./viewer";

type Crumb = { id: string; name: string };
/** A folder, photo or video marked on this device. `crumbs` run from the link's folder to the folder that holds the item. */
export type Favorite = {
  driveId: string;
  crumbs: Crumb[];
  item: Pick<DriveItem, "id" | "name" | "size" | "file" | "folder" | "webUrl">;
};

const isNamed = (v: unknown): v is Crumb =>
  !!v && typeof v === "object" && ["id", "name"].every((k) => typeof (v as Record<string, unknown>)[k] === "string");
const isValid = (f: unknown): f is Favorite => {
  const { driveId, crumbs, item } = (f ?? {}) as Partial<Record<keyof Favorite, unknown>>;
  return typeof driveId === "string" && Array.isArray(crumbs) && crumbs.length > 0 && crumbs.every(isNamed) && isNamed(item);
};

export function loadFavorites(st: Storage = localStorage): Favorite[] {
  try {
    const list: unknown = JSON.parse(st.getItem("favorites") ?? "[]");
    return Array.isArray(list) ? list.filter(isValid) : [];
  } catch {
    return [];
  }
}

export const canFavorite = (item: DriveItem) => !!item.folder || ["image", "video"].includes(viewKind(item) ?? "");

/** The same item seen through another link is another favorite: removing one link must not take the other's away. */
const same = (a: Favorite, b: Favorite) => a.item.id === b.item.id && a.driveId === b.driveId && a.crumbs[0].id === b.crumbs[0].id;
export const isFavorite = (list: Favorite[], f: Favorite) => list.some((x) => same(x, f));

/** Adds or removes `f` and returns the saved list. */
export function toggleFavorite(f: Favorite, st: Storage = localStorage): Favorite[] {
  const list = loadFavorites(st);
  const { id, name, size, file, folder, webUrl } = f.item; // nothing that gets old: item counts, thumbnail and download addresses
  const next = isFavorite(list, f) ? list.filter((x) => !same(x, f)) : [...list, { ...f, item: { id, name, size, file, folder: folder && {}, webUrl } }];
  st.setItem("favorites", JSON.stringify(next));
  return next;
}
