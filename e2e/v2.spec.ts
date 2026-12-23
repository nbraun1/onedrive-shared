import { devices, expect, test, type Page } from "@playwright/test";
import { EDIT_LINK, OTHER_LINK, THIRD_LINK, fakeOneDrive } from "./fakeOneDrive";

async function boot(page: Page, init?: () => void) {
  await page.addInitScript(() => (window.__TEST_TOKEN__ = "test-token"));
  if (init) await page.addInitScript(init);
  const drive = await fakeOneDrive(page);
  await page.goto("./");
  return drive;
}
async function addLink(page: Page, link: string, name = "") {
  await page.getByLabel("Link name").fill(name);
  await page.getByLabel("Share link").fill(link);
  await page.getByRole("button", { name: "Add" }).click();
}
const crumbs = (page: Page) => page.getByRole("navigation", { name: "Path" });
const openLinks = async (page: Page) => {
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Links" }).click();
};
const links = (page: Page) => page.getByRole("list", { name: "Saved links" }).getByRole("listitem");

test.describe("saved links", () => {
  test("adds, names, switches, renames and removes links", async ({ page }) => {
    await boot(page);
    await expect(page.getByRole("heading", { name: "Links" })).toBeVisible();
    await addLink(page, EDIT_LINK, "Urlaub");
    await expect(crumbs(page)).toContainText("Urlaub");
    await openLinks(page);
    await addLink(page, OTHER_LINK);
    await expect(crumbs(page)).toContainText("Beta");
    await openLinks(page);
    await expect(links(page)).toHaveCount(2);
    await page.getByRole("button", { name: "Urlaub", exact: true }).click();
    await expect(page.getByRole("button", { name: "readme.txt", exact: true })).toBeVisible();

    await openLinks(page);
    await page.getByRole("button", { name: "Actions for Urlaub" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Rename" }).click();
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("Ferien");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("button", { name: "Ferien", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Actions for Beta" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("dialog")).toContainText("Remove 'Beta'? Files in OneDrive are not affected.");
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(links(page)).toHaveCount(1);

    await addLink(page, EDIT_LINK, "Again");
    await expect(page.getByRole("status")).toContainText("Already saved as 'Ferien'");
    await openLinks(page);
    await expect(links(page)).toHaveCount(1);
  });

  test("reopens the last link after a reload", async ({ page }) => {
    await boot(page);
    await addLink(page, OTHER_LINK, "Second");
    await expect(crumbs(page)).toContainText("Second");
    await page.reload();
    await expect(crumbs(page)).toContainText("Second");
  });

  test("removing the open link returns to the list", async ({ page }) => {
    await boot(page);
    await addLink(page, EDIT_LINK, "Only");
    await openLinks(page);
    await page.getByRole("button", { name: "Actions for Only" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(page.getByText("No saved links yet")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Links" })).toBeVisible();
  });

  test("migrates the link saved by the previous version", async ({ page }) => {
    await boot(page, () =>
      localStorage.setItem("share", JSON.stringify({ driveId: "D", itemId: "n1", name: "Friend's folder", canEdit: true })),
    );
    await expect(page.getByRole("button", { name: "Friend's folder", exact: true }).first()).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("share"))).toBeNull();
  });

  test("rejects a name longer than 60 characters", async ({ page }) => {
    await boot(page);
    await addLink(page, EDIT_LINK, "x".repeat(61));
    await expect(page.getByRole("alert")).toHaveText("Name is too long (max 60 characters)");
  });
});

type Drive = Awaited<ReturnType<typeof fakeOneDrive>>;
async function gallery(page: Page, setup?: (state: Drive["state"]) => void) {
  const drive = await boot(page);
  setup?.(drive.state);
  await addLink(page, EDIT_LINK);
  await page.getByRole("button", { name: "Alpha", exact: true }).click();
  await page.getByRole("button", { name: "Gallery", exact: true }).click();
  await expect(page.getByRole("button", { name: "photo1.jpg", exact: true })).toBeVisible();
  return drive;
}
const viewer = (page: Page) => page.getByRole("dialog", { name: "Viewer" });
const original = (page: Page) => viewer(page).locator(".slide.current img.original");

test("shows thumbnails for files, and for folders only from photos inside", async ({ page }) => {
  await boot(page);
  await addLink(page, EDIT_LINK);
  const readme = page.getByRole("listitem").filter({ hasText: "readme.txt" });
  await expect(readme.locator("img")).toHaveCount(0);
  await expect(page.getByRole("listitem").filter({ hasText: "Alpha" }).locator("img")).toHaveCount(0);
  await page.getByRole("button", { name: "Alpha", exact: true }).click();
  await page.getByRole("button", { name: "Gallery", exact: true }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "photo1.jpg" }).locator("img")).toHaveAttribute("src", /^https:\/\/thumb\.example\//);
});

test.describe("viewer", () => {
  test("shows images with a fresh download URL and steps through files", async ({ page }) => {
    const drive = await gallery(page);
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(viewer(page)).toContainText("3 / 5");
    await expect(original(page)).toHaveAttribute("src", /photo1\.jpg\?l=1$/);
    expect(drive.state.itemGets).toBe(0); // the listing already carried the download URL
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("photo2.png");
    await expect(viewer(page)).toContainText("4 / 5");
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("5 / 5");
    await expect(viewer(page).getByRole("button", { name: "Next" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(viewer(page)).toHaveCount(0);
  });

  test("swipes to the previous file", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "photo2.png", exact: true }).click();
    await expect(viewer(page)).toContainText("4 / 5");
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + 50, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, y, { steps: 5 });
    await page.mouse.up();
    await expect(viewer(page)).toContainText("3 / 5");
  });

  test("ignores swipes on the audio controls", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "song.wav", exact: true }).click();
    const audio = viewer(page).locator("audio");
    await expect(audio).toBeVisible();
    const box = (await audio.boundingBox())!;
    const y = box.y + box.height * 0.9;
    await page.mouse.move(box.x + box.width - 20, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 20, y, { steps: 5 });
    await page.mouse.up();
    await expect(viewer(page)).toContainText("5 / 5");
  });

  test("first file has no previous", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "clip.mp4", exact: true }).click();
    await expect(viewer(page)).toContainText("1 / 5");
    await expect(viewer(page).getByRole("button", { name: "Previous" })).toBeDisabled();
  });

  test("shows text files, reading only the first megabyte", async ({ page }) => {
    const drive = await gallery(page);
    await page.getByRole("button", { name: "notes.txt", exact: true }).click();
    await expect(viewer(page).locator("pre")).toHaveText("Hello from notes");
    expect(drive.state.dlRequests.find((r) => r.url.includes("notes.txt"))!.range).toBe("bytes=0-1048575");
  });

  test("a video the browser cannot play shows a way out", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "clip.mp4", exact: true }).click();
    await expect(viewer(page)).toContainText("Can't show this file here");
    await expect(viewer(page).getByRole("button", { name: "Open in OneDrive" }).first()).toBeVisible();
  });

  test("a failing download URL keeps the preview and says why", async ({ page }) => {
    await gallery(page, (s) => ((s.listingUrls = false), (s.failDownloadUrl = true)));
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(viewer(page).locator(".slide.current")).toContainText("Showing preview");
    await expect(viewer(page).locator(".slide.current")).toContainText("OneDrive error 500");
    await expect(viewer(page).locator(".slide.current img.preview")).toBeVisible();
  });

  test("files the browser cannot show open in OneDrive", async ({ page }) => {
    await gallery(page);
    const opened = page.context().waitForEvent("request", (r) => r.url().startsWith("https://onedrive.example/"));
    await page.getByRole("button", { name: "doc.pdf", exact: true }).click();
    await opened;
    await expect(viewer(page)).toHaveCount(0);
  });

  test("fast stepping ends on the right file", async ({ page }) => {
    await gallery(page, (s) => ((s.listingUrls = false), (s.dlDelayMs = 400)));
    await page.getByRole("button", { name: "clip.mp4", exact: true }).click();
    await expect(viewer(page)).toContainText("1 / 5");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("3 / 5");
    await expect(original(page)).toHaveAttribute("src", /photo1\.jpg/);
    await page.waitForTimeout(1000);
    await expect(original(page)).toHaveAttribute("src", /photo1\.jpg/);
    await expect(viewer(page).locator(".slide.current pre")).toHaveCount(0);
  });

  test("big files are saved through the download URL directly", async ({ page }) => {
    const drive = await gallery(page);
    await page.getByRole("button", { name: "clip.mp4", exact: true }).click();
    await expect(viewer(page)).toContainText("Can't show this file here");
    const before = drive.state.dlRequests.length;
    const opened = page.context().waitForEvent("request", (r) => /^https:\/\/dl\.example\/.*clip\.mp4/.test(r.url()));
    await viewer(page).getByRole("button", { name: "Save" }).click();
    await opened;
    expect(drive.state.dlRequests.length).toBe(before); // no in-memory download of the 300 MB file
  });
});

/** iOS-like sharing: records the types of the files handed to the share sheet in window.shared. */
const stubShare = (page: Page) =>
  page.addInitScript(() => {
    navigator.canShare = () => true;
    navigator.share = async (d?: ShareData) => void ((window as unknown as { shared: string[] }).shared = (d?.files ?? []).map((f) => f.type));
  });
const shared = (page: Page) => page.evaluate(() => (window as unknown as { shared?: string[] }).shared);

test("Save hands the share sheet the photo's own type and says Save to Photos", async ({ page }) => {
  await stubShare(page);
  await gallery(page); // the fake download server answers photo1.jpg as image/png, OneDrive's item says image/jpeg
  await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
  await viewer(page).getByRole("button", { name: "Save" }).click();
  await viewer(page).getByRole("button", { name: "Save to Photos" }).click();
  await expect.poll(() => shared(page)).toEqual(["image/jpeg"]);
});

test("a generic OneDrive type gives way to the download's own", async ({ page }) => {
  await stubShare(page);
  await gallery(page, (s) => (s.mimeOf["photo1.jpg"] = "application/octet-stream"));
  await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
  await viewer(page).getByRole("button", { name: "Save" }).click();
  await viewer(page).getByRole("button", { name: "Save to Photos" }).click();
  await expect.poll(() => shared(page)).toEqual(["image/png"]);
});

test("Save keeps Save / Share for files that aren't photos or videos", async ({ page }) => {
  await stubShare(page);
  await gallery(page);
  await page.getByRole("button", { name: "notes.txt", exact: true }).click();
  await viewer(page).getByRole("button", { name: "Save" }).click();
  await expect(viewer(page).getByRole("button", { name: "Save / Share" })).toBeVisible();
});

test.describe("viewer on a desktop browser", () => {
  const { defaultBrowserType: _, ...desktop } = devices["Desktop Chrome"];
  test.use(desktop);
  test("saves a file as a download", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await viewer(page).getByRole("button", { name: "Save" }).click();
    const download = page.waitForEvent("download");
    await viewer(page).getByRole("button", { name: "Save / Share" }).click();
    expect((await download).suggestedFilename()).toBe("photo1.jpg");
  });
});

