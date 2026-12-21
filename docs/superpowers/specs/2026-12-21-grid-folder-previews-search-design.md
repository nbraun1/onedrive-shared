# Grid view, folder previews, folder search — design

## Why
The main use is browsing a shared photo folder on the iPhone. Today every row is a 40 px thumbnail with a name, every folder is 📁, and a folder deep in the tree is only reachable by tapping through each level.

## Goals
1. **View switch.** A header button toggles the folder screen between
   - **List** (today): small thumbnail + name + size/date line.
   - **Grid**: large square tiles. Photos and videos show only the picture (no name). Folders and other files show their picture or icon with the name under it, so they can still be told apart.
   The choice is remembered on this device (`localStorage`) and applies to every folder of every link.
2. **Folder preview.** A folder shows the thumbnail of the newest photo or video *directly inside it* (newest = `lastModifiedDateTime`; OneDrive cannot sort by taken date). No photo or video directly inside → 📁. Subfolders are not searched (user's choice).
3. **Folder search over the whole tree.** A search field on the link's top folder. It searches the names of all folders anywhere under the link. While the field has text, the list shows only matching folders (with their path as the subtitle); clearing it brings the normal list back. Tapping a result opens that folder.

## Non-goals
- Searching file names or file contents.
- Folder previews from subfolders, mosaics, or OneDrive's own folder thumbnail.
- Seeing folders that *other people* created after the search list was loaded, before the app is reloaded.
- Sorting or grouping by date.

## Constraints
- Only the Graph calls the app makes now, plus `$orderby`/`$top`/`$select` on `children`. No server, no new dependency.
- Personal OneDrive, a folder shared from someone else's drive (`/drives/{driveId}/items/{id}`).
- Fake OneDrive in `e2e/fakeOneDrive.ts` must learn what the real one is asked (`$orderby`, `$top`, per-node `lastModifiedDateTime`).

## Approaches
**Search** (picked A):
- **A. Load the folder tree once, filter on the device (picked).** First focus of the field walks every folder under the link with the existing children call (folders only kept: id, name, path). Typing filters instantly. Works for any shared folder. Cost: one request per folder the first time, results appear while it loads.
- B. Graph `search(q=)` on the link's folder: one request per pause in typing, but community reports say it often finds nothing in folders shared from another drive, which is this app's case, and results need extra calls to get their path. Rejected.
- C. B with A as fallback: most code, and an empty B result can't be told apart from "search doesn't work here". Rejected.

**Folder preview** (one sensible way): per folder row that scrolls into view, one `children?$orderby=lastModifiedDateTime desc&$top=…&$expand=thumbnails` request; first image/video with a thumbnail wins; cached for the session. Batching many folders into one `$batch` call: fewer round trips, more code than it is worth. Rejected.

**View switch** (one sensible way): a class on the list + CSS grid; tiles use the `large` thumbnail OneDrive already returns in every listing (`$expand=thumbnails`), so no extra request.

## Decided behaviour
### View switch
- Button in the folder screen header, labelled "Grid" in list view and "List" in grid view (`aria-label` "Show as grid" / "Show as list"). Links screen unchanged.
- Grid: about 3 columns on a phone (`repeat(auto-fill, minmax(110px, 1fr))`), square tiles, `object-fit: cover`, lazy images. Thumbnail failing to load → icon, as today.
- Videos get a small ▶ mark on the tile so they differ from photos.
- Select mode works in grid (checkbox over the tile corner). The ⋯ actions button is a small overlay in the other corner.
- Each tile/row keeps `aria-label` = item name, so screen readers and e2e locators work in both views.

### Folder preview
- Skip the request when `folder.childCount` is 0.
- Loaded when the folder's row/tile scrolls into view (IntersectionObserver), not for all folders at once.
- Cache in memory keyed by `driveId:folderId:lastModifiedDateTime`, so a changed folder is asked again.
- A failed request (network, 400 because `$orderby` is refused, 429 after the existing retries) → 📁, no toast: one bad folder must not spam errors.
- List view uses the `small` thumbnail, grid the `large` one.

### Search
- Shown only on the link's top folder (the "root directory" of each saved link); searches that link's whole tree. View-only links too.
- Matching: every word typed (split on whitespace) must appear in the folder name, case-insensitive and accent-insensitive (`normalize("NFD")`, strip combining marks, `toLowerCase`), so "uber" finds "Über". Leading/trailing spaces ignored; only whitespace = empty query.
- Results: folder rows (in the current view mode), subtitle = path from the link root (e.g. `2024 › Trip`), sorted like the normal list. At most 200 shown, with "Showing 200 of N — type more to narrow" below.
- While loading: "Loading folders… (N so far)" under the field, results update as folders arrive. No match yet and still loading → that loading line; no match and done → "No folders match".
- Tapping a result opens it with the full crumb path from the root, so Back goes up level by level, ending at the top folder with the query and results still there (query kept in memory for the link).
- Loading: walks breadth-first, at most 4 requests in flight. Folder listings fetched with `$select=id,name,folder` (no thumbnails) to keep them small.
- Loaded tree kept in memory per link for the session. Cleared together with the existing folder cache (`cache.clear()` after the app itself creates, renames, moves or deletes something) and on reload.
- A failure partway: keep what was loaded, show "Couldn't load all folders: <error>" with a Retry button that resumes the folders still missing. Switching link or leaving the top folder doesn't cancel loading, but results from an old link are dropped.

### Calls made after the builder check (author's calls, not the user's)
- Search results get folder previews like any folder row: the walk selects `id,name,folder,lastModifiedDateTime`, so the preview cache key works for them.
- Search results only open. While a query is active, Select and ⋯ are hidden and the footer (New folder, Upload) stays as is. So no action can clear the tree mid-search.
- Preview cache entries expire after 50 minutes (thumbnail URLs live about an hour, as `LISTING_URL_TTL` assumes for download URLs); a stale entry is fetched again when its row scrolls into view.
- If the tree was cleared and the top folder renders with a query still kept, the walk restarts at once (no focus needed). A generation counter (like `refreshSeq`) drops answers from an older walk or another link.
- No cap on tree size: progress is shown and the existing `send()` retries 429/503. A walk failing partway is the Retry case above.
- `$orderby=lastModifiedDateTime` on `children` is documented for OneDrive but not yet tried on a folder shared from another drive. Build with the 📁 fallback and check it on the iPhone after deploy. If OneDrive refuses it there, every folder shows 📁. The fix would then be to drop `$orderby` and pick the newest from an unordered `$top` page, which is a weaker "newest".

## Edge cases to cover in tests
- Grid/list choice survives reload; unknown stored value → list.
- Folder with no media, with only subfolders, empty (no request), failing preview request, thumbnail image failing.
- Newest wins: two photos with different `lastModifiedDateTime`.
- Search: empty/whitespace query, umlauts and case, multi-word, no match, >200 matches, failure partway + Retry, typing before loading is done, result → Back keeps query, deep result crumbs.

## Left to the builder
- Exact `$top` for the preview request (shortcut: only the newest N items are checked; a folder whose newest N are all non-media shows 📁).
- Exact grid CSS, button placement, debounce (none needed: filtering is local).
- Module split (e.g. a small `search.ts` for matching and the tree walk, with unit tests).
