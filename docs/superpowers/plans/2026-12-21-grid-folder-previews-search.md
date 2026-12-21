# Grid view, folder previews, folder search Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The folder screen can show a grid of large tiles, folders show their newest photo or video, and the link's top folder has a search over all folder names in the tree.

**Architecture:** The row drawing in `renderBrowser` (`src/main.ts`) moves into a `renderItem` function used by both the normal list and the search results; a `grid` class on the list switches the CSS. Folder previews come from a small `src/folderPreview.ts` (pick + cached fetch) driven by an IntersectionObserver. Search lives in `src/search.ts` (matching, a resumable breadth-first tree walk), with the UI in `main.ts`.

**Tech Stack:** TypeScript, vanilla DOM (`h` from `src/dom.ts`), Vite, Vitest, Playwright (Chromium, iPhone 13 profile) with the fake Graph in `e2e/fakeOneDrive.ts`.

**Spec:** `docs/superpowers/specs/2026-12-21-grid-folder-previews-search-design.md`

Work on a branch `feat/grid-previews-search`.

## Global Constraints

- View choice: `localStorage["view"]`, `"grid"` or `"list"`; anything else = list. Applies to every folder of every link.
- View button labels: text "Grid" / "List", `aria-label` "Show as grid" / "Show as list".
- Grid: `grid-template-columns: repeat(auto-fill, minmax(110px, 1fr))`, square tiles, `object-fit: cover`, `loading="lazy"`. Grid tiles use thumbnail `large`, list rows `small`.
- Photo/video tiles show no name text; folder and other tiles show the name. Every row/tile button keeps `aria-label` = item name.
- Preview request: `children?$orderby=lastModifiedDateTime desc&$top=20&$expand=thumbnails`, no paging. Skip when `folder.childCount` is 0. Cache key `driveId:folderId:lastModifiedDateTime`, TTL 50 min. Failure → 📁, no toast.
- Search field: `type="search"`, `aria-label` "Search folders", only on the link's top folder (`path.length === 1`).
- Walk request: `children?$top=200&$select=id,name,folder,lastModifiedDateTime` (with paging), at most 4 in flight, breadth-first.
- Matching: whitespace-split words, all must be in the name; `normalize("NFD")`, strip `\p{M}`, `toLowerCase()`.
- Copy: "Loading folders… (N so far)", "No folders match", "Showing 200 of N — type more to narrow", "Couldn't load all folders: <error>", button "Retry".
- Max 200 results shown. Results subtitle: names after the root joined with " › ".
- While a query is active: no Select button, no ⋯, no checkboxes. In select mode the search field is hidden.

## Review Focus

- A walk still running for link A when link B is opened: B's results never contain A's folders (e2e in Task 3).
- Query with regex-like characters (`.`, `(`): plain substring match, no crash (unit in Task 3).
- Grid in select mode: tapping a tile's checkbox selects, it does not open the file (e2e in Task 1).
- Preview thumbnail URL older than 50 minutes: fetched again instead of showing a dead image (unit in Task 2).
- A change made in the app (rename) while a query is kept: the tree is reloaded and shows the new name (e2e in Task 3).
- Background check finishing while typing in the search field: the field keeps focus (e2e in Task 3).

---

### Task 1: Grid / list view switch

**Files:**
- Modify: `src/main.ts` (`renderBrowser`, new `renderItem`, view state)
- Modify: `src/style.css` (grid rules)
- Modify: `README.md` (one sentence under "Viewing files" or the feature list)
- Test: `e2e/v2.spec.ts` (new describe "grid view")

**Interfaces:**
- Produces: `renderItem(item: DriveItem, subtitle?: string): HTMLLIElement` in `main.ts` — one row/tile, used by Task 3 for results; `viewMode: "list" | "grid"` module variable; the list `ul.items` gets class `grid` in grid view; a photo/video `li` gets class `media`, a video `li` also `video`; the icon span keeps class `icon` (Task 2 fills it).

