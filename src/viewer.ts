import { dialog, h, icon } from "./dom";
import { GraphError, type DriveItem, type Graph } from "./graph";

export type ViewKind = "image" | "video" | "audio" | "text";

const EXT: Record<string, ViewKind> = {};
for (const [kind, exts] of Object.entries({
  image: "jpg jpeg png gif webp avif bmp svg heic heif",
  video: "mp4 m4v mov webm",
  audio: "mp3 m4a aac wav ogg oga flac opus",
  text: "txt md csv json log xml",
}))
  for (const e of exts.split(" ")) EXT[e] = kind as ViewKind;

/** What the in-app viewer can show for this item, or null to open it in OneDrive. */
export function viewKind(item: DriveItem): ViewKind | null {
  if (!item.file) return null;
  const dot = item.name.lastIndexOf(".");
  const byExt = dot > 0 ? EXT[item.name.slice(dot + 1).toLowerCase()] : undefined;
  if (byExt) return byExt;
  const mime = item.file.mimeType ?? "";
  const top = mime.split("/")[0];
  if (top === "image" || top === "video" || top === "audio") return top;
  return mime === "text/plain" ? "text" : null;
}

export type VideoPrefs = { autoplay: boolean; loop: boolean; fullscreen: boolean };
const VIDEO_DEFAULTS: VideoPrefs = { autoplay: true, loop: true, fullscreen: false };

/** The video settings saved on this device; a missing or broken field gets its default. */
export function loadVideoPrefs(st: Storage = localStorage): VideoPrefs {
  let v: Record<string, unknown> | null = null;
  try {
    v = JSON.parse(st.getItem("video") ?? "null");
  } catch {}
  const pick = (k: keyof VideoPrefs) => (typeof v?.[k] === "boolean" ? (v[k] as boolean) : VIDEO_DEFAULTS[k]);
  return { autoplay: pick("autoplay"), loop: pick("loop"), fullscreen: pick("fullscreen") };
}

export const saveVideoPrefs = (p: VideoPrefs, st: Storage = localStorage) => st.setItem("video", JSON.stringify(p));

const LISTING_URL_TTL = 50 * 60_000; // OneDrive's download URLs live about an hour

/** The download URL that came with the folder listing, while it is still fresh. */
export function listingUrl(item: DriveItem, listedAt: number, now: number): string | null {
  if (now - listedAt >= LISTING_URL_TTL) return null;
  return item["@microsoft.graph.downloadUrl"] ?? item["@content.downloadUrl"] ?? null;
}

/** The biggest thumbnail that came with the listing; shown instantly while the original loads. */
export function previewUrl(item: DriveItem): string | null {
  const t = item.thumbnails?.[0];
  return t?.large?.url ?? t?.medium?.url ?? t?.small?.url ?? null;
}

export function slideWindow(index: number, count: number, radius = 2): number[] {
  const out: number[] = [];
  for (let i = Math.max(0, index - radius); i <= Math.min(count - 1, index + radius); i++) out.push(i);
  return out;
}

/** 75 → "1:15"; an unknown length (NaN, Infinity) counts as 0. */
export function formatTime(seconds: number): string {
  const s = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
  const two = (n: number) => String(n).padStart(2, "0");
  const min = Math.floor(s / 60) % 60;
  return s < 3600 ? `${min}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(min)}:${two(s % 60)}`;
}

const ICONS = {
  close: "M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
  external: "M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z",
  play: "M8 5v14l11-7z",
  pause: "M6 19h4V5H6v14zm8-14v14h4V5h-4z",
  sound: "M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.5 4.5 0 0 0 16.5 12zM14 3.23v2.06a7 7 0 0 1 0 13.42v2.06a9 9 0 0 0 0-17.54z",
  muted: "M3 9v6h4l5 5V4L7 9H3zm18.5.9-1.4-1.4-2.1 2.1-2.1-2.1-1.4 1.4 2.1 2.1-2.1 2.1 1.4 1.4 2.1-2.1 2.1 2.1 1.4-1.4-2.1-2.1z",
  star: "M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z",
  noStar: "m22 9.24-7.19-.62L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27 18.18 21l-1.63-7.03zM12 15.4l-3.76 2.27 1-4.28-3.32-2.88 4.38-.38L12 6.1l1.71 4.04 4.38.38-3.32 2.88 1 4.28z",
  full: "M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z",
};

