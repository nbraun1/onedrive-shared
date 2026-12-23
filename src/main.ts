import "./style.css";
import { getToken, hasTestToken, initAuth, signIn, signOut } from "./auth";
import { createGraph, errorText, GraphError, type DriveItem } from "./graph";
import { canMoveInto } from "./moveRules";
import { validateName, validateShareLink } from "./shareLink";
import { uploadMany } from "./upload";
import { dialog, h } from "./dom";
import { addShare, loadShares, moveShare, removeShare, renameShare, saveShares, validateLabel, type SavedShare } from "./shares";
import { loadVideoPrefs, openViewer, saveVideoPrefs, viewKind, type Star, type VideoPrefs } from "./viewer";
import { canFavorite, isFavorite, loadFavorites, toggleFavorite, type Favorite } from "./favorites";
import { previewFor } from "./folderPreview";
import { createTree, filterHits, type FolderHit, type Tree } from "./search";
import { createPasskey, isDue, loadLock, lockAvailable, saveLock, verifyPasskey } from "./lock";

type Crumb = { id: string; name: string };

const app = document.getElementById("app")!;
const graph = createGraph(getToken);
let shares = loadShares();
let favorites = loadFavorites();
let share: SavedShare | null = null; // the link being browsed
let path: Crumb[] = [];
let items: DriveItem[] = [];
let selected: Set<string> | null = null; // null = not in select mode
let status: "loading" | "failed" | "ready" = "loading";
let busy = false; // a batch move/delete is running
let listedAt = 0; // when `items` was fetched; download URLs in it expire
let viewMode: "list" | "grid" = localStorage.getItem("view") === "grid" ? "grid" : "list";
// Folders already seen, shown at once when going back and then checked in the background.
const cache = new Map<string, { items: DriveItem[]; listedAt: number }>();
const cacheKey = (folderId: string) => `${share!.driveId}:${folderId}`;
const signature = (list: DriveItem[]) =>
  JSON.stringify(list.map((i) => [i.id, i.name, i.size, i.lastModifiedDateTime, i.folder?.childCount]));

// Folder search, per link: the loaded folder tree and the text typed on its top folder.
const trees = new Map<string, Tree>();
const queries = new Map<string, string>();
const WALK_QUERY = "$top=200&$select=id,name,folder,lastModifiedDateTime";
/** The search text in effect: only on a link's top folder. */
const query = () => (share && path.length === 1 ? (queries.get(share.id) ?? "").trim() : "");
let fillResults: (() => void) | null = null; // redraws the list of the top folder on screen, if any

// What OneDrive said about each favorite, null = no longer there. Kept as long as the addresses in it live.
const favoriteItems = new Map<string, { item: DriveItem; crumbs: Crumb[] } | null>();
const parents = new Map<string, Promise<DriveItem>>(); // the folders above them, each asked for once
const FAVORITES_TTL = 50 * 60_000;
let favoritesAt = 0;

function forgetFavorites() {
  favoriteItems.clear();
  parents.clear();
}
function forgetListings() {
  cache.clear(); // something changed in OneDrive: no cached folder may hide it
  forgetFavorites();
  trees.clear();
}

// Kept across re-renders so upload failures stay visible after the list refreshes.
const uploads = h("section", { className: "uploads", "aria-label": "Uploads", role: "region" });

let toastTimer: number | undefined;
function toast(message: string) {
  const el = document.getElementById("toast")!;
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), 6000);
}

const current = () => path[path.length - 1];
const isFolder = (i: DriveItem) => !!i.folder;
const sortItems = (list: DriveItem[]) =>
  list.sort((a, b) => Number(isFolder(b)) - Number(isFolder(a)) || a.name.localeCompare(b.name, undefined, { numeric: true }));

function formatSize(bytes = 0) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) (bytes /= 1024), i++;
  return `${i ? bytes.toFixed(1) : bytes} ${units[i]}`;
}

// The installed iPhone app cannot pick folders; only the website offers it.
function canUploadFolder() {
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  return !standalone && !/iPhone|iPad|iPod/.test(navigator.userAgent) && "webkitdirectory" in document.createElement("input");
}

/* ---------- dialogs ---------- */

function askName(title: string, initial = "", validate: (name: string) => string | null = validateName): Promise<string | null> {
  return new Promise((resolve) => {
    const input = h("input", { type: "text", value: initial, "aria-label": "Name", autocomplete: "off" });
    const error = h("p", { className: "error", role: "alert" });
    const form = h(
      "form",
      { method: "dialog" },
      h("h2", {}, title),
      input,
      error,
      h("div", { className: "buttons" }, h("button", { type: "button", value: "cancel" }, "Cancel"), h("button", { type: "submit", className: "primary" }, "Save")),
    );
    const d = dialog(form);
    let result: string | null = null;
    form.querySelector<HTMLButtonElement>("[value=cancel]")!.onclick = () => d.close();
    form.onsubmit = (e) => {
      const problem = validate(input.value);
      if (problem) {
        e.preventDefault();
        error.textContent = problem;
        return;
      }
      result = input.value.trim();
    };
    d.addEventListener("close", () => resolve(result));
    const dot = initial.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : initial.length);
  });
}