test.describe("viewer review fixes", () => {
  test("Save waits for the file and uses a fresh download URL", async ({ page }) => {
    const drive = await gallery(page, (s) => ((s.listingUrls = false), (s.dlDelayMs = 800)));
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(viewer(page).getByRole("button", { name: "Save" })).toBeDisabled();
    await expect(original(page)).toBeVisible();
    drive.state.dlDelayMs = 0;
    await page.waitForTimeout(1000); // neighbours finish resolving their URLs
    const before = drive.state.itemGets;
    await viewer(page).getByRole("button", { name: "Save" }).click();
    await expect(viewer(page).getByRole("button", { name: "Save / Share" })).toBeVisible();
    expect(drive.state.itemGets).toBe(before + 1); // Save asked for a fresh URL
    expect(drive.state.dlRequests.some((r) => r.url.includes(`photo1.jpg?v=${drive.state.dlCalls}`))).toBe(true);
  });

  test("a second finger does not count as a swipe", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "photo2.png", exact: true }).click();
    await expect(viewer(page)).toContainText("4 / 5");
    await viewer(page).locator(".stage").evaluate((stage) => {
      const r = stage.getBoundingClientRect();
      const y = r.top + r.height / 2;
      stage.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: false, clientX: r.left + 200, clientY: y }));
      stage.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: false, clientX: r.left + 20, clientY: y }));
    });
    await page.waitForTimeout(300);
    await expect(viewer(page)).toContainText("4 / 5");
  });
});

test.describe("viewer error details", () => {
  test("shows OneDrive's error for the download link", async ({ page }) => {
    const drive = await gallery(page, (s) => (s.listingUrls = false));
    drive.state.dlResponse = { status: 400, body: { error: { code: "invalidRequest", message: "Invalid select" } } };
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(viewer(page)).toContainText("Download link: OneDrive error 400 (invalidRequest): Invalid select");
  });
  test("says which fields came back when a video has no download address", async ({ page }) => {
    const drive = await gallery(page, (s) => (s.listingUrls = false));
    drive.state.dlResponse = { status: 200, body: { id: "x", name: "clip.mp4" } };
    await page.getByRole("button", { name: "clip.mp4", exact: true }).click();
    await expect(viewer(page)).toContainText("Download link: OneDrive returned no download address (fields: id, name)");
  });
  test("asks OneDrive for a preview when the listing has none and there is no download address", async ({ page }) => {
    const drive = await gallery(page, (s) => ((s.listingUrls = false), (s.noThumbs = true)));
    drive.state.dlResponse = { status: 200, body: { id: "x" } };
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(viewer(page).locator(".slide.current img.preview")).toHaveAttribute("src", /^https:\/\/thumb\.example\/.*size=2048$/);
    await expect(viewer(page)).toContainText("Showing preview");
  });
  test("says when a video cannot be played", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "clip.mp4", exact: true }).click();
    await expect(viewer(page)).toContainText("Video could not be played");
  });
});

test.describe("reorder links", () => {
  async function threeLinks(page: Page) {
    await boot(page);
    for (const [link, name] of [[EDIT_LINK, "A"], [OTHER_LINK, "B"], [THIRD_LINK, "C"]]) {
      await addLink(page, link, name);
      await expect(crumbs(page)).toContainText(name);
      await openLinks(page);
    }
  }
  const order = (page: Page) => links(page).locator(".name").evaluateAll((els) => els.map((e) => e.firstChild!.textContent));
  async function drag(page: Page, label: string, toY: (box: { y: number; height: number }) => number, target: string) {
    const handle = (await page.getByRole("button", { name: `Reorder ${label}` }).boundingBox())!;
    const dest = (await page.getByRole("button", { name: target, exact: true }).boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, toY(dest), { steps: 8 });
    await page.mouse.up();
  }

  test("drags a link to the top and keeps the order", async ({ page }) => {
    await threeLinks(page);
    expect(await order(page)).toEqual(["A", "B", "C"]);
    await drag(page, "C", (b) => b.y + 2, "A");
    await expect.poll(() => order(page)).toEqual(["C", "A", "B"]);
    await page.reload(); // stays on the Links screen
    await expect(page.getByRole("heading", { name: "Links" })).toBeVisible();
    expect(await order(page)).toEqual(["C", "A", "B"]);
    await page.getByRole("button", { name: "B", exact: true }).click();
    await expect(crumbs(page)).toContainText("B");
  });

  test("dropping in place keeps the order", async ({ page }) => {
    await threeLinks(page);
    await drag(page, "B", (b) => b.y + b.height / 2, "B");
    await page.waitForTimeout(200);
    expect(await order(page)).toEqual(["A", "B", "C"]);
  });

  test("drags a link down", async ({ page }) => {
    await threeLinks(page);
    await drag(page, "A", (b) => b.y + b.height - 2, "C");
    await expect.poll(() => order(page)).toEqual(["B", "C", "A"]);
  });
});

test("tapping a reorder handle keeps what you typed", async ({ page }) => {
  await boot(page);
  await addLink(page, EDIT_LINK, "A");
  await openLinks(page);
  await page.getByLabel("Share link").fill("https://1drv.ms/f/s!typed");
  const handle = (await page.getByRole("button", { name: "Reorder A" }).boundingBox())!;
  await page.mouse.move(handle.x + 5, handle.y + 5);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.getByLabel("Share link")).toHaveValue("https://1drv.ms/f/s!typed");
});

test.describe("viewer layout", () => {
  const noOverflow = (page: Page) =>
    viewer(page).evaluate((d) => ({
      v: d.scrollHeight - d.clientHeight,
      h: d.scrollWidth - d.clientWidth,
      bottom: Math.round(d.querySelector(".stage")!.getBoundingClientRect().bottom - window.innerHeight),
    }));
  for (const [name, desktop] of [["photo2.png", false], ["photo2.png", true], ["song.wav", false]] as const) {
    test(`${name} fits the screen without scrolling${desktop ? " (desktop)" : ""}`, async ({ page }) => {
      if (desktop) await page.setViewportSize({ width: 1280, height: 720 });
      await gallery(page);
      await page.getByRole("button", { name, exact: true }).click();
      if (name.endsWith(".png")) await expect.poll(() => original(page).evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
      else await expect(viewer(page).locator("audio")).toBeVisible();
      expect(await noOverflow(page)).toEqual({ v: 0, h: 0, bottom: expect.any(Number) });
      expect((await noOverflow(page)).bottom).toBeLessThanOrEqual(0);
    });
  }
});

test("the folder page behind the viewer does not scroll", async ({ page }) => {
  await boot(page);
  await addLink(page, EDIT_LINK);
  await page.getByRole("button", { name: "Alpha", exact: true }).click();
  await page.getByRole("button", { name: "Many", exact: true }).click();
  await page.getByRole("button", { name: "img10.jpg", exact: true }).click();
  await expect(viewer(page)).toContainText("1 / 40");
  const scrollable = () => page.evaluate(() => document.documentElement.scrollHeight > innerHeight && getComputedStyle(document.documentElement).overflowY !== "hidden");
  expect(await scrollable()).toBe(false);
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  expect(await scrollable()).toBe(true);
});

test.describe("fast viewer", () => {
  const slides = (page: Page) => viewer(page).locator(".slide");
  async function drag(page: Page, fraction: number) {
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    const y = box.y + box.height / 2;
    const x = box.x + box.width * 0.8;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - box.width * fraction, y, { steps: 6 });
    await page.mouse.up();
  }

  test("shows the preview instantly, then the original", async ({ page }) => {
    await gallery(page, (s) => (s.dlFileDelayMs = 1500));
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(viewer(page).locator(".slide.current img.preview")).toHaveAttribute("src", /s=large$/, { timeout: 1000 });
    await expect(viewer(page).locator(".slide.current img.preview")).toBeVisible({ timeout: 1000 });
    await expect(viewer(page).locator(".slide.current img.preview")).toHaveCount(0, { timeout: 5000 });
    await expect(original(page)).toBeVisible();
  });

  test("preloads nearby photos but not videos, audio or text", async ({ page }) => {
    const drive = await gallery(page);
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect.poll(() => drive.state.dlRequests.some((r) => r.url.includes("photo2.png"))).toBe(true);
    const fetched = drive.state.dlRequests.map((r) => r.url);
    for (const name of ["clip.mp4", "notes.txt", "song.wav"]) expect(fetched.some((u) => u.includes(name))).toBe(false);
  });

  test("falls back to asking OneDrive when the listing has no download URL", async ({ page }) => {
    const drive = await gallery(page, (s) => (s.listingUrls = false));
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(original(page)).toHaveAttribute("src", /\?v=\d+$/);
    expect(drive.state.itemGets).toBeGreaterThan(0);
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("4 / 5");
    await page.waitForTimeout(300);
    const after = drive.state.itemGets;
    await page.keyboard.press("ArrowLeft");
    await expect(viewer(page)).toContainText("3 / 5");
    await page.waitForTimeout(300);
    expect(drive.state.itemGets).toBe(after);
  });

  test("asks OneDrive again when the listing is older than 50 minutes", async ({ page }) => {
    await page.clock.install();
    const drive = await gallery(page);
    await page.clock.fastForward("51:00");
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(original(page)).toHaveAttribute("src", /\?v=\d+$/);
    expect(drive.state.itemGets).toBeGreaterThan(0);
  });

  test("keeps the preview when the original fails", async ({ page }) => {
    await gallery(page, (s) => (s.failOriginal = "photo1.jpg"));
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(viewer(page).locator(".slide.current")).toContainText("Showing preview");
    await expect(viewer(page).locator(".slide.current img.preview")).toBeVisible();
  });

  test("a short drag snaps back, a long one moves on", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(viewer(page)).toContainText("3 / 5");
    await drag(page, 0.1);
    await page.waitForTimeout(400);
    await expect(viewer(page)).toContainText("3 / 5");
    await drag(page, 0.6);
    await expect(viewer(page)).toContainText("4 / 5");
    expect(await slides(page).count()).toBeLessThanOrEqual(3);
  });

  test("a big folder keeps at most three slides", async ({ page }) => {
    await boot(page);
    await addLink(page, EDIT_LINK);
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await page.getByRole("button", { name: "Many", exact: true }).click();
    await page.getByRole("button", { name: "img20.jpg", exact: true }).click();
    for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("17 / 40");
    expect(await slides(page).count()).toBeLessThanOrEqual(3);
  });

  test("videos show a still at once and audio stops when swiped away", async ({ page }) => {
    await gallery(page);
    // the test clip is unplayable, so check it as the not-yet-loaded neighbour of notes.txt
    await page.getByRole("button", { name: "notes.txt", exact: true }).click();
    const neighbour = viewer(page).locator(".slide:not(.current) video");
    await expect(neighbour).toHaveAttribute("poster", /s=large$/);
    await expect(neighbour).toHaveJSProperty("preload", "none");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "song.wav", exact: true }).click();
    const audio = viewer(page).locator(".slide.current audio");
    await expect(audio).toBeVisible();
    await audio.evaluate((a: HTMLAudioElement) => a.play().catch(() => {}));
    await page.keyboard.press("ArrowLeft");
    await expect(viewer(page)).toContainText("4 / 5");
    await expect.poll(() => viewer(page).locator("audio").evaluateAll((els) => els.every((a) => (a as HTMLAudioElement).paused))).toBe(true);
  });
});