/** Gives an icon button its picture, its name and the same text as a tooltip. */
function dress(button: HTMLButtonElement, name: string, picture: keyof typeof ICONS) {
  if (button.title === name) return button;
  button.title = name;
  button.setAttribute("aria-label", name);
  button.replaceChildren(icon(ICONS[picture]));
  return button;
}
const iconButton = (name: string, picture: keyof typeof ICONS, onclick: () => void) => dress(h("button", { className: "pic", onclick }), name, picture);

const IDLE_MS = 3000; // full screen with a mouse: the buttons go away again after this
const SEEK_STEP = 5; // seconds per arrow key on the seek bar
const TEXT_LIMIT = 1024 * 1024;
const BLOB_LIMIT = 200 * 1024 * 1024; // larger files would exhaust an iPhone's memory as a blob
const ZOOM_STEP = 1.25;
const MAX_ZOOM = 8;

/** Reads at most `limit` bytes of a text body and cancels the rest of the download. */
export async function readStart(res: Response, limit: number): Promise<{ text: string; cut: boolean }> {
  if (!res.body) return { text: "", cut: false };
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  let cut = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (got >= limit) {
      cut = true;
      await reader.cancel();
      break;
    }
  }
  const bytes = new Uint8Array(Math.min(got, limit));
  let at = 0;
  for (const p of parts) {
    const take = p.subarray(0, bytes.length - at);
    bytes.set(take, at);
    at += take.length;
  }
  return { text: new TextDecoder().decode(bytes), cut };
}

/** What the viewer's star shows and does. */
export type Star = { has(item: DriveItem): boolean; toggle(item: DriveItem): void };