function confirmDelete(text: string, action = "Delete"): Promise<boolean> {
  return new Promise((resolve) => {
    let ok = false;
    const d = dialog(
      h("p", {}, text),
      h(
        "div",
        { className: "buttons" },
        h("button", { onclick: () => d.close() }, "Cancel"),
        h("button", { className: "danger", onclick: () => ((ok = true), d.close()) }, action),
      ),
    );
    d.addEventListener("close", () => resolve(ok));
  });
}

/** The favorite this item of the folder on screen is, or would be. */
const favoriteOf = (item: DriveItem): Favorite => ({ driveId: share!.driveId, crumbs: path, item });
function star(f: Favorite) {
  favorites = toggleFavorite(f);
  renderBrowser();
}

function actionSheet(item: DriveItem) {
  const fav = favoriteOf(item);
  const act = (label: string, fn: () => void, cls = "") =>
    h("button", { className: cls, onclick: () => (d.close(), fn()) }, label);
  const d = dialog(
    h("h2", {}, item.name),
    h(
      "div",
      { className: "sheet" },
      canFavorite(item) && act(isFavorite(favorites, fav) ? "Remove from favorites" : "Add to favorites", () => star(fav)),
      share!.canEdit && act("Rename", () => rename(item)),
      share!.canEdit && act("Move", () => move([item])),
      share!.canEdit && act("Delete", () => remove([item]), "danger"),
      h("button", { onclick: () => d.close() }, "Cancel"),
    ),
  );
}

/** Folder picker over the shared tree; resolves with the target folder id or null. */
function pickFolder(moving: DriveItem[]): Promise<string | null> {
  const ids = new Set(moving.map((i) => i.id));
  const from = current().id;
  return new Promise((resolve) => {
    let result: string | null = null;
    let at: Crumb[] = [path[0]];
    const body = h("div", { className: "picker" });
    const d = dialog(h("h2", {}, "Move to"), body);
    d.addEventListener("close", () => resolve(result));

    async function show() {
      const here = at[at.length - 1];
      const moveHere = h(
        "button",
        { className: "primary", disabled: !canMoveInto(here.id, at.slice(0, -1).map((c) => c.id), ids, from), onclick: () => ((result = here.id), d.close()) },
        "Move here",
      );
      const list = h("ul", { "aria-label": "Folders" });
      body.replaceChildren(
        h("nav", { className: "crumbs" }, ...at.map((c, i) => h("button", { onclick: () => ((at = at.slice(0, i + 1)), show()) }, c.name))),
        list,
        h("div", { className: "buttons" }, h("button", { onclick: () => d.close() }, "Cancel"), moveHere),
      );
      try {
        const folders = sortItems((await graph.listChildren(share!.driveId, here.id)).filter(isFolder));
        if (!folders.length) list.append(h("li", { className: "empty" }, "No subfolders"));
        for (const f of folders)
          list.append(
            h("li", {}, h("button", { "aria-label": f.name, disabled: ids.has(f.id), onclick: () => (at.push({ id: f.id, name: f.name }), show()) }, `📁 ${f.name}`)),
          );
      } catch (e) {
        list.append(h("li", { className: "error" }, errorText(e)));
      }
    }
    show();
  });
}

/* ---------- actions ---------- */

async function rename(item: DriveItem) {
  const name = await askName("Rename", item.name);
  if (!name || name === item.name) return;
  try {
    await graph.renameItem(share!.driveId, item.id, name);
  } catch (e) {
    toast(errorText(e, name));
  }
  forgetListings();
  await refresh();
}

async function newFolder() {
  const name = await askName("New folder");
  if (!name) return;
  try {
    await graph.createFolder(share!.driveId, current().id, name);
  } catch (e) {
    toast(errorText(e, name));
  }
  forgetListings();
  await refresh();
}

/** Runs op on each item; one failure does not stop the rest. */
async function each(list: DriveItem[], op: (i: DriveItem) => Promise<unknown>) {
  const failed: string[] = [];
  busy = true;
  renderBrowser();
  for (const i of list) {
    try {
      await op(i);
    } catch (e) {
      failed.push(`${i.name}: ${errorText(e, i.name)}`);
    }
  }
  if (failed.length) toast(`Failed: ${failed.join("; ")}`);
  busy = false;
  selected = null;
  forgetListings();
  await refresh();
}

async function remove(list: DriveItem[]) {
  const text = list.length === 1 ? `Delete '${list[0].name}'${isFolder(list[0]) ? " and everything in it" : ""}?` : `Delete ${list.length} items?`;
  const { driveId } = share!; // the folder may be left while this runs
  if (await confirmDelete(text)) await each(list, (i) => graph.deleteItem(driveId, i.id));
}

async function move(list: DriveItem[]) {
  const { driveId } = share!;
  const target = await pickFolder(list);
  if (target) await each(list, (i) => graph.moveItem(driveId, i.id, target));
}

