# Favorites and viewer controls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Folders and photos/videos can be marked as favorites on this device, and the viewer gets one row of buttons plus its own video controls that work the same on the phone and on a computer.

**Architecture:** `src/favorites.ts` holds the saved list (same shape as `src/shares.ts`: pure functions plus a `Storage` argument). A new history screen `favorites` in `src/main.ts` shows it and opens folders through `goDown` and photos through `openViewer`. In `src/viewer.ts` videos lose the browser's `controls`; one control bar in the dialog follows the current video.

**Tech Stack:** TypeScript, Vite, Vitest, Playwright (Chromium, iPhone 13 profile; desktop profile where named).

**Spec:** none; the user asked to skip the design talk ("Just dive in"). The decisions are here.

## Decisions

- "Stored in a session" = saved on this device in `localStorage` (the user's reading for the video settings on 2026-12-21). No sync, nothing written to OneDrive. Opening a favorite still reads it from OneDrive.
- Folders and photos/videos are two separate lists on one screen. Audio, text and other files can't be favorites.
- A favorite belongs to the link it was marked through (`driveId` + the link folder's id). Removing the link hides its favorites, adding the link again brings them back.
- Audio keeps the browser's controls.
- Not built: several favorites at once, sorting choices, auto-removal when a file is deleted (it shows as gone), a centre play button, letter shortcuts.

## Global Constraints

- No new dependency. No inline HTML strings; names go through `textContent`.
- Storage key `favorites`, a JSON array of `{ driveId, crumbs, item }`; broken JSON or entries of the wrong shape are ignored.
- Texts: "Favorites", "Folders", "Photos & videos", "Add to favorites", "Remove from favorites", "No longer in OneDrive", "No favorite folders yet", "No favorite photos or videos yet".
- Button names kept: "Close", "Save", "Open in OneDrive", "Zoom in", "Zoom out", "Fit", "Full screen", "Previous", "Next". New: "Play", "Pause", "Seek", "Mute", "Unmute".
- Touch targets at least 44 px.
- No attribution lines in commits. No push, no merge without the user's yes.

## Review Focus

- A slow folder that finishes loading after the user left for Favorites or Links: nothing is drawn over the screen, no error toast.
- A favorite deleted in OneDrive: row says so, can be removed, is left out when swiping once its row was on screen (before that it shows an error slide); being offline must not mark anything as gone.
- Favorites opened from deep in a folder: Back returns to that folder; menu → Links reaches Links from any depth.
- Arrow keys on the focused seek bar seek and don't change the file; Space right after opening plays/pauses and doesn't press Close.
- A video without a known length (`Infinity`/`NaN`): the seek bar is disabled, the time still runs.

---

### Task 1: One row of buttons and own video controls

**Files:**
- Modify: `src/dom.ts` (`icon(path: string): SVGSVGElement`), `src/viewer.ts`, `src/style.css`, `README.md` (Viewing files)
- Create: `e2e/clip.webm` (3 s, 160×90, playable in Chromium)
- Test: `src/viewer.test.ts`, `e2e/fakeOneDrive.ts` (`state.playable`: serve the clip, with `Range` answers), `e2e/v2.spec.ts`

**Interfaces:**
- Produces: `formatTime(seconds: number): string` in `src/viewer.ts`; `.bar` in the order Close, title over counter, zoom (mouse), Save, Open in OneDrive.

- [ ] **Step 1: Failing unit test** `formatTime`: `0 → "0:00"`, `9.9 → "0:09"`, `75 → "1:15"`, `3725 → "1:02:05"`, `NaN → "0:00"`, `Infinity → "0:00"`.
- [ ] **Step 2: Failing e2e, phone,** describe "video controls" (playable clip):
  - the bar is one row: height < 70 px, and nothing in it overflows 390 px, also with a 120-character file name
  - no `controls` attribute; "Pause" while playing, press → `paused`, button says "Play"
  - "Seek" set to 1.5 → `currentTime` about 1.5; time text matches `/0:0\d \/ 0:0\d/`
  - "Mute" → `muted`, button "Unmute"; the next opened video in the same viewer is muted too
  - refused sound (stubbed play) → button says "Unmute"
  - a tap on the video hides bar and controls together and doesn't pause
  - ‹ › invisible on touch, still in the accessibility tree
  - photo, audio, text, unplayable video: no video controls
  - a swipe starting in the lowest quarter of the video changes the file
- [ ] **Step 3: Failing e2e, desktop:**
  - a click pauses and the buttons stay; another click plays
  - Space right after opening pauses; ArrowRight on the focused seek bar moves `currentTime` by 5 and keeps the counter at 1 / 5; ArrowRight elsewhere goes to 2 / 5
  - "Full screen" → `document.fullscreenElement` set and buttons hidden; mouse move shows them, 3 s without a move hides them; "Full screen" again leaves
  - zoomed video: controls stay usable
  - a video of unknown length: "Seek" disabled
- [ ] **Step 4:** run them → FAIL.
- [ ] **Step 5: Implement.** Everything the full screen must contain moves into one wrapper element inside the dialog (a `<dialog>` itself can't go full screen). Mouse only: `requestFullscreen`; the phone keeps "hide the buttons". Focus starts on the stage. Buffering shows a spinner (`waiting`/`playing`/`canplay`).
- [ ] **Step 6:** adapt the existing tests that describe the old look: "a zoomed video hides its controls and Space plays it" and "the bar gets no third row on videos"; phone tests that click Next/Previous press the arrow key.
- [ ] **Step 7:** all suites → PASS. Commit `feat: one row of viewer buttons and own video controls`.

### Task 2: Marking favorites

**Files:**
- Create: `src/favorites.ts`, `src/favorites.test.ts`
- Modify: `src/viewer.ts` (star button), `src/main.ts` (`actionSheet`, `renderItem`, `view`, lock screen text), `src/style.css`
- Test: `e2e/favorites.spec.ts`, `e2e/app.spec.ts` (view-only)

**Interfaces:**
- Produces:
  - `type Favorite = { driveId: string; crumbs: { id: string; name: string }[]; item: Pick<DriveItem, "id" | "name" | "size" | "file" | "folder" | "webUrl"> }`; `crumbs` run from the link's folder to the folder that holds the item
  - `loadFavorites(st?: Storage): Favorite[]`, `isFavorite(list, f): boolean`, `toggleFavorite(f: Favorite, st?: Storage): Favorite[]`, `canFavorite(item: DriveItem): boolean`
  - `openViewer(graph, driveOf: (i: DriveItem) => string, files, start, listedAt, fav: { has(i: DriveItem): boolean; toggle(i: DriveItem): void })`

- [ ] **Step 1: Failing unit tests:** toggle adds then removes; saved item keeps only the listed fields (no download URL, no thumbnails); same item through another link is another favorite; broken JSON, a non-array and entries without `driveId`/`crumbs[0].id`/`item.id`/`item.name` are ignored; `canFavorite`: folder, photo, video yes; audio, text, pdf no.
- [ ] **Step 2: Failing e2e:** star in the viewer toggles and survives a reload; not shown for text and audio; ⋯ on a folder offers "Add to favorites", then "Remove from favorites"; the row shows ★; none for `readme.txt`; view-only link: ⋯ has only the favorite entry and Cancel; lock screen's sign-out text names favorites.
- [ ] **Step 3:** run → FAIL. **Step 4:** implement. **Step 5:** all suites → PASS. Commit `feat: mark folders, photos and videos as favorites`.

### Task 3: The Favorites screen

**Files:**
- Modify: `src/graph.ts` (`getItem`), `src/main.ts`, `src/style.css`, `README.md`
- Test: `src/graph.test.ts`, `e2e/fakeOneDrive.ts` (404 for a missing item), `e2e/favorites.spec.ts`

**Interfaces:**
- Consumes: Task 2.
- Produces: `graph.getItem(driveId: string, id: string): Promise<DriveItem>` = `GET /drives/{d}/items/{id}?$expand=thumbnails`; history state `{ screen: "favorites" }`; every history entry carries `n`, its number of steps above Links.

- [ ] **Step 1: Failing unit test:** `getItem` asks for that address and returns the item.
- [ ] **Step 2: Failing e2e:**
  - menu → Favorites and the row on the Links screen open it; lists "Folders" and "Photos & videos" hold the right entries, sorted by name; empty texts
  - a folder opens with its full path; Back goes to its parent, and past the link's folder back to Favorites; menu → Links from there lands on Links and Back stays in the app
  - Back from Favorites opened inside a folder returns to that folder
  - a photo opens, swiping goes through favorites only, also across two links; Back returns to Favorites; a star removed in the viewer is gone from the list
  - ★ on a row removes, a second press adds it back
  - deleted in OneDrive → "No longer in OneDrive", not openable, removable; HTTP 500 → row stays normal
  - renamed in OneDrive → new name
  - reload on Favorites stays there; removing the link hides its favorites, adding it again shows them
  - a slow folder that loads after leaving to Favorites or Links draws nothing and shows no toast
- [ ] **Step 3:** run → FAIL. **Step 4:** implement; items are asked for when their row scrolls into view (`previewObserver`) and kept for 50 minutes. **Step 5:** README: feature list, a Favorites section, Graph calls. **Step 6:** all suites and `npm run build` → PASS. Commit `feat: Favorites screen with separate lists for folders and photos`.