/** Full-screen carousel over viewable files, starting at files[start]; favorites may come from several drives. */
export function openViewer(graph: Graph, driveOf: (item: DriveItem) => string, files: DriveItem[], start: number, listedAt: number, favorites: Star) {
  let index = start;
  let seq = 0; // increments whenever another file becomes current; stale async results compare against it
  let blob: Blob | null = null;
  let animating: { to: number; timer: number } | null = null;
  const urls = new Map<string, { url: Promise<string>; at: number }>(); // item id -> download URL, resolved once per TTL
  let closed = false;
  const slides = new Map<number, HTMLElement>(); // only index-1..index+1 exist
  const warmed = new Set<number>();
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const mouse = window.matchMedia?.("(hover: hover) and (pointer: fine)").matches; // desktop zoom; phones pinch the page
  let zoom = { s: 1, x: 0, y: 0 }; // x/y: pan in px from the centre
  const prefs = loadVideoPrefs();
  let outside = false; // the bars' state for files that aren't videos, kept while videos use their own
  let wasVideo = false;
  let muted = false; // the user's choice, kept for the next video
  let full = false; // this video fills the screen: with a mouse, moving it shows the buttons for a moment
  let idle: number | undefined;

  const title = h("span", { className: "title" });
  const counter = h("span", { className: "counter" });
  const save = h("button", { onclick: () => onSave() }, "Save");
  const openInOneDrive = () => window.open(files[index].webUrl, "_blank", "noopener");
  const track = h("div", { className: "track" });
  const stage = h("div", { className: "stage" }, track);
  const prev = h("button", { className: "nav prev", "aria-label": "Previous", onclick: () => step(-1) }, "‹");
  const next = h("button", { className: "nav next", "aria-label": "Next", onclick: () => step(1) }, "›");
  const zoomOut = h("button", { "aria-label": "Zoom out", onclick: () => zoomTo(zoom.s / ZOOM_STEP) }, "−");
  const zoomIn = h("button", { "aria-label": "Zoom in", onclick: () => zoomTo(zoom.s * ZOOM_STEP) }, "+");
  const fit = h("button", { "aria-label": "Fit", onclick: () => zoomTo(1) }, "Fit");
  const currentVideo = () => slides.get(index)?.querySelector("video") ?? null;
  const togglePlay = (v: HTMLVideoElement) => (v.paused ? void v.play().catch(() => {}) : v.pause());
  const playPause = iconButton("Play", "play", () => togglePlay(currentVideo()!));
  let resume: HTMLVideoElement | null = null; // plays on once the seek bar is let go
  const letGo = () => {
    if (resume && resume === currentVideo()) togglePlay(resume);
    resume = null;
  };
  const seek = h("input", {
    type: "range",
    min: "0",
    step: "any",
    "aria-label": "Seek",
    oninput: () => {
      const v = currentVideo()!;
      const to = Math.min(Number(seek.value), v.duration - 0.1); // at the very end, Repeat would start it over
      if (!v.paused) {
        resume = v;
        v.pause(); // or it would move on under the finger
      }
      v.currentTime = to;
    },
    onchange: letGo,
    onpointerup: letGo, // no change event when it is let go where it was taken
    onpointercancel: letGo,
  });
  const time = h("span", { className: "time" });
  const mute = iconButton("Mute", "sound", () => {
    muted = !currentVideo()!.muted;
    for (const s of slides.values()) s.querySelectorAll("video").forEach((v) => (v.muted = muted));
  });
  const controls = h("div", { className: "controls", role: "group", "aria-label": "Video controls" }, playPause, seek, time, mute, iconButton("Full screen", "full", () => toggleFull()));
  const star = iconButton("Add to favorites", "noStar", () => {
    favorites.toggle(files[index]);
    showStar();
  });
  const showStar = () => {
    const on = favorites.has(files[index]);
    dress(star, on ? "Remove from favorites" : "Add to favorites", on ? "star" : "noStar");
  };
  const heading = h("div", { className: "heading" }, title, counter);
  // One element around everything: a <dialog> itself can't go full screen.
  const frame = h(
    "div",
    { className: "frame" },
    h("div", { className: "bar" }, iconButton("Close", "close", () => d.close()), heading, mouse && zoomOut, mouse && zoomIn, mouse && fit, star, save, iconButton("Open in OneDrive", "external", openInOneDrive)),
    stage,
    prev,
    next,
    controls,
  );
  const d = dialog(frame);
  d.className = mouse ? "viewer" : "viewer touch";
  d.setAttribute("aria-label", "Viewer");
  stage.tabIndex = -1;
  stage.focus(); // not on Close: Space plays the video
  const hideButtons = (on: boolean) => d.classList.toggle("immersive", on);

  /** Makes the control bar show the current video's state; hidden for everything else. */
  function sync() {
    const v = currentVideo();
    controls.hidden = !v;
    stage.classList.toggle("buffering", !!v && !v.paused && v.readyState < HTMLMediaElement.HAVE_FUTURE_DATA);
    if (!v) {
      if (wasVideo) hideButtons((full = false)); // a broken video: its message needs the way out
      return;
    }
    dress(playPause, v.paused ? "Play" : "Pause", v.paused ? "play" : "pause");
    dress(mute, v.muted ? "Unmute" : "Mute", v.muted ? "muted" : "sound");
    const length = Number.isFinite(v.duration) ? v.duration : 0;
    seek.disabled = !length;
    seek.max = String(length);
    seek.value = String(v.currentTime);
    seek.style.setProperty("--played", `${length ? (v.currentTime / length) * 100 : 0}%`);
    time.textContent = formatTime(v.currentTime) + (length ? ` / ${formatTime(length)}` : "");
    seek.setAttribute("aria-valuetext", time.textContent);
  }

  /** Hides the buttons; with a mouse the browser goes full screen too (the iPhone can't, and there a tap brings the buttons back). */
  function toggleFull() {
    if (document.fullscreenElement) return void document.exitFullscreen();
    full = true;
    hideButtons(true);
    if (mouse) frame.requestFullscreen?.().catch(() => {}); // refused: the buttons are hidden all the same
  }
  frame.addEventListener("fullscreenchange", () => {
    if (document.fullscreenElement) return;
    full = false; // left with the button or Esc
    hideButtons(false);
  });
  if (mouse)
    frame.addEventListener("pointermove", () => {
      if (!full) return;
      hideButtons(false);
      clearTimeout(idle);
      idle = window.setTimeout(() => full && !frame.querySelector(".bar:hover, .controls:hover") && hideButtons(true), IDLE_MS);
    });

  // A clicked button must not take the focus, or Space would press it again instead of pausing the video.
  frame.addEventListener("mousedown", (e) => (e.target as Element).closest("button") && e.preventDefault());

  // On window, not the dialog: focus can fall back to <body> when the focused Save button gets disabled.
  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector("dialog.lock[open]")) return; // the app lock covers the viewer
    if (e.key === "Tab") hideButtons(false); // the hidden buttons must stay reachable without a pointer
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (e.target === seek) {
        seek.disabled = true; // for this key only: a slider takes any arrow key itself, and the browser would not go back
        setTimeout(() => (sync(), seek.focus()));
      }
      return; // the browser's own, like Alt+← for Back
    }
    const video = currentVideo();
    const dir = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (dir && video && e.target === seek) {
      e.preventDefault();
      video.currentTime += dir * SEEK_STEP;
    } else if (dir) step(dir);
    if (e.key === " " && video && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      togglePlay(video);
    }
    if (!mouse) return;
    if (e.key === "+" || e.key === "=") zoomTo(zoom.s * ZOOM_STEP);
    if (e.key === "-") zoomTo(zoom.s / ZOOM_STEP);
    if (e.key === "0") zoomTo(1);
  };
  window.addEventListener("keydown", onKey);
  // pinch-zoomed on a phone: one finger must pan sideways too, not only up and down (see .zoomed in style.css)
  const onViewport = () => d.classList.toggle("zoomed", (window.visualViewport?.scale ?? 1) > 1);
  onViewport();
  window.visualViewport?.addEventListener("resize", onViewport);
  d.addEventListener("close", () => {
    closed = true;
    seq++; // stops a running Save and late async results
    if (animating) clearTimeout(animating.timer);
    animating = null;
    clearTimeout(idle);
    window.removeEventListener("keydown", onKey);
    window.visualViewport?.removeEventListener("resize", onViewport);
    for (const i of [...slides.keys()]) drop(i);
  });

  const describe = (e: unknown) =>
    e instanceof GraphError && e.status > 0 ? `OneDrive error ${e.status} (${e.code}): ${e.message}` : e instanceof Error ? e.message : String(e);

  function urlFor(item: DriveItem, fresh = false): Promise<string> {
    const cached = urls.get(item.id);
    if (!fresh && cached && Date.now() - cached.at < LISTING_URL_TTL) return cached.url;
    const listed = fresh ? null : listingUrl(item, listedAt, Date.now());
    const url = listed ? Promise.resolve(listed) : graph.getDownloadUrl(driveOf(item), item.id);
    const entry = { url, at: listed ? listedAt : Date.now() };
    url.catch(() => urls.get(item.id) === entry && urls.delete(item.id)); // let a later attempt retry
    urls.set(item.id, entry);
    return url;
  }

  const message = (lines: string[]) =>
    h("div", { className: "hint" }, ...lines.map((l, i) => h("p", { className: i ? "reason" : "" }, l)), h("button", { onclick: openInOneDrive }, "Open in OneDrive"));

  /* ---------- slides ---------- */

  function build(i: number): HTMLElement {
    const item = files[i];
    const kind = viewKind(item);
    const slide = h("div", { className: "slide" });
    const live = () => slides.get(i) === slide; // false once dropped: late URLs must not start downloads
    const poster = previewUrl(item);
    if (kind === "image") {
      const preview = h("img", { className: "preview", alt: "", draggable: false });
      const note = h("p", { className: "note", hidden: true });
      const img = h("img", { className: "original loading", alt: item.name, draggable: false, decoding: "async" });
      slide.append(preview, img, note);
      const showPreview = (src: string) => (preview.src = src);
      if (poster) showPreview(poster);
      const fallback = async (reason: string) => {
        img.remove();
        if (!preview.getAttribute("src")) {
          try {
            showPreview(await graph.getPreviewImageUrl(driveOf(item), item.id));
          } catch (e) {
            return slide.replaceChildren(message(["Can't show this file here", `${reason}; preview: ${describe(e)}`]));
          }
        }
        note.textContent = `Showing preview — original couldn't load (${reason})`;
        note.hidden = false;
      };
      let retried = false;
      img.onload = () => {
        img.classList.remove("loading");
        preview.remove();
      };
      img.onerror = () => {
        // A listing URL may have expired early: try once more with a fresh one.
        if (!retried) {
          retried = true;
          urlFor(item, true).then((u) => live() && (img.src = u), (e) => void (live() && fallback(`Download link: ${describe(e)}`)));
        } else fallback("Image could not be loaded");
      };
      urlFor(item).then((u) => live() && (img.src = u), (e) => void (live() && fallback(`Download link: ${describe(e)}`)));
    } else if (kind === "video" || kind === "audio") {
      const media = h(kind, { controls: kind === "audio", playsInline: true, preload: "none" });
      if (kind === "video") {
        if (poster) media.setAttribute("poster", poster);
        media.loop = prefs.loop;
        media.muted = muted;
        for (const e of ["play", "pause", "timeupdate", "seeking", "durationchange", "volumechange", "waiting", "playing", "canplay"]) media.addEventListener(e, sync);
      }
      const fail = (reason: string) => {
        slide.replaceChildren(message(["Can't show this file here", reason]));
        sync();
      };
      media.onerror = () => fail(`${kind === "video" ? "Video" : "Audio"} could not be played (code ${media.error?.code ?? "?"})`);
      slide.append(media);
      urlFor(item).then(
        (u) => {
          if (!live()) return;
          media.src = u;
          if (slide.classList.contains("current")) autoplay(media);
        },
        (e) => void (live() && fail(`Download link: ${describe(e)}`)),
      );
    } else slide.append(h("p", { className: "hint" }, item.name)); // text loads only when it becomes current
    return slide;
  }

  async function loadText(i: number, slide: HTMLElement) {
    const item = files[i];
    const my = seq;
    slide.replaceChildren(h("p", { className: "hint" }, "Loading…"));
    try {
      const startText = await readStart(await fetchStart(await urlFor(item)), TEXT_LIMIT);
      if (my !== seq) return;
      const cut = startText.cut || (item.size ?? 0) > TEXT_LIMIT;
      slide.replaceChildren(h("div", { className: "text" }, h("pre", {}, startText.text), cut && h("p", { className: "hint" }, "Only the first 1 MB is shown.")));
    } catch (e) {
      if (my === seq) slide.replaceChildren(message(["Can't show this file here", `Text: ${describe(e)}`]));
    }
  }

  /** Autoplay; a browser that refuses sound without a tap gets one muted try. */
  function autoplay(media: HTMLMediaElement) {
    if (!(media instanceof HTMLVideoElement) || !prefs.autoplay) return;
    media.play().catch((e) => {
      if (e?.name !== "NotAllowedError") return;
      media.muted = true;
      media.play().catch(() => {});
    });
  }

  function drop(i: number) {
    const slide = slides.get(i);
    if (!slide) return;
    slide.querySelectorAll("video, audio").forEach((m) => {
      const media = m as HTMLMediaElement;
      media.pause();
      media.removeAttribute("src");
      media.load();
    });
    slide.querySelectorAll("img").forEach((img) => img.removeAttribute("src")); // frees decoded memory on iOS
    slide.remove();
    slides.delete(i);
  }

  /** Lays out index-1..index+1, drops everything else and warms the cache for photos at index±2. */
  function render() {
    const keep = new Set(slideWindow(index, files.length, 1));
    for (const i of [...slides.keys()]) if (!keep.has(i)) drop(i);
    for (const i of keep) {
      let slide = slides.get(i);
      if (!slide) {
        slide = build(i);
        slides.set(i, slide);
        track.append(slide);
      }
      slide.style.transform = `translateX(${(i - index) * 100}%)`;
      slide.classList.toggle("current", i === index);
      slide.inert = i !== index;
      slide.querySelectorAll("video, audio").forEach((m) => {
        const media = m as HTMLMediaElement;
        if (i !== index) media.pause();
        else {
          media.preload = "metadata";
          if (media.src) autoplay(media); // a neighbour whose link arrived before it became current
        }
      });
    }
    for (const i of slideWindow(index, files.length, 2))
      if (!keep.has(i) && !warmed.has(i) && viewKind(files[i]) === "image") {
        warmed.add(i);
        urlFor(files[i]).then((u) => !closed && Math.abs(i - index) <= 2 && (new Image().src = u), () => {});
      }
    const current = slides.get(index)!;
    const item = files[index];
    blob = null;
    save.textContent = "Save";
    save.disabled = true;
    const my = seq;
    const enable = () => my === seq && (save.disabled = false); // Save fetches its own fresh URL anyway
    urlFor(item).then(enable, enable);
    title.textContent = item.name;
    counter.textContent = `${index + 1} / ${files.length}`;
    prev.disabled = index === 0;
    next.disabled = index === files.length - 1;
    if (viewKind(item) === "text" && !current.querySelector("pre, .hint button")) loadText(index, current);
    const isVideo = viewKind(item) === "video";
    star.hidden = !isVideo && viewKind(item) !== "image";
    showStar();
    if (isVideo && !wasVideo) outside = d.classList.contains("immersive");
    full = isVideo && (prefs.fullscreen || !!document.fullscreenElement);
    if (isVideo) hideButtons(full);
    else if (wasVideo) hideButtons(outside);
    wasVideo = isVideo;
    d.classList.toggle("photo", viewKind(item) === "image"); // photos take every touch: the app pinches and pans them
    applyZoom();
    sync();
  }

  /* ---------- zoom (desktop buttons/wheel/keys; pinch on photos) ---------- */

  const zoomable = () => [...(slides.get(index)?.querySelectorAll<HTMLElement>("img, video") ?? [])];

  function applyZoom() {
    const els = zoomable();
    if (!els.length) zoom = { s: 1, x: 0, y: 0 }; // e.g. a video that failed and became a message
    // the visible picture, not the element: a photo's <img> fills the stage, its pixels are letterboxed inside
    const W = track.clientWidth;
    const H = track.clientHeight; // not the stage: it also holds the home bar inset
    let cw = 0;
    let ch = 0;
    for (const el of els) {
      const img = el instanceof HTMLImageElement && el.naturalWidth ? el : null;
      const f = img ? Math.min(W / img.naturalWidth, H / img.naturalHeight) : 1;
      cw = Math.max(cw, img ? img.naturalWidth * f : el.offsetWidth);
      ch = Math.max(ch, img ? img.naturalHeight * f : el.offsetHeight);
    }
    const mx = Math.max(0, (zoom.s * cw - W) / 2);
    const my = Math.max(0, (zoom.s * ch - H) / 2);
    zoom.x = Math.max(-mx, Math.min(mx, zoom.x)); // keep the photo on the stage
    zoom.y = Math.max(-my, Math.min(my, zoom.y));
    const t = zoom.s === 1 ? "" : `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})`;
    for (const el of els) el.style.transform = t;
    zoomOut.disabled = fit.disabled = zoom.s === 1;
    zoomIn.disabled = !els.length || zoom.s >= MAX_ZOOM;
  }

  /** (px, py): the point, relative to the stage centre, that stays where it is. */
  function zoomTo(s: number, px = 0, py = 0) {
    const to = s < 1.01 ? 1 : Math.min(MAX_ZOOM, s);
    const k = to / zoom.s;
    zoom = { s: to, x: px - (px - zoom.x) * k, y: py - (py - zoom.y) * k };
    applyZoom();
  }

  if (mouse)
    stage.addEventListener(
      "wheel",
      (e) => {
        if (e.ctrlKey || !e.deltaY || !zoomable().length) return; // Ctrl+wheel stays the browser's page zoom
        e.preventDefault();
        const r = stage.getBoundingClientRect();
        const dy = e.deltaY * (e.deltaMode === 1 ? 33 : 1); // Firefox reports lines
        // by distance, so a mouse notch (100 px) is one step and a trackpad's many small events add up the same
        zoomTo(zoom.s * ZOOM_STEP ** (-dy / 100), e.clientX - r.left - track.offsetWidth / 2, e.clientY - r.top - track.offsetHeight / 2);
      },
      { passive: false },
    );

  /* ---------- moving ---------- */

  const setTrack = (px: number, animate: boolean) => {
    track.style.transition = animate && !reduceMotion ? "transform 200ms ease-out" : "none";
    track.style.transform = `translateX(${px}px)`;
  };

  function finish() {
    if (!animating) return;
    clearTimeout(animating.timer);
    index = animating.to;
    animating = null;
    seq++;
    setTrack(0, false);
    void track.offsetWidth; // flush, so a following animation starts from the new layout
    render();
  }

  /** Relative to where the viewer ends up: a press during an animation completes it first. */
  function step(delta: number) {
    finish();
    const i = index + delta;
    if (i < 0 || i >= files.length || i === index) return setTrack(0, true);
    zoomTo(1); // the next file starts at fit
    const width = stage.clientWidth;
    animating = { to: i, timer: window.setTimeout(finish, reduceMotion ? 0 : 200) };
    setTrack((index - i) * width, true);
  }

  let drag: { id: number; x: number; y: number; dx: number; horizontal: boolean | null; pan?: { x: number; y: number } } | null = null;
  // The app pinches photos itself: iOS page zoom locks one-finger moves to one axis.
  const touches = new Map<number, { x: number; y: number }>();
  let pinch: { dist: number; mid: { x: number; y: number }; z: typeof zoom } | null = null;
  const pair = () => {
    const [a, b] = [...touches.values()];
    const r = stage.getBoundingClientRect();
    // the photo's centre is the track's, which ends above the iPhone's home bar inset
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2 - r.left - track.offsetWidth / 2, y: (a.y + b.y) / 2 - r.top - track.offsetHeight / 2 } };
  };
  /** A finger left: below two, the pinch ends and a remaining finger keeps panning (never a tap; past the photo's edge it swipes). */
  const untouch = (id: number) => {
    touches.delete(id);
    if (!pinch || touches.size >= 2) return false;
    pinch = null;
    const [rest] = [...touches.entries()];
    drag = rest && zoom.s > 1 ? { id: rest[0], ...rest[1], dx: 0, horizontal: false, pan: { x: zoom.x, y: zoom.y } } : null;
    return true;
  };
  stage.addEventListener("pointerdown", (e) => {
    if (e.isPrimary) {
      touches.clear(); // no other touch is down: drops one whose release the stage never saw
      pinch = null;
    }
    if (e.pointerType === "touch") touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    // while the browser still zooms the page (.zoomed), two fingers are its pinch
    if (touches.size === 2 && d.classList.contains("photo") && !d.classList.contains("zoomed") && zoomable().length) {
      if (drag?.dx) setTrack(0, true);
      drag = null;
      pinch = { ...pair(), z: { ...zoom } };
      return;
    }
    if (!e.isPrimary) {
      drag = null; // a second finger means pinch-zoom, not a swipe
      return;
    }
    if (e.button !== 0) return; // a right-click opens the context menu, its pointerup may never come
    if (zoom.s > 1) {
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, horizontal: null, pan: { x: zoom.x, y: zoom.y } }; // zoomed: drag pans
      return;
    }
    const t = e.target;
    if (t instanceof HTMLAudioElement) {
      const r = t.getBoundingClientRect();
      if (e.clientY > r.top + r.height * 0.75) return; // the controls live at the bottom
    }
    if ((window.visualViewport?.scale ?? 1) > 1) return; // zoomed in: one finger pans the photo
    finish();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, horizontal: null };
  });
  stage.addEventListener("pointermove", (e) => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch) {
      if (touches.size < 2) return;
      const { dist, mid } = pair();
      const raw = (pinch.z.s * dist) / pinch.dist;
      const s = raw < 1.01 ? 1 : Math.min(MAX_ZOOM, raw);
      const k = s / pinch.z.s; // the photo point that was under the fingers' midpoint follows it
      zoom = { s, x: mid.x - (pinch.mid.x - pinch.z.x) * k, y: mid.y - (pinch.mid.y - pinch.z.y) * k };
      return applyZoom();
    }
    if (!drag || e.pointerId !== drag.id) return;
    if (e.pointerType === "mouse" && !e.buttons) {
      // released where the stage didn't see it (e.g. over the bar): don't follow a hovering mouse
      if (drag.dx) setTrack(0, true);
      drag = null;
      return;
    }
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (drag.pan) {
      if (drag.horizontal === null && Math.abs(dx) + Math.abs(dy) > 8) {
        drag.horizontal = false; // moved: not a tap
        stage.setPointerCapture?.(e.pointerId);
      }
      if (drag.horizontal === false) {
        zoom.x = drag.pan.x + dx;
        zoom.y = drag.pan.y + dy;
        applyZoom();
        // what the photo's edge cut off moves the track: past the edge the neighbour slides in, as in Photos
        const over = d.classList.contains("photo") ? drag.pan.x + dx - zoom.x : 0; // a zoomed video keeps playing
        const edge = (over > 0 && index === 0) || (over < 0 && index === files.length - 1);
        drag.dx = edge ? over / 3 : over;
        setTrack(drag.dx, false);
      }
      return;
    }
    if (drag.horizontal === null && Math.abs(dx) + Math.abs(dy) > 8) {
      drag.horizontal = Math.abs(dx) > Math.abs(dy);
      // only now: capturing at pointerdown would steal the click from buttons inside the slide
      if (drag.horizontal) stage.setPointerCapture?.(e.pointerId); // keep getting the release outside the photo
    }
    if (!drag.horizontal) return;
    const edge = (dx > 0 && index === 0) || (dx < 0 && index === files.length - 1);
    drag.dx = edge ? dx / 3 : dx; // resist past the first and last file
    setTrack(drag.dx, false);
  });
  stage.addEventListener("pointerup", (e) => {
    if (untouch(e.pointerId) || !drag || e.pointerId !== drag.id) return;
    const { dx, horizontal } = drag;
    drag = null;
    if (horizontal === null) {
      if ((e.target as Element).closest("button, a, .text")) return; // these do their own thing
      const video = e.pointerType === "mouse" && currentVideo();
      if (video) togglePlay(video); // a click, as on any video site; a tap shows and hides the buttons
      else d.classList.toggle("immersive");
      return;
    }
    if (!horizontal && !dx) return;
    if (Math.abs(dx) > stage.clientWidth * 0.2) step(dx < 0 ? 1 : -1);
    else setTrack(0, true);
  });
  stage.addEventListener("pointercancel", (e) => {
    untouch(e.pointerId);
    drag = null;
    setTrack(0, true);
  });

  async function fetchStart(src: string): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(src, { headers: { Range: `bytes=0-${TEXT_LIMIT - 1}` } });
    } catch {
      res = await fetch(src); // in case the host rejects the Range header's CORS preflight
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  }
  async function onSave() {
    const item = files[index];
    if (blob) return shareBlob(blob, item.name);
    const my = seq;
    if ((item.size ?? 0) > BLOB_LIMIT) {
      // Open the window inside the tap (popup blockers), then point it at a fresh URL.
      const w = window.open("", "_blank");
      try {
        const fresh = await graph.getDownloadUrl(driveOf(item), item.id);
        if (w) w.location.href = fresh;
        else window.location.href = fresh;
      } catch {
        w?.close();
        save.textContent = "Save failed, retry";
      }
      return;
    }
    save.disabled = true;
    try {
      // The URL from when the file was shown may have expired if the app sat open for a while.
      const res = await fetch(await graph.getDownloadUrl(driveOf(item), item.id));
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const total = Number(res.headers.get("Content-Length")) || item.size || 0;
      const chunks: Uint8Array[] = [];
      let got = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (my !== seq) return void reader.cancel(); // swiped away or closed: stop downloading
        chunks.push(value);
        got += value.length;
        if (total) save.textContent = `Preparing… ${Math.round((got / total) * 100)}%`;
      }
      if (my !== seq) return;
      // OneDrive's own type: a download server's generic one makes iOS offer only Save to Files, not Save Image
      const own = item.file?.mimeType;
      blob = new Blob(chunks as BlobPart[], { type: own && own !== "application/octet-stream" ? own : (res.headers.get("Content-Type") ?? "") });
      const kind = viewKind(item);
      const toPhotos = (kind === "image" || kind === "video") && navigator.canShare?.({ files: [new File([blob], item.name, { type: blob.type })] });
      save.textContent = toPhotos ? "Save to Photos" : "Save / Share"; // iOS only allows share() directly inside a tap, hence the second tap
    } catch {
      if (my === seq) save.textContent = "Save failed, retry";
    } finally {
      if (my === seq) save.disabled = false;
    }
  }

  async function shareBlob(b: Blob, name: string) {
    const file = new File([b], name, { type: b.type });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
      } catch (e) {
        if ((e as Error).name !== "AbortError") save.textContent = "Save failed, retry";
      }
      return;
    }
    const a = h("a", { href: URL.createObjectURL(b), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  render();
  return d;
}