async function upload(files: File[]) {
  if (!files.length) return;
  const bars = new Map(files.map((f) => [f, h("progress", { max: 1, value: 0 })]));
  uploads.replaceChildren(...files.map((f) => h("div", { className: "upload" }, h("span", {}, f.webkitRelativePath || f.name), bars.get(f)!)));
  const failures = await uploadMany(graph, share!.driveId, current().id, files, (f, x) => (bars.get(f)!.value = x));
  uploads.replaceChildren(...failures.map((f) => h("p", { className: "error" }, `${f.file.webkitRelativePath || f.file.name}: ${f.error}`)));
  forgetListings();
  await refresh();
}

/* ---------- screens ---------- */

/** quiet: a cached list is already on screen, so only re-render if OneDrive's answer differs. */
let refreshSeq = 0;
async function refresh(quiet = false) {
  if (!share) return; // left for the Links or Favorites screen while an upload or a batch ran
  const folder = current();
  const my = ++refreshSeq;
  try {
    const list = sortItems(await graph.listChildren(share!.driveId, folder.id));
    if (my !== refreshSeq || !share) return; // a newer refresh, another folder or another screen took over while this loaded
    const same = quiet && signature(list) === signature(items);
    items = list;
    listedAt = Date.now();
    status = "ready";
    cache.set(cacheKey(folder.id), { items, listedAt });
    if (same) return; // keep the DOM: no thumbnail flicker, scroll stays
    if (query()) return fillResults?.(); // only the results: a full redraw would take the focus from the search field
  } catch (e) {
    if (my !== refreshSeq || !share) return;
    if (quiet) return toast(errorText(e)); // keep showing the cached list
    status = "failed";
    toast(errorText(e));
  }
  renderBrowser();
}

function menu() {
  const d = dialog(
    h(
      "div",
      { className: "sheet" },
      h("button", { onclick: () => (d.close(), goLinks()) }, "Links"),
      h("button", { onclick: () => (d.close(), showFavorites()) }, "Favorites"),
      h("button", { onclick: () => (d.close(), lockSettings()) }, "App lock"),
      h("button", { onclick: () => (d.close(), videoSettings()) }, "Videos"),
      h("button", { onclick: async () => (d.close(), await signOut(), goLinks()) }, "Sign out"),
      h("button", { onclick: () => d.close() }, "Cancel"),
    ),
  );
}

/** Opens a folder of a link; `below` leads from the link's folder to it. */
function openShare(s: SavedShare, below: Crumb[] = []) {
  share = s;
  localStorage.setItem("lastShare", s.id);
  path = [];
  return goDown([{ id: s.itemId, name: s.label }, ...below]);
}

/* ---------- history: every folder level and an open viewer is one entry, so Back means "up one level" ---------- */

type Nav = { app: 1; screen: "guard" | "links" | "folder" | "favorites"; shareId?: string; path?: Crumb[]; viewer?: boolean; n?: number }; // n: Back steps down to the Links screen
const folderState = (p: Crumb[]): Nav => ({ app: 1, screen: "folder", shareId: share!.id, path: p });
const stepsToLinks = () => (history.state as Nav | null)?.n ?? path.length; // steps saved by an older version have no n
const push = (st: Nav) => history.pushState({ ...st, n: stepsToLinks() + 1 }, "");

/** Opens `crumbs`, one Back step per level below the current folder. */
function goDown(crumbs: Crumb[]) {
  for (let i = path.length + 1; i <= crumbs.length; i++) push(folderState(crumbs.slice(0, i)));
  const opened = open(crumbs);
  scrollTo(0, 0); // a newly opened folder starts at the top; Back restores the old position
  return opened;
}

/** Up `levels` steps; popstate renders the result. */
function goUp(levels: number) {
  if (levels > 0) history.go(-levels);
}
const goLinks = () => goUp(stepsToLinks());

function showState(st: Nav | null) {
  if (!st?.app || st.screen === "guard") {
    // Back reached the bottom of the app: stay instead of returning to the Microsoft sign-in pages.
    history.pushState({ app: 1, screen: "links", n: 0 } satisfies Nav, "");
    return renderLinks();
  }
  if (st.viewer && !document.querySelector("dialog.viewer[open]")) {
    // a viewer step without a viewer (reload, Forward after closing): step back onto its folder's own step
    st = { ...st, viewer: undefined };
    history.back();
  }
  if (st.screen === "links") return renderLinks();
  if (st.screen === "favorites") return renderFavorites();
  const s = shares.find((x) => x.id === st.shareId);
  if (!s || !st.path?.length) {
    history.replaceState({ app: 1, screen: "links", n: st.n } satisfies Nav, "");
    return renderLinks();
  }
  const same = share?.id === s.id && path.length === st.path.length && path.every((c, i) => c.id === st.path![i].id);
  share = s;
  if (!same || !app.querySelector("nav.crumbs")) open(st.path); // e.g. closing the viewer stays put
}

window.addEventListener("popstate", (e) => {
  document.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach((d) => d.close());
  showState(e.state as Nav | null);
});

function updateShares(list: SavedShare[]) {
  shares = list;
  saveShares(shares);
}