- [ ] **Step 1: Write the failing e2e tests** in a new `test.describe("grid view")`:
  - `"switches to a grid of large tiles and remembers it"`: go to Gallery (existing `toGallery` helper); click `Show as grid`; `ul.items` has class `grid`; `photo1.jpg` button (by aria-label) visible, its `li` has no visible text `photo1.jpg` (`toHaveText("")` on `.name` or `.name` hidden); its img `src` ends `?s=large`; `doc.pdf` tile shows text `doc.pdf`; `clip.mp4` li has class `video`; reload → still `grid`; `Show as list` → no `grid` class, photo img `src` has no `?s=`.
  - `"a stored unknown view falls back to the list"`: `boot` with init `localStorage.setItem("view","bogus")` → `ul.items` has no `grid` class, button `Show as grid` visible.
  - `"select mode works on tiles"`: grid, `Select`, check `photo1.jpg`'s checkbox → `Delete (1)`, no viewer dialog open.
- [ ] **Step 2:** `npx playwright test e2e/v2.spec.ts -g "grid view"` → FAIL (no "Show as grid" button).
- [ ] **Step 3: Implement.** Move the loop body of `renderBrowser` into `renderItem`. Header button before Select toggles `viewMode`, saves it, calls `renderBrowser()`. Name span gets the `small` meta only in list view (subtitle overrides meta when given). CSS: `.items.grid { display: grid; … }`, tile `li` as a column with a square `.icon` (`aspect-ratio: 1; width: 100%`), `.media .name { display: none }`, `.video .icon::after { content: "▶"; … }`, checkbox and `.more` absolutely positioned in the tile corners.
- [ ] **Step 4:** run Step 2 again → PASS; `npx playwright test` → all pass (list view is the default, so existing tests are unchanged).
- [ ] **Step 5:** README line; commit `feat: grid view for the folder screen`.

### Task 2: Folder previews

**Files:**
- Create: `src/folderPreview.ts`, `src/folderPreview.test.ts`
- Modify: `src/graph.ts` (new `listNewest`), `src/graph.test.ts`
- Modify: `src/main.ts` (`renderItem` folder icon, one IntersectionObserver)
- Modify: `e2e/fakeOneDrive.ts`: `Node.modified?: string` (dto uses it, default `"2026-11-01T10:00:00Z"`); a `GET …/children` with `$orderby` sorts by `modified` desc and slices to `$top` (only then: the walk's `$top=200` must not cut Beta's 205 test folders, the fake has no paging); count such requests in `state.previewCalls[folderName]` instead of `listCalls`; `state.failPreview` → 400 `invalidRequest`
- Modify: `README.md` (feature list: folders show their newest photo)
- Test: `e2e/v2.spec.ts` (describe "folder previews")

**Interfaces:**
- Consumes: `renderItem`, `.icon` span from Task 1; `viewKind` from `src/viewer.ts`.
- Produces:
  - `graph.listNewest(driveId: string, id: string): Promise<DriveItem[]>` — one GET of the Global Constraints preview request, returns `value`.
  - `type Thumb = NonNullable<DriveItem["thumbnails"]>[number]`
  - `pickPreview(items: DriveItem[]): Thumb | null` — first item with `viewKind` `image` or `video` and a `thumbnails[0]`.
  - `previewFor(list: (driveId: string, id: string) => Promise<DriveItem[]>, driveId: string, folder: DriveItem, now?: number): Promise<Thumb | null>` — cache per Global Constraints; caches failures as null too (for the TTL).

- [ ] **Step 1: Failing unit tests** `src/folderPreview.test.ts`:
  - `pickPreview`: skips folder, pdf and a jpg without thumbnails, returns the first mp4/jpg with thumbnails; `[]` → null.
  - `previewFor`: second call same folder → list called once; `now + 50*60_000` → called again; changed `lastModifiedDateTime` → called again; `childCount: 0` → null, list not called; list rejects → null.
  - `graph.test.ts` "listNewest asks for the newest 20 with thumbnails": URL is `${G}/drives/d/items/f/children?$orderby=lastModifiedDateTime desc&$top=20&$expand=thumbnails` (match the encoding `listChildren` uses), one call even when the reply has `@odata.nextLink`.