test.describe("fast viewer review fixes", () => {
  async function many(page: Page, setup?: (s: Drive["state"]) => void) {
    const drive = await boot(page);
    setup?.(drive.state);
    await addLink(page, EDIT_LINK);
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await page.getByRole("button", { name: "Many", exact: true }).click();
    await page.getByRole("button", { name: "img20.jpg", exact: true }).click();
    return drive;
  }
  const fetchedNames = (drive: Drive) => drive.state.dlRequests.map((r) => decodeURIComponent(new URL(r.url).pathname.split("/").pop()!));

  test("closing during the slide animation loads nothing more", async ({ page }) => {
    const drive = await many(page);
    await expect(viewer(page)).toContainText("11 / 40");
    await page.waitForTimeout(300);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(600);
    expect(fetchedNames(drive)).not.toContain("img23.jpg");
  });

  test("slides dropped while their URL was loading do not download", async ({ page }) => {
    const drive = await many(page, (s) => ((s.listingUrls = false), (s.dlDelayMs = 500)));
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("15 / 40");
    await page.waitForTimeout(2000);
    const names = fetchedNames(drive);
    for (const gone of ["img18.jpg", "img19.jpg", "img20.jpg", "img21.jpg"]) expect(names).not.toContain(gone);
    expect(names).toContain("img24.jpg");
  });

  test("a cached URL older than 50 minutes is fetched again", async ({ page }) => {
    await page.clock.install();
    const drive = await gallery(page);
    await page.getByRole("button", { name: "song.wav", exact: true }).click();
    await expect(viewer(page)).toContainText("5 / 5");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
    await expect(viewer(page)).toContainText("2 / 5");
    await page.clock.fastForward("51:00");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("5 / 5");
    await expect(viewer(page).locator(".slide.current audio")).toHaveAttribute("src", /\?v=\d+$/);
    expect(drive.state.itemGets).toBeGreaterThan(0);
  });

  test("Save stays usable when the download link failed", async ({ page }) => {
    await gallery(page, (s) => ((s.listingUrls = false), (s.failDownloadUrl = true)));
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(viewer(page).locator(".slide.current")).toContainText("Showing preview");
    await expect(viewer(page).getByRole("button", { name: "Save" })).toBeEnabled();
  });

  test("off-screen slides are hidden from screen readers", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(viewer(page).locator(".slide[inert]")).toHaveCount(2);
    await expect(viewer(page).locator(".slide.current")).not.toHaveAttribute("inert");
  });

  test("a drag released outside the photo still completes", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * 0.8, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.2, y, { steps: 6 });
    await page.mouse.move(box.x + box.width * 0.2, box.y - 40, { steps: 3 }); // over the top bar
    await page.mouse.up();
    await expect(viewer(page)).toContainText("4 / 5");
  });
});

test.describe("back navigation", () => {
  const back = (page: Page) => page.evaluate(() => history.back());
  const at = async (page: Page, folder: string) => expect(crumbs(page).locator("button").last()).toHaveText(folder);
  const linksScreen = (page: Page) => expect(page.getByRole("heading", { name: "Links" })).toBeVisible();
  async function toGallery(page: Page) {
    await boot(page);
    await addLink(page, EDIT_LINK);
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await at(page, "Alpha");
    await page.getByRole("button", { name: "Gallery", exact: true }).click();
    await at(page, "Gallery");
  }

  test("goes up one folder at a time and never leaves the app", async ({ page }) => {
    await toGallery(page);
    const url = page.url();
    await back(page);
    await at(page, "Alpha");
    await back(page);
    await at(page, "Friend's folder");
    await back(page);
    await linksScreen(page);
    for (let i = 0; i < 3; i++) {
      await back(page);
      await page.waitForTimeout(150);
    }
    await linksScreen(page);
    expect(page.url()).toBe(url);
  });

  test("back closes the viewer and returns to its folder", async ({ page }) => {
    await toGallery(page);
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(viewer(page)).toBeVisible();
    await back(page);
    await expect(viewer(page)).toHaveCount(0);
    await at(page, "Gallery");
  });

  for (const how of ["Close button", "Escape"]) {
    test(`closing the viewer with the ${how} leaves no extra back step`, async ({ page }) => {
      await toGallery(page);
      await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
      await expect(viewer(page)).toBeVisible();
      if (how === "Escape") await page.keyboard.press("Escape");
      else await viewer(page).getByRole("button", { name: "Close" }).click();
      await expect(viewer(page)).toHaveCount(0);
      await at(page, "Gallery");
      await expect.poll(() => page.evaluate(() => !!history.state?.viewer)).toBe(false); // the viewer's own back step finished
      await back(page);
      await at(page, "Alpha");
    });
  }

  test("breadcrumbs go up like back, so back from the root is the Links screen", async ({ page }) => {
    await toGallery(page);
    await crumbs(page).getByRole("button", { name: "Friend's folder" }).click();
    await at(page, "Friend's folder");
    await back(page);
    await linksScreen(page);
  });

  test("Links from the menu, then back, stays in the app", async ({ page }) => {
    await toGallery(page);
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Links" }).click();
    await linksScreen(page);
    await back(page);
    await page.waitForTimeout(150);
    await linksScreen(page);
  });

  test("a reload keeps the folder and its back steps", async ({ page }) => {
    await toGallery(page);
    await page.reload();
    await at(page, "Gallery");
    await back(page);
    await at(page, "Alpha");
  });

  test("back closes an open dialog and goes up", async ({ page }) => {
    await toGallery(page);
    await page.getByRole("button", { name: "Actions for photo1.jpg" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Rename" }).click();
    await expect(page.getByRole("textbox", { name: "Name", exact: true })).toBeVisible();
    await back(page);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await at(page, "Alpha");
  });

  test("starting with a saved link, back goes to the Links screen", async ({ page, context }) => {
    await boot(page);
    await addLink(page, EDIT_LINK);
    await at(page, "Friend's folder");
    const fresh = await context.newPage();
    await fresh.addInitScript(() => (window.__TEST_TOKEN__ = "test-token"));
    await fakeOneDrive(fresh);
    await fresh.goto("./");
    await at(fresh, "Friend's folder");
    await back(fresh);
    await linksScreen(fresh);
  });
});

test.describe("folder cache", () => {
  const at = async (page: Page, folder: string) => expect(crumbs(page).locator("button").last()).toHaveText(folder);
  const back = (page: Page) => page.evaluate(() => history.back());

  test("going back shows the folder at once, then checks for changes once", async ({ page }) => {
    const drive = await boot(page);
    await addLink(page, EDIT_LINK);
    await expect(page.getByRole("button", { name: "readme.txt", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await at(page, "Alpha");
    drive.state.slowFolder = "Friend's folder"; // the background check is slow; the cached list must not wait for it
    const before = drive.state.listCalls["Friend's folder"];
    await crumbs(page).getByRole("button", { name: "Friend's folder" }).click();
    await expect(page.getByRole("button", { name: "readme.txt", exact: true })).toBeVisible({ timeout: 500 });
    await expect(page.getByText("Loading…")).toHaveCount(0);
    await expect.poll(() => drive.state.listCalls["Friend's folder"]).toBe(before + 1);
  });

  test("back keeps the scroll position", async ({ page }) => {
    await boot(page);
    await addLink(page, EDIT_LINK);
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await page.getByRole("button", { name: "Many", exact: true }).click();
    await expect(page.getByRole("button", { name: "img49.jpg", exact: true })).toBeAttached();
    await page.evaluate(() => scrollTo(0, 600));
    await page.getByRole("button", { name: "Deep", exact: true }).evaluate((b: HTMLElement) => b.click()); // click without scrolling
    await at(page, "Deep");
    expect(await page.evaluate(() => scrollY)).toBe(0); // a newly opened folder starts at the top
    await back(page);
    await at(page, "Many");
    await expect.poll(() => page.evaluate(() => Math.round(scrollY))).toBe(600);
  });

  test("changes made in the app are not hidden by the cache", async ({ page }) => {
    await boot(page);
    await addLink(page, EDIT_LINK);
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await page.getByRole("button", { name: "Actions for a.txt" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Rename" }).click();
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("b.txt");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("button", { name: "b.txt", exact: true })).toBeVisible();
    await back(page);
    await at(page, "Friend's folder");
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await expect(page.getByRole("button", { name: "b.txt", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "a.txt", exact: true })).toHaveCount(0);
  });

  test("changes made elsewhere appear after the background check", async ({ page }) => {
    const drive = await boot(page);
    await addLink(page, EDIT_LINK);
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await at(page, "Alpha");
    const root = [...drive.nodes.values()].find((n) => n.name === "Friend's folder")!;
    drive.add("Added elsewhere", root.id, true);
    await back(page);
    await expect(page.getByRole("button", { name: "Added elsewhere", exact: true })).toBeVisible();
  });
});

test.describe("focus mode", () => {
  const ui = (page: Page) => viewer(page).locator(".bar");
  const hidden = (page: Page) => viewer(page).evaluate((d) => d.classList.contains("immersive"));
  async function tap(page: Page, at = 0.5) {
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * at);
  }

  test("a tap hides the buttons and arrows, another tap shows them", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(ui(page)).toBeVisible();
    await tap(page);
    await expect.poll(() => hidden(page)).toBe(true);
    await expect.poll(() => ui(page).evaluate((b) => getComputedStyle(b).opacity)).toBe("0");
    await expect.poll(() => viewer(page).locator(".nav.next").evaluate((b) => getComputedStyle(b).opacity)).toBe("0");
    await tap(page);
    await expect.poll(() => hidden(page)).toBe(false);
    await expect.poll(() => ui(page).evaluate((b) => getComputedStyle(b).opacity)).toBe("1");
  });

  test("swiping does not toggle it, and it stays while swiping", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await tap(page);
    await expect.poll(() => hidden(page)).toBe(true);
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * 0.8, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.2, y, { steps: 6 });
    await page.mouse.up();
    await expect(viewer(page)).toContainText("4 / 5");
    expect(await hidden(page)).toBe(true);
  });

  test("a new viewer starts with the buttons visible", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await tap(page);
    await expect.poll(() => hidden(page)).toBe(true);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "photo2.png", exact: true }).click();
    expect(await hidden(page)).toBe(false);
  });

  test("using the audio controls does not toggle it", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "song.wav", exact: true }).click();
    const box = (await viewer(page).locator(".slide.current audio").boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + box.height * 0.9);
    await page.waitForTimeout(200);
    expect(await hidden(page)).toBe(false);
  });
});