function linkActions(s: SavedShare) {
  const d = dialog(
    h("h2", {}, s.label),
    h(
      "div",
      { className: "sheet" },
      h("button", {
        onclick: async () => {
          d.close();
          const label = await askName("Rename link", s.label, (v) => (v.trim() ? validateLabel(v) : "Name must not be empty"));
          if (label) updateShares(renameShare(shares, s.id, label));
          renderLinks();
        },
      }, "Rename"),
      h("button", {
        className: "danger",
        onclick: async () => {
          d.close();
          const note = favorites.some((f) => linkOf(f) === s) ? " Its favorites are hidden until you add the link again." : "";
          if (await confirmDelete(`Remove '${s.label}'? Files in OneDrive are not affected.${note}`, "Remove")) updateShares(removeShare(shares, s.id));
          renderLinks();
        },
      }, "Remove"),
      h("button", { onclick: () => d.close() }, "Cancel"),
    ),
  );
}

async function open(crumbs: Crumb[]) {
  path = crumbs;
  selected = null;
  const hit = cache.get(cacheKey(current().id));
  if (hit) {
    items = hit.items;
    listedAt = hit.listedAt;
    status = "ready";
    renderBrowser();
    return refresh(true);
  }
  items = [];
  status = "loading";
  renderBrowser();
  await refresh();
}

function view(item: DriveItem) {
  const viewable = items.filter((i) => viewKind(i));
  if (!viewKind(item)) return void window.open(item.webUrl, "_blank", "noopener");
  const { driveId } = share!;
  // by id: a background check may have replaced the item objects behind the rows on screen
  const start = viewable.findIndex((i) => i.id === item.id);
  const hooks: Star = { has: (i) => isFavorite(favorites, favoriteOf(i)), toggle: (i) => star(favoriteOf(i)) };
  showViewer(folderState(path), () => openViewer(graph, () => driveId, viewable, start, listedAt, hooks));
}

/** Opens the viewer as one Back step above the screen `st`. */
function showViewer(st: Nav, open: () => HTMLDialogElement) {
  push({ ...st, viewer: true });
  const d = open();
  // Closed by Close/Esc: drop its history entry. Closed by Back: the entry is already gone.
  d.addEventListener("close", () => (history.state as Nav | null)?.viewer && history.back());
}

// A folder's preview picture is loaded once its row scrolls into view.
const previewLoads = new WeakMap<Element, () => void>();
const previewObserver = new IntersectionObserver((entries) => {
  for (const e of entries)
    if (e.isIntersecting) {
      previewObserver.unobserve(e.target);
      previewLoads.get(e.target)?.();
    }
});

/** One row (list view) or tile (grid view) of `item`; `more` is the button at its end. */
function itemRow(item: DriveItem, driveId: string, meta: string | false, open: (() => void) | null, more: HTMLElement | null, lead: HTMLElement | null = null) {
  const grid = viewMode === "grid";
  const kind = viewKind(item);
  const icon = h("span", { className: "icon" }, isFolder(item) ? "📁" : "📄");
  const thumb = item.thumbnails?.[0]?.[grid ? "large" : "small"]?.url;
  if (thumb) icon.replaceChildren(h("img", { src: thumb, alt: "", loading: "lazy", onerror: () => icon.replaceChildren("📄") }));
  if (isFolder(item) && open) {
    previewLoads.set(icon, async () => {
      const url = (await previewFor(graph.listNewest, driveId, item))?.[grid ? "large" : "small"]?.url;
      if (url) icon.replaceChildren(h("img", { src: url, alt: "", onerror: () => icon.replaceChildren("📁") }));
    });
    previewObserver.observe(icon);
  }
  const main = h("button", { className: "open", "aria-label": item.name, disabled: !open, onclick: open }, icon, h("span", { className: "name" }, item.name, meta !== false && h("small", {}, meta)));
  const media = kind === "image" || kind === "video";
  return h("li", { className: [media && "media", kind === "video" && "video"].filter(Boolean).join(" ") }, lead, main, more);
}

/** An item of the folder on screen; a search result shows its path and opens through it. */
function renderItem(item: DriveItem, hit?: FolderHit): HTMLLIElement {
  const meta = hit ? hit.crumbs.slice(1).map((c) => c.name).join(" › ") : `${isFolder(item) ? `${item.folder!.childCount ?? 0} items` : formatSize(item.size)} · ${new Date(item.lastModifiedDateTime ?? "").toLocaleDateString()}`;
  const sel = selected;
  const lead = sel
    ? h("input", {
        type: "checkbox",
        "aria-label": item.name,
        checked: sel.has(item.id),
        onchange: (e: Event) => ((e.target as HTMLInputElement).checked ? sel.add(item.id) : sel.delete(item.id), renderBrowser()),
      })
    : null;
  // a search result only opens
  const more = (share!.canEdit || canFavorite(item)) && !sel && !hit ? h("button", { className: "more", "aria-label": `Actions for ${item.name}`, onclick: () => actionSheet(item) }, "⋯") : null;
  const li = itemRow(
    item,
    share!.driveId,
    (viewMode === "list" || !!hit) && meta, // a result's path tells same-named folders apart
    () => (isFolder(item) ? goDown(hit?.crumbs ?? [...path, { id: item.id, name: item.name }]) : view(item)),
    more,
    lead,
  );
  if (canFavorite(item) && isFavorite(favorites, favoriteOf(item))) {
    li.classList.add("fav");
    li.querySelector(".open")!.setAttribute("aria-description", "Favorite"); // the ★ is drawn by the style sheet
  }
  return li;
}

