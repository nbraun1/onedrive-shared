import { expect, test, type Page } from "@playwright/test";
import { EDIT_LINK, VIEW_LINK, fakeOneDrive } from "./fakeOneDrive";

type Drive = Awaited<ReturnType<typeof fakeOneDrive>>;
const item = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const row = (page: Page, name: string) => page.getByRole("listitem").filter({ has: item(page, name) });
const viewer = (page: Page) => page.getByRole("dialog", { name: "Viewer" });
const starButton = (page: Page) => viewer(page).getByRole("button", { name: /favorites$/ });
const idOf = (drive: Drive, name: string) => [...drive.nodes.values()].find((n) => n.name === name)!.id;

async function addLink(page: Page, link: string) {
  await page.getByLabel("Share link").fill(link);
  await page.getByRole("button", { name: "Add" }).click();
}
/** Starts the app on a fresh link and opens the folders in `path`. */
async function start(page: Page, path: string[] = [], link = EDIT_LINK) {
  await page.addInitScript(() => (window.__TEST_TOKEN__ = "test-token"));
  const drive = await fakeOneDrive(page);
  await page.goto("./");
  await addLink(page, link);
  await expect(item(page, "Alpha")).toBeVisible();
  for (const p of path) await item(page, p).click();
  return drive;
}
async function sheet(page: Page, name: string) {
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  return page.getByRole("dialog");
}
/** Marks or unmarks through the ⋯ menu. */
const mark = async (page: Page, name: string, action = "Add to favorites") => (await sheet(page, name)).getByRole("button", { name: action }).click();

test.describe("marking favorites", () => {
  test("the star in the viewer is remembered and shows in the folder", async ({ page }) => {
    await start(page, ["Alpha", "Gallery"]);
    await item(page, "photo1.jpg").click();
    await viewer(page).getByRole("button", { name: "Add to favorites" }).click();
    await expect(starButton(page)).toHaveAccessibleName("Remove from favorites");
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("4 / 5");
    await expect(starButton(page)).toHaveAccessibleName("Add to favorites");
    await viewer(page).getByRole("button", { name: "Close" }).click();
    await expect(row(page, "photo1.jpg")).toHaveClass(/fav/);
    await expect(row(page, "photo2.png")).not.toHaveClass(/fav/);
    await page.reload();
    await expect(row(page, "photo1.jpg")).toHaveClass(/fav/);
    await item(page, "photo1.jpg").click();
    await starButton(page).click();
    await expect(starButton(page)).toHaveAccessibleName("Add to favorites");
    await viewer(page).getByRole("button", { name: "Close" }).click();
    await expect(row(page, "photo1.jpg")).not.toHaveClass(/fav/);
  });

  test("text and audio have no star, videos do", async ({ page }) => {
    const drive = await start(page, ["Alpha", "Gallery"]);
    drive.state.playable = true;
    await item(page, "clip.mp4").click();
    await expect(starButton(page)).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("2 / 5"); // notes.txt
    await expect(starButton(page)).toBeHidden();
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("5 / 5"); // song.wav
    await expect(starButton(page)).toBeHidden();
  });

  test("the ⋯ menu marks and unmarks a folder", async ({ page }) => {
    await start(page);
    await mark(page, "Alpha");
    await expect(row(page, "Alpha")).toHaveClass(/fav/);
    await expect(item(page, "Alpha")).toHaveAttribute("aria-description", "Favorite");
    await mark(page, "Alpha", "Remove from favorites");
    await expect(row(page, "Alpha")).not.toHaveClass(/fav/);
  });

  test("other files can't be marked", async ({ page }) => {
    await start(page);
    const d = await sheet(page, "readme.txt");
    await expect(d.getByRole("button", { name: "Rename" })).toBeVisible();
    await expect(d.getByRole("button", { name: /favorites/ })).toHaveCount(0);
  });

  test("a view-only link offers favorites and nothing that changes files", async ({ page }) => {
    await start(page, [], VIEW_LINK);
    await expect(page.getByRole("button", { name: "Actions for readme.txt" })).toHaveCount(0);
    const d = await sheet(page, "Alpha");
    await expect(d.getByRole("button")).toHaveText(["Add to favorites", "Cancel"]);
    await d.getByRole("button", { name: "Add to favorites" }).click();
    await expect(row(page, "Alpha")).toHaveClass(/fav/);
  });

  test("nothing is written to OneDrive", async ({ page }) => {
    const writes: string[] = [];
    page.on("request", (r) => r.url().includes("graph.microsoft.com") && r.method() !== "GET" && r.method() !== "OPTIONS" && writes.push(r.url()));
    await start(page);
    await mark(page, "Alpha");
    await expect(row(page, "Alpha")).toHaveClass(/fav/);
    expect(writes).toEqual([]);
  });
});