test.describe("navigation review fixes", () => {
  const at = async (page: Page, folder: string) => expect(crumbs(page).locator("button").last()).toHaveText(folder);
  const back = (page: Page) => page.evaluate(() => history.back());
  async function toMany(page: Page) {
    const drive = await boot(page);
    await addLink(page, EDIT_LINK);
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await page.getByRole("button", { name: "Many", exact: true }).click();
    await at(page, "Many");
    return drive;
  }

  test("a photo opens after going back to a cached folder", async ({ page }) => {
    const drive = await toMany(page);
    await page.getByRole("button", { name: "Deep", exact: true }).click();
    await at(page, "Deep");
    const before = drive.state.listCalls["Many"];
    await back(page);
    await at(page, "Many");
    await expect.poll(() => drive.state.listCalls["Many"]).toBe(before + 1); // background check done
    await page.getByRole("button", { name: "img20.jpg", exact: true }).click();
    await expect(viewer(page)).toContainText("11 / 40");
    await expect(original(page)).toHaveAttribute("src", /img20\.jpg/);
  });

  test("a reload with the viewer open leaves no dead back step", async ({ page }) => {
    await toMany(page);
    await page.getByRole("button", { name: "img20.jpg", exact: true }).click();
    await expect(viewer(page)).toBeVisible();
    await page.reload();
    await at(page, "Many");
    await back(page);
    await at(page, "Alpha");
  });

  test("Forward into a closed viewer's step leaves no dead back step", async ({ page }) => {
    await toMany(page);
    await page.getByRole("button", { name: "img20.jpg", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => !!history.state?.viewer)).toBe(false);
    await page.evaluate(() => history.forward());
    await page.waitForTimeout(200);
    await at(page, "Many");
    await back(page);
    await at(page, "Alpha");
  });

  test("a slow background check does not undo a delete", async ({ page }) => {
    const drive = await boot(page);
    await addLink(page, EDIT_LINK);
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await at(page, "Alpha");
    drive.state.slowFolder = "Friend's folder";
    const before = drive.state.listCalls["Friend's folder"];
    await back(page);
    await expect.poll(() => drive.state.listCalls["Friend's folder"]).toBe(before + 1); // slow background check started
    drive.state.slowFolder = ""; // the refresh after the delete is fast and returns first
    await page.getByRole("button", { name: "Actions for readme.txt" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await page.waitForTimeout(3500); // both the slow check and the refresh after the delete are done
    await expect(page.getByRole("button", { name: "readme.txt", exact: true })).toHaveCount(0);
  });

  test("tapping a button inside the viewer does not toggle focus mode", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "clip.mp4", exact: true }).click();
    const button = viewer(page).locator(".slide.current .hint button");
    await expect(button).toBeVisible();
    const box = (await button.boundingBox())!;
    const popup = page.context().waitForEvent("request", (r) => r.url().startsWith("https://onedrive.example/"));
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await popup;
    expect(await viewer(page).evaluate((d) => d.classList.contains("immersive"))).toBe(false);
  });

  test("hidden controls cannot be reached with Tab", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => viewer(page).locator(".bar").evaluate((b) => getComputedStyle(b).visibility)).toBe("hidden");
  });
});

test("touch devices get no zoom buttons", async ({ page }) => {
  await gallery(page);
  await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
  await expect(original(page)).toHaveAttribute("src", /photo1/);
  await expect(viewer(page).getByRole("button", { name: "Zoom in" })).toHaveCount(0);
});

test.describe("pinch-zoomed on a phone", () => {
  // Playwright can't pinch: fake the page zoom the viewer reads
  const fakeScale = () =>
    Object.defineProperty(VisualViewport.prototype, "scale", { get: () => (window as unknown as { __scale?: number }).__scale ?? 1 });
  const setScale = (page: Page, s: number) =>
    page.evaluate((s) => {
      (window as unknown as { __scale: number }).__scale = s;
      window.visualViewport!.dispatchEvent(new Event("resize"));
    }, s);
  const touchAction = (page: Page) => viewer(page).locator(".stage").evaluate((el) => getComputedStyle(el).touchAction);

  test("one finger pans in every direction while zoomed, swipes again at normal size", async ({ page }) => {
    await page.addInitScript(fakeScale);
    await gallery(page);
    await page.getByRole("button", { name: "photo2.png", exact: true }).click();
    await expect(viewer(page)).toContainText("4 / 5");
    expect(await touchAction(page)).toBe("none"); // photos: the app pinches and pans itself
    await setScale(page, 2);
    expect(await touchAction(page)).toBe("auto"); // a page still zoomed by the browser can be pinched back out
    await setScale(page, 1);
    expect(await touchAction(page)).toBe("none");
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + 50, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, y, { steps: 5 });
    await page.mouse.up();
    await expect(viewer(page)).toContainText("3 / 5");
  });

  test("a viewer opened while still zoomed pans right away", async ({ page }) => {
    await page.addInitScript(fakeScale);
    await gallery(page);
    await page.evaluate(() => ((window as unknown as { __scale: number }).__scale = 2));
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(viewer(page)).toContainText("3 / 5");
    expect(await touchAction(page)).toBe("auto");
  });
});

test.describe("pinching a photo on a phone", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "multi-touch needs Chromium's CDP");
  type Pt = { x: number; y: number };
  const sessions = new WeakMap<Page, Awaited<ReturnType<ReturnType<Page["context"]>["newCDPSession"]>>>(); // one per page: touches live in it
  async function touch(page: Page, type: "touchStart" | "touchMove" | "touchEnd", points: Pt[]) {
    if (!sessions.has(page)) sessions.set(page, await page.context().newCDPSession(page));
    await sessions.get(page)!.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((p, id) => ({ ...p, id })) });
  }
  async function pinch(page: Page, from: number, to: number, on = ".stage") {
    const box = (await viewer(page).locator(on).boundingBox())!;
    const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const at = (d: number) => [{ x: c.x - d / 2, y: c.y }, { x: c.x + d / 2, y: c.y }];
    await touch(page, "touchStart", at(from));
    for (let i = 1; i <= 5; i++) await touch(page, "touchMove", at(from + ((to - from) * i) / 5));
    await touch(page, "touchEnd", []);
    return c;
  }
  async function drag(page: Page, from: Pt, dx: number, dy: number) {
    await touch(page, "touchStart", [from]);
    for (let i = 1; i <= 5; i++) await touch(page, "touchMove", [{ x: from.x + (dx * i) / 5, y: from.y + (dy * i) / 5 }]);
    await touch(page, "touchEnd", []);
  }
  const zoomOf = async (page: Page) => {
    const t = await original(page).evaluate((el) => (el as HTMLElement).style.transform);
    const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(t);
    return m ? { x: Number(m[1]), y: Number(m[2]), s: Number(m[3]) } : null;
  };
  const stageTouchAction = (page: Page) => viewer(page).locator(".stage").evaluate((el) => getComputedStyle(el).touchAction);

  async function portrait(page: Page) {
    await gallery(page);
    await page.getByRole("button", { name: "photo2.png", exact: true }).click();
    await expect(original(page)).not.toHaveClass(/loading/);
  }

  test("photos take every touch themselves, text keeps scrolling", async ({ page }) => {
    await portrait(page);
    expect(await stageTouchAction(page)).toBe("none");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(viewer(page)).toContainText("2 / 5");
    expect(await stageTouchAction(page)).toBe("pan-y pinch-zoom");
  });

  test("two fingers zoom, one finger then moves freely in both directions", async ({ page }) => {
    await portrait(page);
    const c = await pinch(page, 100, 200);
    const z = (await zoomOf(page))!;
    expect(z.s).toBeCloseTo(2, 1);
    await expect(viewer(page)).toContainText("4 / 5");
    await expect(viewer(page)).not.toHaveClass(/immersive/);
    await drag(page, c, -80, -60);
    const moved = (await zoomOf(page))!;
    expect(moved.x - z.x).toBeCloseTo(-80, -1);
    expect(moved.y - z.y).toBeCloseTo(-60, -1);
    await drag(page, c, -150, 0);
    await expect(viewer(page)).toContainText("4 / 5"); // zoomed: no swipe to the next file
  });

  /** How far the zoomed photo can still pan left before its right edge reaches the stage's. */
  const roomLeft = (page: Page) =>
    original(page).evaluate((img: HTMLImageElement) => {
      const track = img.closest(".track")!;
      const m = /translate\((-?[\d.]+)px, -?[\d.]+px\) scale\(([\d.]+)\)/.exec(img.style.transform)!;
      const fit = Math.min(track.clientWidth / img.naturalWidth, track.clientHeight / img.naturalHeight);
      return { room: (Number(m[2]) * img.naturalWidth * fit - track.clientWidth) / 2 + Number(m[1]), width: track.clientWidth };
    });
  const trackX = (page: Page) => viewer(page).locator(".track").evaluate((el) => (el as HTMLElement).style.transform);

  test("a zoomed photo dragged past its edge goes to the next one at fit", async ({ page }) => {
    await portrait(page);
    const c = await pinch(page, 100, 200);
    const { room, width } = await roomLeft(page);
    await drag(page, { x: c.x + 100, y: c.y }, -room, 0); // to the edge, then past it (not from the › button)
    await drag(page, { x: c.x + 100, y: c.y }, -width * 0.4, 0);
    await expect(viewer(page)).toContainText("5 / 5");
    await page.keyboard.press("ArrowLeft"); // 5 is audio: back on the photo, it is at fit
    await expect(viewer(page)).toContainText("4 / 5");
    expect(await zoomOf(page)).toBeNull();
  });

  test("a short drag past the edge springs back and stays zoomed", async ({ page }) => {
    await portrait(page);
    const c = await pinch(page, 100, 200);
    const { room, width } = await roomLeft(page);
    await drag(page, { x: c.x + 100, y: c.y }, -room, 0);
    await drag(page, { x: c.x + 100, y: c.y }, -width * 0.1, 0);
    await page.waitForTimeout(300);
    await expect(viewer(page)).toContainText("4 / 5");
    expect((await zoomOf(page))!.s).toBeCloseTo(2, 1);
    expect(await trackX(page)).toMatch(/^(translateX\(0px\))?$/);
  });

  test("a zoomed photo dragged past its left edge goes back to the previous file", async ({ page }) => {
    await portrait(page);
    const c = await pinch(page, 100, 200);
    const { room, width } = await roomLeft(page);
    await drag(page, { x: c.x - 100, y: c.y }, room, 0); // centred: as much room to the right
    await drag(page, { x: c.x - 100, y: c.y }, width * 0.4, 0);
    await expect(viewer(page)).toContainText("3 / 5");
  });

  test("a release the stage never saw doesn't turn the next touch into a pinch", async ({ page }) => {
    await portrait(page);
    await viewer(page).locator(".stage").evaluate((el) =>
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 99, pointerType: "touch", isPrimary: true, clientX: 10, clientY: 10 })),
    );
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await touch(page, "touchStart", [c]);
    await touch(page, "touchEnd", []);
    await expect(viewer(page)).toHaveClass(/immersive/); // a plain tap, not half a pinch
  });

  test("the pinch centre is the photo's centre, not the stage's, above the iPhone's home bar", async ({ page }) => {
    await portrait(page);
    await page.addStyleTag({ content: ".viewer .stage { padding-bottom: 100px !important } .viewer .track { bottom: 100px !important }" });
    await pinch(page, 100, 200, ".track");
    const z = (await zoomOf(page))!;
    expect(z.s).toBeCloseTo(2, 1);
    expect(Math.abs(z.y)).toBeLessThan(3); // fingers around the photo's centre: it zooms in place
  });

  test("while the browser still zooms the page, two fingers are the browser's", async ({ page }) => {
    await portrait(page);
    await viewer(page).evaluate((d) => d.classList.add("zoomed"));
    await pinch(page, 100, 200);
    expect(await zoomOf(page)).toBeNull();
  });

  test("pinching back below fit snaps to fit and swiping works again", async ({ page }) => {
    await portrait(page);
    const c = await pinch(page, 100, 200);
    await pinch(page, 200, 50);
    expect(await zoomOf(page)).toBeNull();
    await drag(page, { x: c.x - 120, y: c.y }, 200, 0);
    await expect(viewer(page)).toContainText("3 / 5");
  });
});