const viewToggle = (redraw: () => void) =>
  h(
    "button",
    {
      "aria-label": viewMode === "grid" ? "Show as list" : "Show as grid",
      onclick: () => {
        viewMode = viewMode === "grid" ? "list" : "grid";
        localStorage.setItem("view", viewMode);
        redraw();
      },
    },
    viewMode === "grid" ? "List" : "Grid",
  );

function renderBrowser() {
  const edit = share!.canEdit;
  const crumbs = h(
    "nav",
    { className: "crumbs", "aria-label": "Path" },
    ...path.map((c, i) => h("button", { onclick: () => goUp(path.length - 1 - i) }, c.name)),
  );
  const list = h("ul", { className: viewMode === "grid" ? "items grid" : "items", "aria-label": "Items" });
  const note = h("div", { className: "search-note" });
  const s = share!;
  const selectButton = edit && h("button", { onclick: () => ((selected = selected ? null : new Set()), renderBrowser()) }, selected ? "Done" : "Select");

  let shownIds: string | null = null; // the results on screen: a walk step that finds nothing new leaves them, so a tap isn't lost
  /** Folder rows, or the search results while text is typed. */
  const fill = () => {
    const q = query();
    if (selectButton) selectButton.hidden = !!q;
    note.replaceChildren();
    if (!q) {
      shownIds = null;
      previewObserver.disconnect(); // rows of the last fill that never scrolled into view are gone
      list.replaceChildren(...items.map((i) => renderItem(i)));
      if (!items.length && status !== "failed")
        list.append(h("li", { className: "empty" }, status === "loading" ? "Loading…" : "This folder is empty"));
      return;
    }
    const tree = trees.get(s.id);
    if (!tree) return walk(); // e.g. a new folder or upload cleared it
    const { shown, total } = filterHits(tree.hits, q);
    const ids = JSON.stringify(shown.map((hit) => [hit.item.id, hit.item.name]));
    if (ids !== shownIds) {
      shownIds = ids;
      previewObserver.disconnect();
      list.replaceChildren(...shown.map((hit) => renderItem(hit.item, hit)));
    }
    const line = (text: string) => note.append(h("p", {}, text));
    if (!tree.done && !tree.error) line(`Loading folders… (${tree.hits.length} so far)`);
    if (tree.error) note.append(h("p", { className: "error" }, `Couldn't load all folders: ${errorText(tree.error)} `, h("button", { onclick: walk }, "Retry")));
    if (tree.done && !total) line("No folders match");
    if (total > shown.length) line(`Showing ${shown.length} of ${total} — type more to narrow`);
  };
  /** Loads the link's folder tree, or the part a failure left out. */
  const walk = () => {
    let tree = trees.get(s.id);
    if (!tree) trees.set(s.id, (tree = createTree((id) => graph.listChildren(s.driveId, id, WALK_QUERY), path[0])));
    const redraw = () => query() && fillResults?.(); // fill reads the tree of the link on screen, so an old tree or link shows nothing
    void tree.run(redraw);
    redraw();
  };

  const top = path.length === 1;
  fillResults = top ? fill : null;
  const searchField =
    top &&
    !selected &&
    h("input", {
      type: "search",
      "aria-label": "Search folders",
      placeholder: "Search folders",
      autocomplete: "off",
      value: queries.get(s.id) ?? "",
      onfocus: walk,
      oninput: (e: Event) => (queries.set(s.id, (e.target as HTMLInputElement).value), fill()),
    });
  fill();

  const filePicker = (label: string, folder: boolean) => {
    const input = h("input", { type: "file", multiple: true, hidden: true, onchange: () => upload([...(input.files ?? [])]) });
    if (folder) input.webkitdirectory = true;
    return h("label", { className: "button" }, label, input);
  };
  const chosen = items.filter((i) => selected?.has(i.id));
  const bar = !edit
    ? null
    : selected
      ? h(
          "footer",
          {},
          h("button", { disabled: busy || !chosen.length, onclick: () => move(chosen) }, `Move (${chosen.length})`),
          h("button", { className: "danger", disabled: busy || !chosen.length, onclick: () => remove(chosen) }, `Delete (${chosen.length})`),
        )
      : h(
          "footer",
          {},
          h("button", { onclick: newFolder }, "New folder"),
          filePicker("Upload files", false),
          canUploadFolder() && filePicker("Upload folder", true),
        );

  const typing = document.activeElement?.matches('input[type="search"]'); // tapped while the folder was still loading
  app.replaceChildren(
    h(
      "header",
      {},
      crumbs,
      viewToggle(renderBrowser),
      selectButton,
      h("button", { "aria-label": "Menu", onclick: menu }, "☰"),
    ),
    edit ? "" : h("p", { className: "banner" }, "View-only link: you can browse but not change anything."),
    searchField ? h("div", { className: "search" }, searchField, note) : "",
    list,
    uploads,
    bar ?? "",
  );
  if (typing && searchField) searchField.focus();
  crumbs.scrollLeft = crumbs.scrollWidth; // a long path shows its end: the folder you are in
}