- [ ] **Step 2:** `npx vitest run src/folderPreview.test.ts src/graph.test.ts` → FAIL.
- [ ] **Step 3:** implement `listNewest` and `src/folderPreview.ts`.
- [ ] **Step 4:** Step 2 command → PASS.
- [ ] **Step 5: Failing e2e** `test.describe("folder previews")`:
  - `"a folder shows its newest photo or video"`: set `modified` of `photo2.png` newer than the others (via the returned `nodes`) before opening; open Alpha → `Gallery` li img `src` contains photo2's id.
  - `"a folder without photos keeps the folder icon and an empty folder asks nothing"`: `drive.add("Empty", rootId, true)`; at root, `Alpha` li has no img and shows 📁; `previewCalls["Empty"]` stays undefined (`expect.poll` after rows render).
  - `"a refused preview request keeps the folder icon quietly"`: `state.failPreview = true`; open Alpha → `Gallery` shows 📁, `#toast` hidden.
  - Rename existing `"shows thumbnails for files, not for folders"` to `"…, and for folders only from photos inside"` (assertions still hold: Alpha has no direct media).
- [ ] **Step 6:** `npx playwright test -g "folder previews|thumbnails"` → FAIL.
- [ ] **Step 7:** in `renderItem`, a folder's `.icon` is observed by one module-level `IntersectionObserver` (`disconnect()` at the start of each list redraw, so rows that never scrolled into view don't pile up); when visible, unobserve and `previewFor(graph.listNewest, …)`; a thumb → `img` (`small` / `large` per view, `onerror` → 📁).
- [ ] **Step 8:** Step 6 command → PASS; `npm test && npx playwright test` → all pass.
- [ ] **Step 9:** README line; commit `feat: folders show their newest photo or video`.

### Task 3: Folder search over the whole tree