test.describe("desktop zoom", () => {
  const { defaultBrowserType: _, ...desktop } = devices["Desktop Chrome"];
  test.use(desktop);
  const zoomIn = (page: Page) => viewer(page).getByRole("button", { name: "Zoom in" });
  const zoomOut = (page: Page) => viewer(page).getByRole("button", { name: "Zoom out" });
  const fit = (page: Page) => viewer(page).getByRole("button", { name: "Fit" });
  const transform = (page: Page, sel = "img.original") => viewer(page).locator(`.slide.current ${sel}`).evaluate((el) => (el as HTMLElement).style.transform);
  async function photo(page: Page) {
    await gallery(page);
    await page.getByRole("button", { name: "photo1.jpg", exact: true }).click();
    await expect(original(page)).toHaveAttribute("src", /photo1/);
  }

  test("buttons zoom in, out and back to fit, within 1× to 8×", async ({ page }) => {
    await photo(page);
    await expect(zoomOut(page)).toBeDisabled();
    await expect(fit(page)).toBeDisabled();
    await zoomIn(page).click();
    await zoomIn(page).click();
    expect(await transform(page)).toContain("scale(1.5625)");
    await zoomOut(page).click();
    expect(await transform(page)).toContain("scale(1.25)");
    await fit(page).click();
    expect(await transform(page)).toBe("");
    for (let i = 0; i < 12; i++) await page.keyboard.press("+");
    await expect(zoomIn(page)).toBeDisabled();
    expect(await transform(page)).toContain("scale(8)");
    await page.keyboard.press("-");
    expect(await transform(page)).toContain("scale(6.4)");
    await page.keyboard.press("0");
    expect(await transform(page)).toBe("");
  });

  test("the mouse wheel zooms, Ctrl+wheel is left to the browser", async ({ page }) => {
    await photo(page);
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -100);
    await expect.poll(() => transform(page)).toContain("scale(1.25)");
    await page.mouse.wheel(0, 100);
    await expect.poll(() => transform(page)).toBe("");
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
    await page.waitForTimeout(100);
    expect(await transform(page)).toBe("");
  });

  test("dragging a zoomed photo pans it; arrows go on and start at fit", async ({ page }) => {
    await photo(page);
    for (let i = 0; i < 4; i++) await zoomIn(page).click(); // 2.44×: wider than the stage, so there is room to pan
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 300, y, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    await expect(viewer(page)).toContainText("3 / 5");
    expect(await transform(page)).toMatch(/translate\(-\d/);
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("4 / 5");
    await expect(original(page)).toHaveAttribute("src", /photo2/);
    expect(await transform(page)).toBe("");
    await expect(fit(page)).toBeDisabled();
  });

  test("a zoomed portrait photo can't be dragged off the screen", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "photo2.png", exact: true }).click();
    await expect(original(page)).not.toHaveClass(/loading/);
    for (let i = 0; i < 10; i++) await page.keyboard.press("+");
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    const y = box.y + box.height / 2;
    for (let i = 0; i < 2; i++) {
      // the browser only reports moves inside the window: drag across it twice, past the edge by less than a swipe
      await page.mouse.move(box.x + box.width * 0.8, y); // not on the › button over the edge
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.2, y, { steps: 5 });
      await page.mouse.up();
    }
    const { x, bound } = await original(page).evaluate((img: HTMLImageElement) => {
      const stage = img.closest(".stage")!;
      const fit = Math.min(stage.clientWidth / img.naturalWidth, stage.clientHeight / img.naturalHeight);
      return { x: Number(/translate\((-?[\d.]+)px/.exec(img.style.transform)![1]), bound: (8 * img.naturalWidth * fit - stage.clientWidth) / 2 };
    });
    expect(x).toBeLessThan(0);
    expect(-x).toBeLessThanOrEqual(bound + 1); // the picture's right edge stays at the stage's right edge
  });

  test("only a pressed left button pans", async ({ page }) => {
    await photo(page);
    await zoomIn(page).click();
    await zoomIn(page).click();
    const before = await transform(page);
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(box.x + box.width / 2 - 200, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up({ button: "right" });
    expect(await transform(page)).toBe(before);
    // a pointerup that never reached the stage (context menu, release over the bar): hovering must not pan
    await viewer(page).locator(".stage").evaluate((stage) => {
      const at = (type: string, x: number, buttons: number) =>
        stage.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerType: "mouse", button: 0, buttons, clientX: x, clientY: 300 }));
      at("pointerdown", 600, 1);
      at("pointermove", 400, 0);
    });
    expect(await transform(page)).toBe(before);
  });

  test("a trackpad's many small wheel events zoom gently", async ({ page }) => {
    await photo(page);
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -10);
    await expect.poll(async () => Number(/scale\(([\d.]+)\)/.exec(await transform(page))?.[1] ?? 1)).toBeCloseTo(1.25, 2);
  });

  test("text and audio can't be zoomed", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "notes.txt", exact: true }).click();
    await expect(viewer(page)).toContainText("2 / 5");
    await expect(zoomIn(page)).toBeDisabled();
    await page.keyboard.press("+");
    await expect(zoomOut(page)).toBeDisabled();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "song.wav", exact: true }).click();
    await expect(viewer(page)).toContainText("5 / 5");
    await expect(zoomIn(page)).toBeDisabled();
  });

  test("a zoomed video dragged past its edge stays: only photos swipe while zoomed", async ({ page }) => {
    await gallery(page);
    await page.route(/clip\.mp4/, () => {}); // never answers: the fake bytes would turn the player into an error
    await page.getByRole("button", { name: "clip.mp4", exact: true }).click();
    await expect(viewer(page)).toContainText("1 / 5");
    for (let i = 0; i < 4; i++) await zoomIn(page).click();
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    const y = box.y + box.height / 3;
    await page.mouse.move(box.x + box.width * 0.8, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.05, y, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    await expect(viewer(page)).toContainText("1 / 5");
  });

  test("Space plays a zoomed video", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("video", '{"autoplay":false}'); // only Space may start it here
      const w = window as unknown as { plays: number };
      w.plays = 0;
      HTMLMediaElement.prototype.play = function () {
        w.plays++;
        return Promise.resolve();
      };
    });
    await gallery(page);
    await page.route(/clip\.mp4/, () => {}); // never answers: the fake bytes would turn the player into an error
    await page.getByRole("button", { name: "clip.mp4", exact: true }).click();
    await expect(viewer(page)).toContainText("1 / 5");
    await page.keyboard.press("+");
    expect(await transform(page, "video")).toContain("scale(1.25)");
    await page.keyboard.press(" ");
    expect(await page.evaluate(() => (window as unknown as { plays: number }).plays)).toBe(1);
    await fit(page).click();
    expect(await transform(page, "video")).toBe("");
  });
});