/** Drag the handle up or down; on release the link moves to where its row's middle ended up. */
// shortcut: no auto-scroll while dragging, add it if the list grows beyond one screen
function dragToReorder(handle: HTMLElement, row: HTMLElement, list: HTMLElement, index: number) {
  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const mids = [...list.children].map((r) => {
      const b = r.getBoundingClientRect();
      return b.top + b.height / 2;
    });
    const startY = e.clientY;
    let to = index;
    row.classList.add("dragging");
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const dy = ev.clientY - startY;
      row.style.transform = `translateY(${dy}px)`;
      to = mids.filter((m, i) => i !== index && m < mids[index] + dy).length;
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      row.classList.remove("dragging");
      row.style.transform = "";
      // Re-render only on a real move, so the add-link form keeps what was typed.
      if (ev.type === "pointerup" && to !== index) {
        updateShares(moveShare(shares, index, to));
        renderLinks();
      }
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  });
}

/** For the screens that show no folder: late answers for one must find nothing to draw on. */
function leaveFolder() {
  share = null;
  path = [];
  previewObserver.disconnect();
}

/* ---------- favorites ---------- */

/** The saved link a favorite was marked through; without it the favorite is hidden. */
const linkOf = (f: Favorite) => shares.find((s) => s.driveId === f.driveId && s.itemId === f.crumbs[0].id);
const keyOf = (f: Favorite) => `${f.driveId}:${f.crumbs[0].id}:${f.item.id}`;

function showFavorites() {
  push({ app: 1, screen: "favorites" });
  renderFavorites();
  scrollTo(0, 0);
}

function renderFavorites() {
  leaveFolder();
  if (Date.now() - favoritesAt >= FAVORITES_TTL) {
    forgetFavorites();
    favoritesAt = Date.now();
  }
  const shown = favorites.filter(linkOf).map((f) => ({ f, name: (favoriteItems.get(keyOf(f)) ?? f).item.name }));
  shown.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const folders = shown.map((x) => x.f).filter((f) => f.item.folder);
  const media = shown.map((x) => x.f).filter((f) => !f.item.folder);
  const list = (label: string, empty: string, all: Favorite[]) => [
    h("h2", {}, label),
    h(
      "ul",
      { className: viewMode === "grid" ? "items grid" : "items", "aria-label": label },
      ...(all.length ? all.map((f) => favoriteRow(f, media)) : [h("li", { className: "empty" }, empty)]),
    ),
  ];
  app.replaceChildren(
    h("header", {}, h("button", { onclick: () => history.back() }, "Back"), h("h1", {}, "Favorites"), viewToggle(renderFavorites)),
    h("section", { className: "favorites" }, ...list("Folders", "No favorite folders yet", folders), ...list("Photos & videos", "No favorite photos or videos yet", media)),
  );
}

/** The folders from the link down to `f` as they are now, or the saved ones if OneDrive doesn't say or it left the link. */
async function pathOf(f: Favorite, item: DriveItem): Promise<Crumb[]> {
  const [root] = f.crumbs;
  const below: Crumb[] = [];
  try {
    for (let id = item.parentReference?.id; id; ) {
      if (id === root.id) return [root, ...below];
      const key = `${f.driveId}:${id}`;
      if (!parents.has(key)) parents.set(key, graph.getItem(f.driveId, id));
      const folder = await parents.get(key)!;
      below.unshift({ id, name: folder.name });
      id = folder.parentReference?.id;
    }
  } catch (e) {
    // 403 and 404: above what the link shares. Anything else may work the next time the screen opens.
    if (!(e instanceof GraphError && [403, 404].includes(e.status))) favoritesAt = 0;
  }
  return f.crumbs;
}

/** Makes `button` look and act like `fresh` but keeps the element: a new one would lose the focus or a press in progress. */
function takeOver(button: HTMLButtonElement, fresh: HTMLButtonElement) {
  for (const a of fresh.attributes) button.setAttribute(a.name, a.value);
  button.onclick = fresh.onclick;
  button.replaceChildren(...fresh.childNodes);
}