**Files:**
- Create: `src/search.ts`, `src/search.test.ts`
- Modify: `src/graph.ts` (`listChildren` gets an optional `query` parameter), `src/graph.test.ts`
- Modify: `src/main.ts` (search field, results, `forgetListings()` replacing the four `cache.clear()` calls, `goDown` pushing one step per level, `refresh` not redrawing while a query is active)
- Modify: `e2e/fakeOneDrive.ts`: requests with `$select` count in `state.walkCalls[folderName]` instead of `listCalls`; `state.failWalk: string` folder name → 500 for its walk request
- Modify: `README.md` (Navigating: search on the link's top folder)
- Test: `e2e/v2.spec.ts` (describe "folder search")

**Interfaces:**
- Consumes: `renderItem(item, subtitle)` (Task 1), `goDown` and `refresh` in `main.ts`, `Crumb` type in `main.ts` (pass `{ id: string; name: string }`).
- Produces:
  - `graph.listChildren(driveId: string, id: string, query = "$top=200&$expand=thumbnails"): Promise<DriveItem[]>`
  - `matches(name: string, query: string): boolean`
  - `type FolderHit = { item: DriveItem; crumbs: { id: string; name: string }[] }` (crumbs from the root to the folder itself)
  - `filterHits(hits: FolderHit[], query: string, limit = 200): { shown: FolderHit[]; total: number }` — sorted by name like `sortItems` (numeric `localeCompare`).
  - `createTree(list: (id: string) => Promise<DriveItem[]>, root: { id: string; name: string }): Tree` with `type Tree = { hits: FolderHit[]; done: boolean; error: unknown; run(onChange: () => void): Promise<void> }` — `run` walks the pending folders breadth-first, ≤4 in flight, keeps only `folder` items, calls `onChange` after each listing; a failed folder goes back to pending and `error` is set; calling `run` again resumes only the pending ones. A second `run` while one is running returns the running promise.

- [ ] **Step 1: Failing unit tests** `src/search.test.ts`:
  - `matches`: `("Über Reise", "uber")` true; decomposed `"U\u0308ber"` with `"über"` true; `("Trip 2024", "2024 trip")` true; `("Trip", "trip x")` false; `("axb", "a.b")` false; `("a(b", "a(")` true.
  - `filterHits`: three hits `x10, x9, y` with `"x"` → `[x9, x10]`, total 2; 205 matches → 200 shown, total 205.
  - `createTree`: a 3-level fake tree → hits are all folders (no files) with correct crumbs; a list fn counting concurrency never exceeds 4 on a root with 10 subfolders; list rejects once for one folder → `run` resolves with `error` set and the other hits present, second `run` lists only that folder and ends `done` with `error` cleared.
  - `graph.test.ts` "listChildren takes a custom query": URL ends with `children?$top=200&$select=id,name,folder,lastModifiedDateTime`.
- [ ] **Step 2:** `npx vitest run src/search.test.ts src/graph.test.ts` → FAIL.
- [ ] **Step 3:** implement `src/search.ts` and the `listChildren` parameter.
- [ ] **Step 4:** Step 2 command → PASS.
- [ ] **Step 5: Failing e2e** `test.describe("folder search")` (fake tree: Alpha › Inner, Gallery, Many › Deep; Beta):
  - `"filters folders across the whole tree while typing"`: root shows `Search folders`; fill `"inn"` → the list's only item is `Inner` with text `Alpha › Inner`, `readme.txt` and `Beta` hidden; fill `"DEEP"` → `Deep`; fill `""` → `readme.txt` back; inside Alpha no `Search folders`.
  - `"matches without accents and in any word order"`: `drive.add("Über", beta.id, true)`, `drive.add("Trip 2024", beta.id, true)` before boot's link add; `"uber"` → `Über`; `"2024 trip"` → `Trip 2024`; `"zzz"` → `No folders match`.
  - `"a result opens with its path and Back walks up to the kept results"`: `"deep"`, tap `Deep` → crumbs `Friend's folder › Alpha › Many › Deep`; Back → crumbs end `Many`; Back → `Alpha`; Back → root, field value `deep`, `Deep` listed.
  - `"loads the tree once and hides actions while searching"`: fill `"a"` → no `Select` button, no `Actions for` buttons; clear and fill again → `walkCalls` unchanged.
  - `"shows progress, a partial failure and Retry"`: `state.failWalk = "Many"`; fill `"e"` → `Couldn't load all folders` visible and `Inner` listed, `Deep` not; `state.failWalk = ""`; `Retry` → `Deep` listed, message gone. Progress: with `state.delayMs = 300`, `Loading folders…` is visible before results end.
  - `"shows at most 200 results"`: 205 folders `x000…x204` under Beta → fill `"x"` → 200 items, `Showing 200 of 205 — type more to narrow`.
  - `"a rename reloads the tree"`: query `"inner"` kept; go to Alpha, rename `Inner` → `Innen` (⋯ → Rename); Back to root → field `inner` shows `No folders match`; fill `"innen"` → `Innen`.
  - `"typing is not interrupted by the background check"`: open Alpha, then rename root's `readme.txt` in the fake (`nodes`) so the background answer differs, set `state.delayMs = 500`, Back to root (cached, quiet check runs); focus the field and type `"inn"` right away; once `listCalls["Friend's folder"]` went up, the field is still focused (`toBeFocused`) with value `inn`.
  - `"results from another link never show up"`: `state.slowFolder = "Alpha"`, focus search on EDIT_LINK, then Links → OTHER_LINK (Beta root), fill `"inner"` → `No folders match` after loading is done.
- [ ] **Step 6:** `npx playwright test -g "folder search"` → FAIL.
- [ ] **Step 7: Implement in `main.ts`:**
  - `trees = new Map<string, Tree>()` and `queries = new Map<string, string>()` keyed by share id; `forgetListings()` = `cache.clear(); trees.clear();` at the four `cache.clear()` sites.
  - Top folder renders the field above the list (value from `queries`). `focus`, or render with a kept non-empty query, starts `tree.run(update)` with `list = (id) => graph.listChildren(driveId, id, "$top=200&$select=id,name,folder,lastModifiedDateTime")`; `update` does nothing unless `trees.get(shareId) === tree` and the screen is still that share's top folder.
  - `input` stores the query and replaces only the list's children and the status line (the field keeps focus): non-empty trimmed query → `filterHits` rows via `renderItem(hit.item, subtitle)` plus status; empty → the normal rows.
  - `goDown(crumbs)` pushes one `folderState` per level beyond the current `path` (existing callers go one level, unchanged), so a deep result gets one Back step per level.
  - `refresh` stores the new `items` and the cache but skips `renderBrowser()` while the share's kept query is non-empty: results come from the tree, and a redraw would replace the focused field and close the iPhone keyboard.
- [ ] **Step 8:** Step 6 command → PASS.
- [ ] **Step 9:** `npm test && npm run build && npx playwright test` → all pass, no type errors.
- [ ] **Step 10:** README line; commit `feat: search folder names across the shared tree`.
