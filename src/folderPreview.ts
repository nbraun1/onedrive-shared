import type { DriveItem } from "./graph";
import { viewKind } from "./viewer";

export type Thumb = NonNullable<DriveItem["thumbnails"]>[number];

const TTL = 50 * 60_000; // thumbnail addresses live about an hour, like download URLs
const cache = new Map<string, { at: number; thumb: Promise<Thumb | null> }>(); // the promise, so calls while one is asking share it

/** The first photo or video with a thumbnail; `items` come newest first. */
export function pickPreview(items: DriveItem[]): Thumb | null {
  const hit = items.find((i) => ["image", "video"].includes(viewKind(i) ?? "") && i.thumbnails?.[0]);
  return hit?.thumbnails?.[0] ?? null;
}

/** A folder's preview picture, or null for none. A failure is cached as none too, so one bad folder isn't asked on every redraw. */
export async function previewFor(
  list: (driveId: string, id: string) => Promise<DriveItem[]>,
  driveId: string,
  folder: DriveItem,
  now = Date.now(),
): Promise<Thumb | null> {
  if (!folder.folder?.childCount) return null;
  const key = `${driveId}:${folder.id}:${folder.lastModifiedDateTime}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL) return hit.thumb;
  const thumb = list(driveId, folder.id).then(pickPreview, () => null);
  cache.set(key, { at: now, thumb });
  return thumb;
}