/** Shows what was saved at once; its current name, path and picture are asked for when the row scrolls into view. `li`: the row to redraw. */
function favoriteRow(f: Favorite, media: Favorite[], li = h("li")): HTMLLIElement {
  const known = favoriteItems.get(keyOf(f));
  const { item, crumbs }: { item: DriveItem; crumbs: Crumb[] } = known ?? f;
  const { name } = item;
  const on = isFavorite(favorites, f);
  const redraw = () => favoriteRow(f, media, li);
  const toggle = h("button", { className: "more", "aria-label": on ? `Remove ${name} from favorites` : `Add ${name} to favorites`, onclick: () => ((favorites = toggleFavorite(f)), redraw()) }, h("span", {}, on ? "★" : "☆"));
  const gone = known === null;
  const open = () => (isFolder(item) ? openShare(linkOf(f)!, [...crumbs.slice(1), { id: item.id, name }]) : viewFavorites(media, f));
  const from = [linkOf(f)!.label, ...crumbs.slice(1).map((c) => c.name)].join(" › ");
  const why = "No longer in OneDrive";
  const row = itemRow(gone ? { id: item.id, name, folder: item.folder } : item, f.driveId, gone ? why : from, gone ? null : open, toggle);
  if (gone) row.querySelector(".open")!.setAttribute("aria-description", why); // its label hides the text inside
  li.className = row.className;
  const old = li.querySelectorAll("button");
  if (old.length) row.querySelectorAll("button").forEach((b, i) => takeOver(old[i], b));
  else li.append(...row.childNodes);
  if (known === undefined) {
    previewLoads.set(li, async () => {
      try {
        const now = await graph.getItem(f.driveId, f.item.id);
        favoriteItems.set(keyOf(f), { item: now, crumbs: await pathOf(f, now) });
      } catch (e) {
        if (!(e instanceof GraphError && e.status === 404)) return; // offline or a server error: it may well still be there
        favoriteItems.set(keyOf(f), null);
      }
      if (li.isConnected) redraw();
    });
    previewObserver.observe(li);
  }
  return li;
}

/** The viewer over the photos and videos on the Favorites screen, which may come from several links. */
function viewFavorites(media: Favorite[], first: Favorite) {
  const there = media.filter((f) => favoriteItems.get(keyOf(f)) !== null);
  const from = new Map(there.map((f): [DriveItem, Favorite] => [(favoriteItems.get(keyOf(f)) ?? f).item, f]));
  const hooks: Star = { has: (i) => isFavorite(favorites, from.get(i)!), toggle: (i) => (favorites = toggleFavorite(from.get(i)!)) };
  showViewer({ app: 1, screen: "favorites" }, () => openViewer(graph, (i) => from.get(i)!.driveId, [...from.keys()], there.indexOf(first), favoritesAt, hooks));
}

function renderLinks() {
  leaveFolder();
  const list = h("ul", { className: "items", "aria-label": "Saved links" });
  shares.forEach((s, index) => {
    const handle = h("button", { className: "handle", "aria-label": `Reorder ${s.label}` }, "≡");
    const row = h(
      "li",
      {},
      handle,
      h("button", { className: "open", "aria-label": s.label, onclick: () => openShare(s) }, h("span", { className: "icon" }, "🔗"), h("span", { className: "name" }, s.label, h("small", {}, s.name))),
      h("button", { className: "more", "aria-label": `Actions for ${s.label}`, onclick: () => linkActions(s) }, "⋯"),
    );
    dragToReorder(handle, row, list, index);
    list.append(row);
  });
  if (!shares.length) list.append(h("li", { className: "empty" }, "No saved links yet"));

  const label = h("input", { type: "text", "aria-label": "Link name", placeholder: "Name (optional)", autocomplete: "off" });
  const input = h("input", { type: "url", "aria-label": "Share link", placeholder: "https://1drv.ms/f/…", autocomplete: "off" });
  const error = h("p", { className: "error", role: "alert" });
  const button = h("button", { type: "submit", className: "primary" }, "Add");
  const form = h(
    "form",
    { className: "add-link" },
    h("p", {}, "Add a OneDrive folder link someone shared with you (it contains /f/)."),
    label,
    input,
    error,
    button,
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    error.textContent = validateLabel(label.value) ?? validateShareLink(input.value) ?? "";
    if (error.textContent) return;
    button.disabled = true;
    try {
      const { item, canEdit } = await graph.resolveShare(input.value);
      const added = addShare(shares, { driveId: item.parentReference!.driveId!, itemId: item.id, name: item.name, canEdit }, label.value);
      updateShares(added.list);
      await openShare(added.share);
      if (added.existed) toast(`Already saved as '${added.share.label}'`);
    } catch (err) {
      error.textContent = errorText(err);
      button.disabled = false;
    }
  };
  app.replaceChildren(
    h(
      "header",
      {},
      h("h1", {}, "Links"),
      h("button", { onclick: () => lockSettings() }, "App lock"),
      h("button", { onclick: () => videoSettings() }, "Videos"),
      h("button", { onclick: async () => (await signOut(), renderLinks()) }, "Sign out"),
    ),
    h("button", { className: "open to-favorites", "aria-label": "Favorites", onclick: showFavorites }, h("span", { className: "icon" }, "★"), "Favorites"),
    list,
    form,
  );
}

const LOCK_CHOICES: [string, number | null][] = [
  ["Off", null],
  ["Immediately", 0],
  ["After 1 minute", 60_000],
  ["After 5 minutes", 300_000],
];