test.describe("grid view", () => {
  const list = (page: Page) => page.getByRole("list", { name: "Items" });
  const row = (page: Page, name: string) => list(page).getByRole("listitem").filter({ has: page.getByRole("button", { name, exact: true }) });

  test("switches to a grid of large tiles and remembers it", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "Show as grid" }).click();
    await expect(list(page)).toHaveClass(/\bgrid\b/);
    await expect(page.getByRole("button", { name: "photo1.jpg", exact: true })).toBeVisible();
    await expect(row(page, "photo1.jpg").locator(".name")).toBeHidden();
    await expect(row(page, "photo1.jpg").locator("img")).toHaveAttribute("src", /\?s=large$/);
    await expect(row(page, "doc.pdf")).toContainText("doc.pdf");
    await expect(row(page, "doc.pdf").locator(".name")).toBeVisible();
    await expect(row(page, "clip.mp4")).toHaveClass(/\bvideo\b/);
    await page.reload();
    await expect(list(page)).toHaveClass(/\bgrid\b/);
    await page.getByRole("button", { name: "Show as list" }).click();
    await expect(list(page)).not.toHaveClass(/\bgrid\b/);
    await expect(row(page, "photo1.jpg").locator("img")).not.toHaveAttribute("src", /\?s=/);
    await expect(row(page, "photo1.jpg").locator(".name")).toBeVisible();
  });

  test("the path shows the folder you are in on a phone", async ({ page }) => {
    await gallery(page);
    await expect(crumbs(page).getByRole("button", { name: "Gallery" })).toBeInViewport({ ratio: 0.9 }); // the scroll container may clip a sub-pixel
  });

  test("a stored unknown view falls back to the list", async ({ page }) => {
    await boot(page, () => localStorage.setItem("view", "bogus"));
    await addLink(page, EDIT_LINK);
    await expect(page.getByRole("button", { name: "Show as grid" })).toBeVisible();
    await expect(list(page)).not.toHaveClass(/\bgrid\b/);
  });

  test("select mode works on tiles", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "Show as grid" }).click();
    await page.getByRole("button", { name: "Select" }).click();
    await page.getByRole("checkbox", { name: "photo1.jpg" }).check();
    await expect(page.getByRole("button", { name: "Delete (1)" })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

test.describe("folder previews", () => {
  const row = (page: Page, name: string) => page.getByRole("list", { name: "Items" }).getByRole("listitem").filter({ has: page.getByRole("button", { name, exact: true }) });

  test("a folder shows its newest photo or video", async ({ page }) => {
    const drive = await boot(page);
    const photo2 = [...drive.nodes.values()].find((n) => n.name === "photo2.png")!;
    photo2.modified = "2026-12-01T10:00:00Z";
    await addLink(page, EDIT_LINK);
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await expect(row(page, "Gallery").locator("img")).toHaveAttribute("src", `https://thumb.example/${photo2.id}`);
    await page.getByRole("button", { name: "Show as grid" }).click();
    await expect(row(page, "Gallery").locator("img")).toHaveAttribute("src", `https://thumb.example/${photo2.id}?s=large`);
    await expect(row(page, "Gallery")).toContainText("Gallery"); // folders keep their name in the grid
  });

  test("a folder without photos keeps the folder icon and an empty folder asks nothing", async ({ page }) => {
    const drive = await boot(page);
    const root = [...drive.nodes.values()].find((n) => !n.parent)!;
    drive.add("Empty", root.id, true);
    await addLink(page, EDIT_LINK);
    await expect(row(page, "Empty")).toBeVisible();
    await expect.poll(() => drive.state.previewCalls["Alpha"]).toBe(1);
    await expect(row(page, "Alpha").locator("img")).toHaveCount(0);
    await expect(row(page, "Alpha").locator(".icon")).toHaveText("📁");
    expect(drive.state.previewCalls["Empty"]).toBeUndefined();
  });

  test("a refused preview request keeps the folder icon quietly", async ({ page }) => {
    const drive = await boot(page);
    drive.state.failPreview = true;
    await addLink(page, EDIT_LINK);
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await expect.poll(() => drive.state.previewCalls["Gallery"]).toBe(1);
    await expect(row(page, "Gallery").locator(".icon")).toHaveText("📁");
    await expect(page.locator("#toast")).toBeHidden();
  });
});

test.describe("folder search", () => {
  const search = (page: Page) => page.getByRole("searchbox", { name: "Search folders" });
  const results = (page: Page) => page.getByRole("list", { name: "Items" }).getByRole("listitem");
  const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
  const node = (drive: Drive, name: string) => [...drive.nodes.values()].find((n) => n.name === name)!;
  const walked = (drive: Drive) => Object.values(drive.state.walkCalls).reduce((a, b) => a + b, 0);

  test("filters folders across the whole tree while typing", async ({ page }) => {
    await boot(page);
    await addLink(page, EDIT_LINK);
    await search(page).fill("inn");
    await expect(results(page)).toHaveCount(1);
    await expect(results(page).first()).toContainText("Inner");
    await expect(results(page).first()).toContainText("Alpha › Inner");
    await expect(button(page, "readme.txt")).toHaveCount(0);
    await expect(button(page, "Beta")).toHaveCount(0);
    await search(page).fill("DEEP");
    await expect(button(page, "Deep")).toBeVisible();
    await search(page).fill("");
    await expect(button(page, "readme.txt")).toBeVisible();
    await button(page, "Alpha").click();
    await expect(button(page, "Gallery")).toBeVisible();
    await expect(search(page)).toHaveCount(0);
  });

  test("matches without accents and in any word order", async ({ page }) => {
    const drive = await boot(page);
    drive.add("Über", node(drive, "Beta").id, true);
    drive.add("Trip 2024", node(drive, "Beta").id, true);
    await addLink(page, EDIT_LINK);
    await search(page).fill("uber");
    await expect(button(page, "Über")).toBeVisible();
    await search(page).fill("2024 trip");
    await expect(button(page, "Trip 2024")).toBeVisible();
    await search(page).fill("zzz");
    await expect(page.getByText("No folders match")).toBeVisible();
  });

  test("a result opens with its path and Back walks up to the kept results", async ({ page }) => {
    await boot(page);
    await addLink(page, EDIT_LINK);
    await search(page).fill("deep");
    await button(page, "Deep").click();
    await expect(crumbs(page).getByRole("button")).toHaveText(["Friend's folder", "Alpha", "Many", "Deep"]);
    await expect(button(page, "deep.txt")).toBeVisible();
    await page.goBack();
    await expect(crumbs(page).getByRole("button")).toHaveText(["Friend's folder", "Alpha", "Many"]);
    await page.goBack();
    await expect(crumbs(page).getByRole("button")).toHaveText(["Friend's folder", "Alpha"]);
    await page.goBack();
    await expect(search(page)).toHaveValue("deep");
    await expect(button(page, "Deep")).toBeVisible();
  });

  test("loads the tree once and hides actions while searching", async ({ page }) => {
    const drive = await boot(page);
    await addLink(page, EDIT_LINK);
    await search(page).fill("a");
    await expect(button(page, "Alpha")).toBeVisible();
    await expect(page.getByText("Loading folders")).toHaveCount(0);
    await expect(button(page, "Select")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Actions for/ })).toHaveCount(0);
    const before = walked(drive);
    expect(before).toBeGreaterThan(0);
    await search(page).fill("");
    await expect(button(page, "Select")).toBeVisible();
    await search(page).fill("a");
    await expect(button(page, "Alpha")).toBeVisible();
    expect(walked(drive)).toBe(before);
  });

  test("loading the folders leaves the list alone while nothing is typed", async ({ page }) => {
    const drive = await boot(page);
    await addLink(page, EDIT_LINK);
    await expect(button(page, "Alpha")).toBeVisible();
    await page.evaluate(() => ((document.querySelector('[aria-label="Alpha"]') as HTMLElement).dataset.mark = "1"));
    await search(page).click();
    await expect.poll(() => drive.state.walkCalls["Deep"]).toBe(1); // the last folder of the tree was read
    await page.waitForTimeout(200);
    await expect(page.locator('[aria-label="Alpha"][data-mark="1"]')).toHaveCount(1);
  });

  test("a new folder made during a search shows up in the results", async ({ page }) => {
    await boot(page);
    await addLink(page, EDIT_LINK);
    await search(page).fill("zz");
    await expect(page.getByText("No folders match")).toBeVisible();
    await page.getByRole("button", { name: "New folder" }).click();
    await page.getByRole("textbox", { name: "Name" }).fill("zzNew");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(button(page, "zzNew")).toBeVisible();
    await expect(page.getByText("Loading folders")).toHaveCount(0);
  });

  test("a search field tapped while the folder loads keeps the focus", async ({ page }) => {
    const drive = await boot(page);
    drive.state.slowFolder = "Friend's folder";
    await addLink(page, EDIT_LINK);
    await search(page).click();
    await expect(page.getByText("readme.txt")).toHaveCount(0); // still loading
    await expect(button(page, "Alpha")).toBeVisible();
    await page.keyboard.type("inn");
    await expect(search(page)).toHaveValue("inn");
    await expect(results(page).first()).toContainText("Alpha › Inner");
  });

  test("grid results show their path too", async ({ page }) => {
    await boot(page);
    await addLink(page, EDIT_LINK);
    await page.getByRole("button", { name: "Show as grid" }).click();
    await search(page).fill("inner");
    await expect(results(page).first()).toContainText("Alpha › Inner");
  });

  test("a result stays put while more folders load", async ({ page }) => {
    const drive = await boot(page);
    await addLink(page, EDIT_LINK);
    drive.state.slowFolder = "Many"; // answers after Inner is listed, so the walk goes on
    await search(page).fill("inner");
    await expect(button(page, "Inner")).toBeVisible();
    await page.evaluate(() => ((document.querySelector('[aria-label="Inner"]') as HTMLElement).dataset.mark = "1"));
    expect(drive.state.walkCalls["Deep"]).toBeUndefined();
    await expect(page.getByText("Loading folders")).toHaveCount(0);
    await expect(page.locator('[aria-label="Inner"][data-mark="1"]')).toHaveCount(1);
  });

  test("shows progress while loading the folders", async ({ page }) => {
    const drive = await boot(page);
    await addLink(page, EDIT_LINK);
    drive.state.delayMs = 300;
    await search(page).fill("deep");
    await expect(page.getByText(/Loading folders… \(\d+ so far\)/)).toBeVisible();
    await expect(button(page, "Deep")).toBeVisible();
    await expect(page.getByText("Loading folders")).toHaveCount(0);
  });

  test("keeps what it found when a folder fails, and Retry loads the rest", async ({ page }) => {
    const drive = await boot(page);
    drive.state.failWalk = "Many";
    await addLink(page, EDIT_LINK);
    await search(page).fill("e");
    await expect(page.getByText("Couldn't load all folders: Walk exploded")).toBeVisible();
    await expect(button(page, "Inner")).toBeVisible();
    await expect(button(page, "Deep")).toHaveCount(0);
    drive.state.failWalk = "";
    await button(page, "Retry").click();
    await expect(button(page, "Deep")).toBeVisible();
    await expect(page.getByText("Couldn't load all folders")).toHaveCount(0);
  });

  test("shows at most 200 results", async ({ page }) => {
    const drive = await boot(page);
    for (let i = 0; i < 205; i++) drive.add(`x${String(i).padStart(3, "0")}`, node(drive, "Beta").id, true);
    await addLink(page, EDIT_LINK);
    await search(page).fill("x");
    await expect(page.getByText("Showing 200 of 205 — type more to narrow")).toBeVisible();
    await expect(results(page)).toHaveCount(200);
  });

  test("a rename in the app reloads the tree", async ({ page }) => {
    await boot(page);
    await addLink(page, EDIT_LINK);
    await search(page).fill("inner");
    await button(page, "Inner").click();
    await page.goBack();
    await expect(crumbs(page).getByRole("button")).toHaveText(["Friend's folder", "Alpha"]);
    await page.getByRole("button", { name: "Actions for Inner" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Rename" }).click();
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("Innen");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(button(page, "Innen")).toBeVisible();
    await page.goBack();
    await expect(search(page)).toHaveValue("inner");
    await expect(page.getByText("No folders match")).toBeVisible();
    await search(page).fill("innen");
    await expect(button(page, "Innen")).toBeVisible();
  });

  test("typing is not interrupted by the background check", async ({ page }) => {
    const drive = await boot(page);
    await addLink(page, EDIT_LINK);
    await button(page, "Alpha").click();
    await expect(button(page, "Gallery")).toBeVisible();
    node(drive, "readme.txt").name = "readme2.txt"; // the background check's answer differs
    drive.state.delayMs = 500;
    const before = drive.state.listCalls["Friend's folder"];
    await page.goBack();
    await search(page).click();
    await page.keyboard.type("inn");
    await expect.poll(() => drive.state.listCalls["Friend's folder"]).toBe(before + 1);
    await page.waitForTimeout(300); // the answer has been handled
    await expect(search(page)).toBeFocused();
    await expect(search(page)).toHaveValue("inn");
  });

  test("results from another link never show up", async ({ page }) => {
    const drive = await boot(page);
    drive.state.slowFolder = "Alpha";
    await addLink(page, EDIT_LINK);
    await search(page).click(); // starts loading; Alpha answers late
    await openLinks(page);
    await addLink(page, OTHER_LINK);
    await expect(crumbs(page)).toContainText("Beta");
    await search(page).fill("inner");
    await page.waitForTimeout(1700); // the first link's slow answer has arrived
    await expect(page.getByText("No folders match")).toBeVisible();
    await expect(button(page, "Inner")).toHaveCount(0);
  });
});

test.describe("video settings", () => {
  test("Videos settings start with play and repeat on, full screen off, and are remembered", async ({ page }) => {
    await boot(page);
    await addLink(page, EDIT_LINK);
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Videos" }).click();
    const box = (name: string) => page.getByRole("dialog").getByRole("checkbox", { name });
    await expect(box("Play automatically")).toBeChecked();
    await expect(box("Repeat")).toBeChecked();
    await expect(box("Full screen")).not.toBeChecked();
    await box("Repeat").uncheck();
    await box("Full screen").check();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.reload();
    await openLinks(page);
    await page.getByRole("button", { name: "Videos" }).click();
    await expect(box("Play automatically")).toBeChecked();
    await expect(box("Repeat")).not.toBeChecked();
    await expect(box("Full screen")).toBeChecked();
  });
});

test.describe("video playback", () => {
  // The test clip can't really play in Chromium: record what play() was asked to do, at the time it was asked.
  async function stubPlay(page: Page, refusals = 0, prefs?: object) {
    await page.addInitScript(
      ([n, p]) => {
        let left = n as number;
        if (p) localStorage.setItem("video", JSON.stringify(p));
        const w = window as unknown as { __plays: { muted: boolean; loop: boolean }[] };
        w.__plays = [];
        HTMLMediaElement.prototype.play = function () {
          w.__plays.push({ muted: this.muted, loop: this.loop });
          return left-- > 0 ? Promise.reject(new DOMException("no", "NotAllowedError")) : Promise.resolve();
        };
      },
      [refusals, prefs ?? null] as const,
    );
  }
  const plays = (page: Page) => page.evaluate(() => (window as unknown as { __plays: unknown[] }).__plays);
  const full = (page: Page) => viewer(page).evaluate((d) => d.classList.contains("immersive"));
  const open = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

  test("an opened video plays by itself and repeats", async ({ page }) => {
    await stubPlay(page);
    await gallery(page);
    await open(page, "clip.mp4");
    await expect.poll(() => plays(page)).toEqual([{ muted: false, loop: true }]);
  });

  test("with play off it waits", async ({ page }) => {
    await stubPlay(page, 0, { autoplay: false });
    await gallery(page);
    await open(page, "clip.mp4");
    await page.waitForTimeout(300);
    expect(await plays(page)).toEqual([]);
  });

  test("with repeat off it plays once", async ({ page }) => {
    await stubPlay(page, 0, { loop: false });
    await gallery(page);
    await open(page, "clip.mp4");
    await expect.poll(() => plays(page)).toEqual([{ muted: false, loop: false }]);
  });

  test("refused with sound, it plays muted", async ({ page }) => {
    await stubPlay(page, 1);
    await gallery(page);
    await open(page, "clip.mp4");
    await expect.poll(() => plays(page)).toEqual([{ muted: false, loop: true }, { muted: true, loop: true }]);
  });

  test("refused muted too, it stops trying", async ({ page }) => {
    await stubPlay(page, 5);
    await gallery(page);
    await open(page, "clip.mp4");
    await expect.poll(async () => ((await plays(page)) as unknown[]).length).toBe(2);
    await page.waitForTimeout(300);
    expect(((await plays(page)) as unknown[]).length).toBe(2);
  });

  test("a video swiped to plays", async ({ page }) => {
    await stubPlay(page);
    await gallery(page);
    await open(page, "notes.txt");
    await expect(viewer(page)).toContainText("2 / 5");
    await page.waitForTimeout(300);
    expect(await plays(page)).toEqual([]);
    await page.keyboard.press("ArrowLeft");
    await expect(viewer(page)).toContainText("1 / 5");
    await expect.poll(() => plays(page)).toEqual([{ muted: false, loop: true }]);
  });

  test("audio does not play by itself", async ({ page }) => {
    await stubPlay(page);
    await gallery(page);
    await open(page, "song.wav");
    await page.waitForTimeout(300);
    expect(await plays(page)).toEqual([]);
  });

  test("full screen by default hides the bar for videos only", async ({ page }) => {
    await stubPlay(page, 0, { fullscreen: true });
    await gallery(page, (s) => (s.playable = true));
    await open(page, "notes.txt");
    expect(await full(page)).toBe(false);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => full(page)).toBe(true);
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => full(page)).toBe(false);
  });

  test("leaving the videos gives back hidden buttons", async ({ page }) => {
    await stubPlay(page);
    await gallery(page);
    await open(page, "photo1.jpg");
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => full(page)).toBe(true);
    await page.keyboard.press("ArrowLeft");
    await expect(viewer(page)).toContainText("2 / 5");
    expect(await full(page)).toBe(true);
    await page.keyboard.press("ArrowLeft");
    await expect(viewer(page)).toContainText("1 / 5");
    await expect.poll(() => full(page)).toBe(false);
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("2 / 5");
    await expect.poll(() => full(page)).toBe(true);
  });

  test("Tab brings the buttons back after Full screen", async ({ page }) => {
    await stubPlay(page);
    await gallery(page, (s) => (s.playable = true));
    await open(page, "clip.mp4");
    await viewer(page).getByRole("button", { name: "Full screen" }).click();
    await expect.poll(() => full(page)).toBe(true);
    await page.keyboard.press("Tab");
    await expect.poll(() => full(page)).toBe(false);
  });

  test("the Full screen button works for this video only", async ({ page }) => {
    await stubPlay(page);
    await gallery(page, (s) => (s.playable = true));
    await open(page, "clip.mp4");
    const button = viewer(page).getByRole("button", { name: "Full screen" });
    expect(await full(page)).toBe(false);
    await button.click();
    await expect.poll(() => full(page)).toBe(true);
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("2 / 5");
    await expect.poll(() => full(page)).toBe(false);
    await expect(button).toBeHidden();
    await page.keyboard.press("ArrowLeft");
    await expect(viewer(page)).toContainText("1 / 5");
    expect(await full(page)).toBe(false);
    await expect(button).toBeVisible();
  });
});

