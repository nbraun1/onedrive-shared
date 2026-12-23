import { expect, test, type Page } from "@playwright/test";
import { EDIT_LINK, OTHER_LINK, VIEW_LINK, fakeOneDrive } from "./fakeOneDrive";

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
/** Closes the viewer and waits until its Back step is gone too: that happens a moment later. */
async function closeViewer(page: Page) {
  await viewer(page).getByRole("button", { name: "Close" }).click();
  await expect.poll(() => page.evaluate(() => !!history.state?.viewer)).toBe(false);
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
    await closeViewer(page);
    await expect(row(page, "photo1.jpg")).toHaveClass(/fav/);
    await expect(row(page, "photo2.png")).not.toHaveClass(/fav/);
    await page.reload();
    await expect(row(page, "photo1.jpg")).toHaveClass(/fav/);
    await item(page, "photo1.jpg").click();
    await starButton(page).click();
    await expect(starButton(page)).toHaveAccessibleName("Add to favorites");
    await closeViewer(page);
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

test.describe("Favorites screen", () => {
  const heading = (page: Page) => page.getByRole("heading", { name: "Favorites", level: 1 });
  const folders = (page: Page) => page.getByRole("list", { name: "Folders" });
  const media = (page: Page) => page.getByRole("list", { name: "Photos & videos" });
  const names = (list: ReturnType<typeof folders>) => list.locator("button.open").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")));
  const crumbs = (page: Page) => page.getByRole("navigation", { name: "Path" });
  const back = (page: Page) => page.evaluate(() => history.back());
  async function menu(page: Page, entry: string) {
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("dialog").getByRole("button", { name: entry }).click();
  }
  const openFavorites = async (page: Page) => {
    await menu(page, "Favorites");
    await expect(heading(page)).toBeVisible();
  };

  test("lists folders and photos apart, by name", async ({ page }) => {
    await start(page, ["Alpha"]);
    await mark(page, "Many");
    await mark(page, "Gallery");
    await item(page, "Gallery").click();
    await mark(page, "photo2.png");
    await mark(page, "photo1.jpg");
    await mark(page, "clip.mp4");
    await openFavorites(page);
    expect(await names(folders(page))).toEqual(["Gallery", "Many"]);
    expect(await names(media(page))).toEqual(["clip.mp4", "photo1.jpg", "photo2.png"]);
    await expect(folders(page).getByRole("listitem").first()).toContainText("Friend's folder › Alpha");
    await expect(media(page).locator("img")).toHaveCount(3);
    await page.getByRole("button", { name: "Show as grid" }).click();
    await expect(media(page)).toHaveClass(/grid/);
  });

  test("says when there are none", async ({ page }) => {
    await start(page);
    await openFavorites(page);
    await expect(folders(page)).toContainText("No favorite folders yet");
    await expect(media(page)).toContainText("No favorite photos or videos yet");
  });

  test("a folder opens with its path; Back goes up to its link and then to Favorites", async ({ page }) => {
    await start(page, ["Alpha"]);
    await mark(page, "Gallery");
    await menu(page, "Links");
    await page.getByRole("button", { name: "Favorites", exact: true }).click();
    await item(page, "Gallery").click();
    await expect(crumbs(page).locator("button")).toHaveText(["Friend's folder", "Alpha", "Gallery"]);
    await expect(item(page, "photo1.jpg")).toBeVisible();
    await back(page);
    await expect(crumbs(page).locator("button")).toHaveText(["Friend's folder", "Alpha"]);
    await back(page);
    await expect(crumbs(page).locator("button")).toHaveText(["Friend's folder"]);
    await back(page);
    await expect(heading(page)).toBeVisible();
    await back(page);
    await expect(page.getByRole("heading", { name: "Links" })).toBeVisible();
  });

  test("Back returns to the folder it was opened from, and Links is reached from any depth", async ({ page }) => {
    await start(page, ["Alpha"]);
    await mark(page, "Gallery");
    await openFavorites(page);
    await page.getByRole("button", { name: "Back" }).click();
    await expect(crumbs(page).locator("button").last()).toHaveText("Alpha");
    await openFavorites(page);
    await item(page, "Gallery").click();
    await expect(item(page, "photo1.jpg")).toBeVisible();
    await crumbs(page).getByRole("button", { name: "Friend's folder" }).click();
    await expect(crumbs(page).locator("button")).toHaveText(["Friend's folder"]);
    await menu(page, "Links");
    await expect(page.getByRole("heading", { name: "Links" })).toBeVisible();
    await back(page); // the bottom of the app: stays
    await expect(page.getByRole("heading", { name: "Links" })).toBeVisible();
  });

  test("the viewer goes through the favorites of all links", async ({ page }) => {
    const drive = await start(page, ["Alpha", "Gallery"]);
    drive.add("other.jpg", idOf(drive, "Beta"), false);
    await mark(page, "photo1.jpg");
    await mark(page, "photo2.png");
    await menu(page, "Links");
    await addLink(page, OTHER_LINK);
    await mark(page, "other.jpg");
    await openFavorites(page);
    await item(page, "other.jpg").click();
    await expect(viewer(page)).toContainText("other.jpg1 / 3");
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("photo1.jpg2 / 3");
    await expect(viewer(page).locator(".slide.current img.original")).toHaveAttribute("src", /photo1/);
    await starButton(page).click();
    await expect(starButton(page)).toHaveAccessibleName("Add to favorites");
    await back(page);
    await expect(viewer(page)).toHaveCount(0);
    await expect(heading(page)).toBeVisible();
    expect(await names(media(page))).toEqual(["other.jpg", "photo2.png"]);
    await item(page, "photo2.png").click();
    await closeViewer(page);
    await expect(heading(page)).toBeVisible();
    await back(page);
    await expect(crumbs(page)).toContainText("Beta"); // no dead step left by the viewer
  });

  test("one photo marked through two links is two favorites", async ({ page }) => {
    const drive = await start(page);
    drive.add("other.jpg", idOf(drive, "Beta"), false);
    await item(page, "Beta").click();
    await mark(page, "other.jpg");
    await menu(page, "Links");
    await addLink(page, OTHER_LINK);
    await mark(page, "other.jpg");
    await openFavorites(page);
    await expect(media(page).locator("img")).toHaveCount(2); // both were asked for
    await expect(media(page).locator("small")).toHaveText(["Friend's folder › Beta", "Beta"]);
    await item(page, "other.jpg").first().click();
    await expect(viewer(page)).toContainText("1 / 2");
    await starButton(page).click();
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("2 / 2");
    await expect(starButton(page)).toHaveAccessibleName("Remove from favorites");
    await closeViewer(page);
    await expect(media(page).locator("small")).toHaveText(["Beta"]);
  });

  test("the star on a row removes, a second press takes it back", async ({ page }) => {
    await start(page);
    await mark(page, "Alpha");
    await openFavorites(page);
    await page.getByRole("button", { name: "Remove Alpha from favorites" }).click();
    await page.getByRole("button", { name: "Add Alpha to favorites" }).click();
    await page.reload();
    await expect(heading(page)).toBeVisible();
    await page.getByRole("button", { name: "Remove Alpha from favorites" }).click();
    await page.reload();
    await expect(folders(page)).toContainText("No favorite folders yet");
  });

  test("one that was deleted says so, can be removed and is skipped in the viewer", async ({ page }) => {
    const drive = await start(page, ["Alpha", "Gallery"]);
    await mark(page, "photo1.jpg");
    await mark(page, "photo2.png");
    drive.nodes.delete(idOf(drive, "photo1.jpg"));
    await openFavorites(page);
    await expect(row(page, "photo1.jpg")).toContainText("No longer in OneDrive");
    await expect(item(page, "photo1.jpg")).toBeDisabled();
    await item(page, "photo2.png").click();
    await expect(viewer(page)).toContainText("1 / 1");
    await closeViewer(page);
    await page.getByRole("button", { name: "Remove photo1.jpg from favorites" }).click();
    await page.reload();
    await expect(item(page, "photo2.png")).toBeVisible();
    await expect(item(page, "photo1.jpg")).toHaveCount(0);
  });

  test("a server error or no connection doesn't call it gone", async ({ page }) => {
    const drive = await start(page, ["Alpha", "Gallery"]);
    await mark(page, "photo1.jpg");
    await mark(page, "photo2.png");
    drive.state.failItem = "photo1.jpg";
    await page.route(new RegExp(`/items/${idOf(drive, "photo2.png")}\\?`), (route) => route.abort());
    await openFavorites(page);
    await expect.poll(() => drive.state.itemCalls["photo1.jpg"]).toBe(1);
    await page.waitForTimeout(300);
    await expect(media(page)).not.toContainText("No longer in OneDrive");
    await item(page, "photo1.jpg").click();
    await expect(viewer(page)).toContainText("1 / 2");
    await expect(viewer(page).locator(".slide.current img.original")).toHaveAttribute("src", /photo1/);
  });

  test("shows the current name", async ({ page }) => {
    const drive = await start(page);
    await mark(page, "Alpha");
    drive.nodes.get(idOf(drive, "Alpha"))!.name = "Renamed";
    await openFavorites(page);
    await item(page, "Renamed").click();
    await expect(crumbs(page).locator("button")).toHaveText(["Friend's folder", "Renamed"]);
  });

  test("the star keeps the keyboard focus, so a second press takes it back", async ({ page }) => {
    await start(page);
    await mark(page, "Alpha");
    await openFavorites(page);
    await page.getByRole("button", { name: "Remove Alpha from favorites" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Add Alpha to favorites" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Remove Alpha from favorites" })).toBeFocused();
  });

  for (const target of ["photo1.jpg", "Remove photo1.jpg from favorites"])
    test(`a press on "${target}" counts when OneDrive answers in the middle of it`, async ({ page }) => {
      const drive = await start(page, ["Alpha", "Gallery"]);
      await mark(page, "photo1.jpg");
      let answer = () => {};
      const asked = new Promise<void>((r) => (answer = r));
      await page.route(new RegExp(`/items/${idOf(drive, "photo1.jpg")}\\?`), async (route) => (await asked, route.fallback()));
      await openFavorites(page);
      await item(page, target).hover();
      await page.mouse.down();
      answer();
      await expect(row(page, "photo1.jpg").locator("img")).toBeVisible(); // the answer is on screen
      await page.mouse.up();
      if (target === "photo1.jpg") await expect(viewer(page)).toContainText("1 / 1");
      else await expect(item(page, "Add photo1.jpg to favorites")).toBeVisible();
    });

  test("a deleted folder still looks like a folder and says why it can't be opened", async ({ page }) => {
    const drive = await start(page);
    await mark(page, "Beta");
    drive.nodes.delete(idOf(drive, "Beta"));
    await openFavorites(page);
    await expect(item(page, "Beta")).toBeDisabled();
    await expect(item(page, "Beta")).toHaveAccessibleDescription("No longer in OneDrive");
    await expect(row(page, "Beta").locator(".icon")).toHaveText("📁");
  });

  test("the path follows a renamed parent folder", async ({ page }) => {
    const drive = await start(page, ["Alpha", "Gallery"]);
    await mark(page, "photo1.jpg");
    await mark(page, "photo2.png");
    await page.getByRole("navigation", { name: "Path" }).getByRole("button", { name: "Alpha" }).click();
    await mark(page, "Gallery");
    drive.nodes.get(idOf(drive, "Alpha"))!.name = "Renamed";
    await openFavorites(page);
    await expect(row(page, "photo1.jpg")).toContainText("Friend's folder › Renamed › Gallery");
    await expect(row(page, "photo2.png")).toContainText("Friend's folder › Renamed › Gallery");
    expect(drive.state.itemCalls["Renamed"]).toBe(1); // asked once for all of them
    await item(page, "Gallery").click();
    await expect(crumbs(page).locator("button")).toHaveText(["Friend's folder", "Renamed", "Gallery"]);
  });

  test("the path follows a favorite that was moved", async ({ page }) => {
    const drive = await start(page, ["Alpha"]);
    await mark(page, "Gallery");
    drive.nodes.get(idOf(drive, "Gallery"))!.parent = idOf(drive, "Beta");
    await openFavorites(page);
    await expect(row(page, "Gallery")).toContainText("Friend's folder › Beta");
    await item(page, "Gallery").click();
    await expect(item(page, "photo1.jpg")).toBeVisible();
    await back(page);
    await expect(crumbs(page).locator("button")).toHaveText(["Friend's folder", "Beta"]);
  });

  test("the saved path stays when a parent can't be asked for", async ({ page }) => {
    const drive = await start(page, ["Alpha"]);
    await mark(page, "Gallery");
    drive.state.failItem = "Alpha";
    await openFavorites(page);
    await expect.poll(() => drive.state.itemCalls["Alpha"]).toBe(1);
    await expect(row(page, "Gallery")).toContainText("Friend's folder › Alpha");
    await expect(item(page, "Gallery")).toBeEnabled();
    await expect(page.locator("#toast")).toBeHidden();
  });

  test("a parent that couldn't be asked for is asked again the next time", async ({ page }) => {
    const drive = await start(page, ["Alpha"]);
    await mark(page, "Gallery");
    drive.nodes.get(idOf(drive, "Alpha"))!.name = "Renamed";
    drive.state.failItem = "Renamed";
    await openFavorites(page);
    await expect.poll(() => drive.state.itemCalls["Renamed"]).toBe(1);
    await expect(row(page, "Gallery")).toContainText("Friend's folder › Alpha");
    drive.state.failItem = "";
    await page.getByRole("button", { name: "Back" }).click();
    await openFavorites(page);
    await expect(row(page, "Gallery")).toContainText("Friend's folder › Renamed");
  });

  test("the star keeps the row's name and picture after an upload finished meanwhile", async ({ page }) => {
    const drive = await start(page, ["Alpha", "Gallery"]);
    await mark(page, "photo1.jpg");
    drive.nodes.get(idOf(drive, "photo1.jpg"))!.name = "new.jpg";
    let finish = () => {};
    const uploaded = new Promise<void>((r) => (finish = r));
    await page.route(/:\/content/, async (route) => (await uploaded, route.fallback()));
    await page.getByLabel("Upload files").setInputFiles({ name: "up.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
    await openFavorites(page);
    await expect(row(page, "new.jpg").locator("img")).toBeVisible();
    finish();
    await expect.poll(() => drive.names("Gallery")).toContain("up.txt");
    await page.waitForTimeout(300); // its answer reached the app
    await item(page, "Remove new.jpg from favorites").click();
    await expect(item(page, "Add new.jpg to favorites")).toBeVisible();
    await expect(row(page, "new.jpg").locator("img")).toBeVisible();
  });

  test("the saved path stays when a favorite was moved out of its link", async ({ page }) => {
    const drive = await start(page);
    drive.add("other.jpg", idOf(drive, "Beta"), false);
    await menu(page, "Links");
    await addLink(page, OTHER_LINK);
    await mark(page, "other.jpg");
    drive.nodes.get(idOf(drive, "other.jpg"))!.parent = idOf(drive, "Alpha");
    await openFavorites(page);
    await expect(row(page, "other.jpg").locator("img")).toBeVisible();
    await expect(row(page, "other.jpg").locator("small")).toHaveText("Beta");
  });

  test("history steps saved by an older version still lead to Links", async ({ page }) => {
    await start(page, ["Alpha"]);
    await expect(item(page, "Gallery")).toBeVisible();
    await page.evaluate(() => history.replaceState({ ...history.state, n: undefined }, ""));
    await menu(page, "Links");
    await expect(page.getByRole("heading", { name: "Links" })).toBeVisible();
    expect(await page.evaluate(() => history.state.n)).toBe(0);
  });

  test("Links is the bottom again after a step into a removed link", async ({ page }) => {
    await start(page);
    await menu(page, "Links");
    await page.getByRole("button", { name: "Actions for Friend's folder" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("button", { name: "Actions for Friend's folder" })).toHaveCount(0);
    await page.evaluate(() => history.forward());
    await expect.poll(() => page.evaluate(() => history.state.n)).toBe(1); // the folder's step shows Links now
    await expect(page.getByRole("heading", { name: "Links" })).toBeVisible();
    await addLink(page, OTHER_LINK);
    await expect(crumbs(page)).toContainText("Beta");
    await menu(page, "Links");
    await expect.poll(() => page.evaluate(() => history.state.n)).toBe(0);
  });

  test("removing the link hides its favorites, adding it again brings them back", async ({ page }) => {
    await start(page);
    await mark(page, "Alpha");
    await menu(page, "Links");
    await page.getByRole("button", { name: "Actions for Friend's folder" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("dialog")).toContainText("Its favorites are hidden until you add the link again.");
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await page.getByRole("button", { name: "Favorites", exact: true }).click();
    await expect(folders(page)).toContainText("No favorite folders yet");
    await page.getByRole("button", { name: "Back" }).click();
    await addLink(page, EDIT_LINK);
    await openFavorites(page);
    expect(await names(folders(page))).toEqual(["Alpha"]);
  });

  for (const target of ["Favorites", "Links"])
    for (const failList of [false, true])
      test(`a folder that ${failList ? "fails" : "loads"} after leaving to ${target} draws nothing`, async ({ page }) => {
        const drive = await start(page, ["Alpha"]);
        await expect(item(page, "Gallery")).toBeVisible(); // Alpha's own listing must not fail
        Object.assign(drive.state, { slowFolder: "Gallery", failList });
        await item(page, "Gallery").click();
        await menu(page, target);
        await expect.poll(() => drive.state.listCalls["Gallery"]).toBe(1);
        await page.waitForTimeout(2000);
        await expect(page.getByRole("heading", { name: target, level: 1 })).toBeVisible();
        await expect(page.locator("#toast")).toBeHidden();
      });

  test("deleting several files goes on after leaving", async ({ page }) => {
    const drive = await start(page, ["Alpha", "Gallery"]);
    await page.getByRole("button", { name: "Select" }).click();
    for (const n of ["photo1.jpg", "photo2.png", "song.wav"]) await page.getByRole("checkbox", { name: n }).check();
    drive.state.delayMs = 400;
    await page.getByRole("button", { name: "Delete (3)" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await menu(page, "Favorites");
    await expect.poll(() => drive.names("Gallery")).toEqual(["clip.mp4", "doc.pdf", "notes.txt"]);
    await page.waitForTimeout(600);
    await expect(heading(page)).toBeVisible();
    await expect(page.locator("#toast")).toBeHidden();
  });
});