async function lockSettings() {
  const available = await lockAvailable();
  const current = loadLock();
  const choose = async (delay: number | null) => {
    const now = loadLock();
    if (delay === null) saveLock(null);
    else if (now) saveLock({ id: now.id, delay });
    else {
      try {
        saveLock({ id: await createPasskey(), delay });
        toast("App lock on");
      } catch {
        toast("App lock not turned on");
      }
    }
    d.close();
  };
  const d = dialog(
    h("h2", {}, "App lock"),
    h("p", {}, available ? "Lock with Face ID, fingerprint or the device passcode" : "This device can't lock the app"),
    h(
      "div",
      { className: "sheet", role: "radiogroup", "aria-label": "Lock" },
      ...LOCK_CHOICES.map(([label, delay]) =>
        h(
          "button",
          {
            role: "radio",
            "aria-checked": String((current?.delay ?? null) === delay),
            disabled: !available && delay !== null,
            onclick: () => choose(delay),
          },
          label,
        ),
      ),
    ),
    h("div", { className: "buttons" }, h("button", { onclick: () => d.close() }, "Cancel")),
  );
}

function videoSettings() {
  const prefs = loadVideoPrefs();
  const box = (key: keyof VideoPrefs, label: string) =>
    h("label", {}, h("input", { type: "checkbox", checked: prefs[key], onchange: (e: Event) => ((prefs[key] = (e.target as HTMLInputElement).checked), saveVideoPrefs(prefs)) }), label);
  const d = dialog(
    h("h2", {}, "Videos"),
    h("div", { className: "sheet" }, box("autoplay", "Play automatically"), box("loop", "Repeat"), box("fullscreen", "Full screen")),
    h("div", { className: "buttons" }, h("button", { onclick: () => d.close() }, "Done")),
  );
}

let lockDialog: HTMLDialogElement | null = null;

function showLock() {
  const lock = loadLock();
  if (!lock || lockDialog) return;
  const message = h("p", { className: "error", role: "alert" });
  let unlocked = false;
  const unlock = async () => {
    message.textContent = "";
    button.disabled = true; // a second tap would start a second, rejected prompt
    const ok = await verifyPasskey(lock.id);
    button.disabled = false;
    if (!ok) return void (message.textContent = "Not unlocked. Try again.");
    localStorage.removeItem("lockHiddenAt");
    unlocked = true;
    lockDialog?.close();
  };
  const reset = async () => {
    if (!(await confirmDelete("Sign out and remove saved links, favorites and the app lock?", "Sign out"))) return;
    localStorage.clear();
    await signOut();
    location.reload();
  };
  const button = h("button", { className: "primary", onclick: unlock }, "Unlock");
  lockDialog = dialog(h("h1", {}, "Locked"), message, h("div", { className: "sheet" }, button, h("button", { onclick: reset }, "Sign out")));
  lockDialog.className = "lock";
  lockDialog.addEventListener("cancel", (e) => e.preventDefault()); // Escape must not unlock
  // Browsers may let a repeated Escape close it anyway: reopen unless unlocked.
  lockDialog.addEventListener("close", () => ((lockDialog = null), unlocked || showLock()));
}

// No recorded leave time locks only at a cold start: after an unlock the Face ID sheet's late "visible" must not lock again.
const lockIfDue = (coldStart: boolean) => {
  const lock = loadLock();
  const at = localStorage.getItem("lockHiddenAt");
  if (lock && (at !== null || coldStart) && isDue(at === null ? null : Number(at), Date.now(), lock.delay)) showLock();
};

document.addEventListener("visibilitychange", () => {
  const lock = loadLock();
  if (!lock) return;
  if (document.visibilityState === "hidden") {
    if (!lockDialog) localStorage.setItem("lockHiddenAt", String(Date.now()));
    if (lock.delay === 0) showLock(); // covers the app switcher snapshot
  } else lockIfDue(false);
});

async function main() {
  const clientId = import.meta.env.VITE_CLIENT_ID;
  if (!clientId && !hasTestToken()) {
    app.replaceChildren(h("p", { className: "center" }, "Not configured: set the CLIENT_ID repository variable (see README)."));
    return;
  }
  try {
    if (!(await initAuth(clientId))) {
      app.replaceChildren(
        h("div", { className: "center" }, h("h1", {}, "Shared Drive"), h("button", { className: "primary", onclick: () => signIn() }, "Sign in with Microsoft")),
      );
      return;
    }
  } catch (e) {
    app.replaceChildren(h("p", { className: "center error" }, `Sign-in failed: ${errorText(e)}`));
    return;
  }
  lockIfDue(true);
  const restored = history.state as Nav | null;
  if (restored?.app && restored.screen !== "guard") return showState(restored); // reload: the steps below still exist
  history.replaceState({ app: 1, screen: "guard" } satisfies Nav, "");
  history.pushState({ app: 1, screen: "links", n: 0 } satisfies Nav, "");
  const last = shares.find((s) => s.id === localStorage.getItem("lastShare"));
  if (last) await openShare(last);
  else renderLinks();
}

document.body.append(h("div", { id: "toast", role: "status", hidden: true }));
main();