const clip = (page: Page) => viewer(page).locator(".slide.current video");
const controls = (page: Page) => viewer(page).getByRole("group", { name: "Video controls" });
const control = (page: Page, name: string) => controls(page).getByRole("button", { name, exact: true });
const seek = (page: Page) => controls(page).getByRole("slider", { name: "Seek" });
const media = <K extends "paused" | "muted" | "currentTime">(page: Page, key: K) =>
  clip(page).evaluate((v, k) => (v as HTMLVideoElement)[k as "paused"], key as "paused") as Promise<HTMLVideoElement[K]>;
const buttonsHidden = (page: Page) => viewer(page).evaluate((d) => d.classList.contains("immersive"));
/** Opens a file of the gallery, whose video really plays; `extra` files are added to the folder first. */
async function play(page: Page, name = "clip.mp4", ...extra: string[]) {
  const drive = await gallery(page, (s) => (s.playable = true));
  if (extra.length) {
    const folder = [...drive.nodes.values()].find((n) => n.name === "Gallery")!;
    for (const e of extra) drive.add(e, folder.id, false);
    await page.reload();
  }
  await page.getByRole("button", { name, exact: true }).click();
  if (name.endsWith(".mp4")) await expect.poll(() => media(page, "paused")).toBe(false);
  return drive;
}

test.describe("viewer buttons on a phone", () => {
  /** One row, and every button inside the screen. */
  async function expectOneRow(page: Page) {
    const bar = viewer(page).locator(".bar");
    const box = (await bar.boundingBox())!;
    expect(box.height).toBeLessThan(70);
    for (const b of await bar.getByRole("button").all()) {
      const r = (await b.boundingBox())!;
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(box.width);
      expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(44);
    }
  }

  test("sit in one row, also with a long file name and a long Save text", async ({ page }) => {
    await stubShare(page);
    const long = `${"Summer holiday ".repeat(8)}.jpg`;
    await play(page, long, long);
    await expectOneRow(page);
    await viewer(page).getByRole("button", { name: "Save" }).click();
    await expect(viewer(page).getByRole("button", { name: "Save to Photos" })).toBeVisible();
    await expectOneRow(page);
  });

  test("sit in one row on videos too", async ({ page }) => {
    await play(page);
    await expectOneRow(page);
  });

  test("the arrows don't cover the picture, but stay there for screen readers", async ({ page }) => {
    await play(page, "photo1.jpg");
    const next = viewer(page).getByRole("button", { name: "Next" });
    await expect(next).toBeEnabled();
    expect(await next.evaluate((b) => getComputedStyle(b).opacity)).toBe("0");
    expect(await next.evaluate((b) => getComputedStyle(b).pointerEvents)).toBe("none"); // a tap there reaches the photo
    await next.focus();
    await page.keyboard.press("Enter");
    await expect(viewer(page)).toContainText("4 / 5");
  });
});

