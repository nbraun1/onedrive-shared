import { describe, expect, it, vi } from "vitest";
import { pickPreview, previewFor } from "./folderPreview";
import type { DriveItem } from "./graph";

const thumbs = (id: string) => [{ small: { url: `s/${id}` }, large: { url: `l/${id}` } }];
const file = (name: string, withThumbs = true): DriveItem => ({ id: name, name, file: {}, thumbnails: withThumbs ? thumbs(name) : [] });

describe("pickPreview", () => {
  it("takes the first photo or video that has a thumbnail", () => {
    const items = [{ id: "f", name: "Sub", folder: {}, thumbnails: thumbs("f") }, file("doc.pdf"), file("a.jpg", false), file("clip.mp4"), file("b.jpg")];
    expect(pickPreview(items)).toEqual(thumbs("clip.mp4")[0]);
  });
  it("is null without photos or videos", () => {
    expect(pickPreview([])).toBeNull();
    expect(pickPreview([file("doc.pdf"), file("a.jpg", false)])).toBeNull();
  });
});

describe("previewFor", () => {
  const folder = (id: string, modified = "2026-11-01T10:00:00Z", childCount = 3): DriveItem => ({ id, name: id, folder: { childCount }, lastModifiedDateTime: modified });
  const lister = () => vi.fn(async () => [file("p.jpg")]);

  it("asks once per folder while the answer is fresh", async () => {
    const list = lister();
    expect(await previewFor(list, "d", folder("a"), 0)).toEqual(thumbs("p.jpg")[0]);
    expect(await previewFor(list, "d", folder("a"), 49 * 60_000)).toEqual(thumbs("p.jpg")[0]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledWith("d", "a");
  });
  it("asks again after 50 minutes, when the thumbnail address may have expired", async () => {
    const list = lister();
    await previewFor(list, "d", folder("b"), 0);
    await previewFor(list, "d", folder("b"), 50 * 60_000);
    expect(list).toHaveBeenCalledTimes(2);
  });
  it("asks again when the folder changed", async () => {
    const list = lister();
    await previewFor(list, "d", folder("c"), 0);
    await previewFor(list, "d", folder("c", "2026-12-01T10:00:00Z"), 1);
    expect(list).toHaveBeenCalledTimes(2);
  });
  it("two calls at the same time share one request", async () => {
    const list = lister();
    const [a, b] = await Promise.all([previewFor(list, "d", folder("p"), 0), previewFor(list, "d", folder("p"), 1)]);
    expect(a).toEqual(b);
    expect(list).toHaveBeenCalledTimes(1);
  });
  it("asks nothing for an empty folder", async () => {
    const list = lister();
    expect(await previewFor(list, "d", folder("e", undefined, 0), 0)).toBeNull();
    expect(list).not.toHaveBeenCalled();
  });
  it("a failing request gives no preview, and is not repeated while fresh", async () => {
    const list = vi.fn(async () => {
      throw new Error("400");
    });
    expect(await previewFor(list, "d", folder("x"), 0)).toBeNull();
    expect(await previewFor(list, "d", folder("x"), 1)).toBeNull();
    expect(list).toHaveBeenCalledTimes(1);
  });
});