test.describe("video controls", () => {
  test("replace the browser's own and pause and play", async ({ page }) => {
    await play(page);
    await expect(clip(page)).not.toHaveAttribute("controls");
    await control(page, "Pause").click();
    expect(await media(page, "paused")).toBe(true);
    await control(page, "Play").click();
    await expect.poll(() => media(page, "paused")).toBe(false);
    await expect(control(page, "Pause")).toBeVisible();
  });

  test("seek and show the time", async ({ page }) => {
    await play(page);
    await control(page, "Pause").click();
    await seek(page).fill("6");
    await expect.poll(() => media(page, "currentTime")).toBeCloseTo(6, 0);
    await expect(controls(page)).toContainText(/0:0[56] \/ 0:0\d/);
    expect(await seek(page).evaluate((el) => parseFloat(el.style.getPropertyValue("--played")))).toBeCloseTo(60, -1); // percent, drawn by the style sheet
  });

  test("the seek bar is big enough for a thumb", async ({ page }) => {
    await play(page);
    expect((await seek(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });

  test("a held seek bar stays where it is, also at the end, and the video goes on after", async ({ page }) => {
    await play(page);
    await expect(seek(page)).toBeEnabled(); // the length is known
    const box = (await seek(page).boundingBox())!;
    const y = box.y + box.height / 2;
    const value = () => seek(page).evaluate((el) => Number((el as HTMLInputElement).value));
    await page.mouse.move(box.x + box.width * 0.3, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, y, { steps: 3 });
    const held = await value();
    await page.waitForTimeout(1000);
    expect(await value()).toBeCloseTo(held, 1);
    await page.mouse.move(box.x + box.width + 5, y, { steps: 3 });
    await page.waitForTimeout(500);
    expect(await media(page, "currentTime")).toBeGreaterThan(9); // Repeat must not start it over yet
    await page.mouse.move(box.x + box.width * 0.2, y, { steps: 3 });
    await page.mouse.up();
    await expect.poll(() => media(page, "paused")).toBe(false);
    expect(await media(page, "currentTime")).toBeLessThan(5);
  });

  test("a paused video stays paused after seeking", async ({ page }) => {
    await play(page);
    await control(page, "Pause").click();
    await expect(seek(page)).toBeEnabled(); // the length is known
    const box = (await seek(page).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => media(page, "currentTime")).toBeGreaterThan(3);
    expect(await media(page, "paused")).toBe(true);
  });

  test("mute stays for the next video", async ({ page }) => {
    await play(page, "clip.mp4", "clip2.mp4");
    expect(await media(page, "muted")).toBe(false);
    await control(page, "Mute").click();
    expect(await media(page, "muted")).toBe(true);
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("2 / 6");
    expect(await media(page, "muted")).toBe(true);
    await control(page, "Unmute").click();
    expect(await media(page, "muted")).toBe(false);
  });

  test("mute also counts for a video further on", async ({ page }) => {
    await play(page, "clip.mp4", "z.mp4"); // six files: z.mp4 isn't loaded yet
    await control(page, "Mute").click();
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("6 / 6");
    await expect.poll(() => media(page, "paused")).toBe(false);
    expect(await media(page, "muted")).toBe(true);
  });

  test("offer Unmute when the browser refused sound", async ({ page }) => {
    await page.addInitScript(() => {
      const real = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        return this.muted ? real.call(this) : Promise.reject(new DOMException("no", "NotAllowedError"));
      };
    });
    await play(page);
    await expect(control(page, "Unmute")).toBeVisible();
  });

  test("a tap on the video hides them with the buttons and keeps it playing", async ({ page }) => {
    await play(page);
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    const tap = () => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await tap();
    await expect(controls(page)).toBeHidden();
    await expect(viewer(page).locator(".bar")).toBeHidden();
    expect(await media(page, "paused")).toBe(false);
    await tap();
    await expect(controls(page)).toBeVisible();
    await expect(viewer(page).locator(".bar")).toBeVisible();
  });

  test("only videos have them", async ({ page }) => {
    await play(page);
    await expect(controls(page)).toBeVisible();
    for (const n of [2, 3, 4, 5]) {
      await page.keyboard.press("ArrowRight");
      await expect(viewer(page)).toContainText(`${n} / 5`);
      await expect(controls(page)).toBeHidden();
    }
    await expect(viewer(page).locator(".slide.current audio")).toHaveAttribute("controls");
  });

  test("a video that can't be played has none", async ({ page }) => {
    await gallery(page);
    await page.getByRole("button", { name: "clip.mp4", exact: true }).click();
    await expect(viewer(page)).toContainText("Can't show this file here");
    await expect(controls(page)).toBeHidden();
  });

  test("a video that can't be played shows the way out in full screen too", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("video", '{"fullscreen":true}'));
    await gallery(page);
    await page.getByRole("button", { name: "clip.mp4", exact: true }).click();
    await expect(viewer(page)).toContainText("Can't show this file here");
    expect(await buttonsHidden(page)).toBe(false);
  });

  test("a video of unknown length can't be seeked", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(HTMLMediaElement.prototype, "duration", { get: () => Infinity }));
    await play(page);
    await expect(seek(page)).toBeDisabled();
    await expect(control(page, "Pause")).toBeEnabled();
    await expect(controls(page).locator(".time")).toHaveText("0:01"); // the time still runs
  });

  test("a swipe may start at the bottom of the video", async ({ page }) => {
    await play(page);
    const box = (await clip(page).boundingBox())!;
    const y = box.y + box.height - 5;
    await page.mouse.move(box.x + box.width - 5, y);
    await page.mouse.down();
    await page.mouse.move(box.x - 60, y, { steps: 5 });
    await page.mouse.up();
    await expect(viewer(page)).toContainText("2 / 5");
  });

  test("a video that waits for data shows a spinner", async ({ page }) => {
    await gallery(page);
    await page.route(/clip\.mp4/, () => {}); // never answers
    await page.getByRole("button", { name: "clip.mp4", exact: true }).click();
    const stage = viewer(page).locator(".stage");
    await expect(stage).toHaveClass(/buffering/);
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("2 / 5");
    await expect(stage).not.toHaveClass(/buffering/);
  });
});

test.describe("video controls on a desktop browser", () => {
  const { defaultBrowserType: _, ...desktop } = devices["Desktop Chrome"];
  test.use(desktop);
  const centre = async (page: Page) => {
    const box = (await viewer(page).locator(".stage").boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };

  test("a click only pauses and plays", async ({ page }) => {
    await play(page);
    await page.mouse.click(...(await centre(page)));
    await expect.poll(() => media(page, "paused")).toBe(true);
    expect(await buttonsHidden(page)).toBe(false);
    await page.mouse.click(...(await centre(page)));
    await expect.poll(() => media(page, "paused")).toBe(false);
    expect(await buttonsHidden(page)).toBe(false);
  });

  test("Space right after opening pauses instead of pressing a button", async ({ page }) => {
    await play(page);
    await page.keyboard.press(" ");
    await expect.poll(() => media(page, "paused")).toBe(true);
    await expect(viewer(page)).toBeVisible();
  });

  test("Space pauses also after a button was clicked", async ({ page }) => {
    await play(page);
    await control(page, "Mute").click();
    await page.keyboard.press(" ");
    await expect.poll(() => media(page, "paused")).toBe(true);
    expect(await media(page, "muted")).toBe(true);
    await viewer(page).getByRole("button", { name: "Next" }).click();
    await viewer(page).getByRole("button", { name: "Previous" }).click();
    await expect(viewer(page)).toContainText("1 / 5");
    await expect.poll(() => media(page, "paused")).toBe(false);
    await page.keyboard.press(" ");
    await expect.poll(() => media(page, "paused")).toBe(true);
    await expect(viewer(page)).toContainText("1 / 5");
  });

  test("Space on a button presses only that button", async ({ page }) => {
    await play(page);
    await control(page, "Mute").focus();
    await page.keyboard.press(" ");
    await expect(control(page, "Unmute")).toBeVisible();
    expect(await media(page, "paused")).toBe(false);
  });

  test("arrow keys seek on the seek bar and change the file elsewhere", async ({ page }) => {
    await play(page);
    await control(page, "Pause").click();
    await seek(page).fill("1");
    await seek(page).focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => media(page, "currentTime")).toBeCloseTo(6, 0);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => media(page, "currentTime")).toBeCloseTo(1, 0);
    await expect(viewer(page)).toContainText("1 / 5");
    await control(page, "Play").focus();
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("2 / 5");
  });

  test("Alt and an arrow key on the seek bar belong to the browser", async ({ page }) => {
    await play(page);
    await control(page, "Pause").click();
    await seek(page).fill("6");
    await seek(page).focus();
    await page.evaluate(() => addEventListener("keydown", (e) => (document.body.dataset.taken = String(e.defaultPrevented))));
    await page.keyboard.press("Alt+ArrowLeft");
    expect(await page.evaluate(() => document.body.dataset.taken)).toBe("false");
    await expect(viewer(page)).toContainText("1 / 5");
    expect(await media(page, "currentTime")).toBeCloseTo(6, 2); // the slider's own step is small
    await expect(seek(page)).toBeEnabled();
    await expect(seek(page)).toBeFocused();
  });

  test("a closed viewer loads nothing when an arrow key is pressed", async ({ page }) => {
    const drive = await play(page);
    await viewer(page).getByRole("button", { name: "Close" }).click();
    await expect(page.locator("dialog")).toHaveCount(0); // hidden first, its close event comes a moment later
    await page.waitForTimeout(300);
    const before = drive.state.dlRequests.length;
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(600); // longer than the slide animation
    expect(drive.state.dlRequests.length).toBe(before);
  });

  test("in full screen the arrow keys go on seeking after the buttons hid", async ({ page }) => {
    await play(page);
    await page.keyboard.press(" ");
    await expect(seek(page)).toBeEnabled(); // the length is known
    await control(page, "Full screen").click();
    const box = (await seek(page).boundingBox())!;
    await page.mouse.move(...(await centre(page)));
    await expect.poll(() => buttonsHidden(page)).toBe(false);
    await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);
    await page.mouse.move(...(await centre(page)));
    await expect.poll(() => buttonsHidden(page), { timeout: 5000 }).toBe(true);
    await page.waitForTimeout(300); // faded out
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [box.x + box.width / 2, box.y + box.height / 2]);
    expect(hit).not.toBe("INPUT"); // a finger on a touch laptop must not seek on a bar it can't see
    const before = await media(page, "currentTime");
    expect(before).toBeGreaterThan(1); // the click on the bar did seek
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("1 / 5");
    await expect.poll(() => media(page, "currentTime")).toBeCloseTo(before + 5, 0);
  });

  test("the next video in full screen keeps the buttons hidden", async ({ page }) => {
    await play(page, "clip.mp4", "clip2.mp4");
    await control(page, "Full screen").click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("2 / 6");
    expect(await buttonsHidden(page)).toBe(true);
  });

  test("in full screen the buttons stay while the mouse rests on them", async ({ page }) => {
    await play(page);
    await control(page, "Full screen").click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await page.mouse.move(...(await centre(page)));
    await expect.poll(() => buttonsHidden(page)).toBe(false);
    await control(page, "Pause").hover();
    await page.waitForTimeout(3500);
    expect(await buttonsHidden(page)).toBe(false);
  });

  test("Full screen fills the screen; moving the mouse brings the buttons back for a while", async ({ page }) => {
    await play(page);
    const real = () => page.evaluate(() => !!document.fullscreenElement);
    await control(page, "Full screen").click();
    await expect.poll(real).toBe(true);
    expect(await buttonsHidden(page)).toBe(true);
    const [x, y] = await centre(page);
    await page.mouse.move(x, y);
    await page.mouse.move(x + 20, y);
    await expect.poll(() => buttonsHidden(page)).toBe(false);
    await expect.poll(() => buttonsHidden(page), { timeout: 5000 }).toBe(true);
    await page.mouse.move(x, y);
    await control(page, "Full screen").click();
    await expect.poll(real).toBe(false);
    expect(await buttonsHidden(page)).toBe(false);
    await page.mouse.move(x, y);
    await page.waitForTimeout(3500);
    expect(await buttonsHidden(page)).toBe(false); // back to normal: nothing hides by itself
  });

  test("closing the viewer leaves the full screen", async ({ page }) => {
    await play(page);
    await control(page, "Full screen").click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await page.evaluate(() => history.back());
    await expect(viewer(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  });

  test("the arrows change the file", async ({ page }) => {
    await play(page);
    await viewer(page).getByRole("button", { name: "Next" }).click();
    await expect(viewer(page)).toContainText("2 / 5");
    await viewer(page).getByRole("button", { name: "Previous" }).click();
    await expect(viewer(page)).toContainText("1 / 5");
  });

  test("stay usable while the video is zoomed", async ({ page }) => {
    await play(page);
    await viewer(page).getByRole("button", { name: "Zoom in" }).click();
    await control(page, "Pause").click();
    expect(await media(page, "paused")).toBe(true);
    await page.keyboard.press("0");
  });
});
