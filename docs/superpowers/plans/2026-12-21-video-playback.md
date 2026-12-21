# Video playback settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Videos play by themselves and repeat by default, can open full screen, and all three are switches in a new "Videos" settings dialog.

**Architecture:** `src/viewer.ts` gets `VideoPrefs` with `loadVideoPrefs`/`saveVideoPrefs` (same shape as `loadLock`/`saveLock` in `src/lock.ts`). `openViewer` reads them once: `loop` on each video element, `play()` when a video becomes current, and the existing `immersive` class as full screen. `src/main.ts` adds a `videoSettings()` dialog next to `lockSettings()`.

**Tech Stack:** TypeScript, Vite, Vitest, Playwright (Chromium, iPhone 13 profile).

**Spec:** `docs/superpowers/specs/2026-12-21-video-playback-design.md`

## Global Constraints

- Storage key `video`, JSON `{ autoplay, loop, fullscreen }`; defaults `autoplay: true`, `loop: true`, `fullscreen: false`; each field that isn't a boolean gets its default.
- Labels: menu/header button "Videos"; dialog title "Videos"; checkboxes "Play automatically", "Repeat", "Full screen"; close button "Done"; viewer bar button "Full screen".
- Audio files: no autoplay, no loop, no full screen button.

## Review Focus

- Autoplay refused with sound (`NotAllowedError`): one muted retry, then stop; no error message, no loop of retries.
- A video swiped to (not opened) autoplays; the one left pauses.
- Full screen default on, from a photo to the video and back: photo keeps its own bar state.
- Broken JSON or wrong types in `video`: defaults, no crash when opening the viewer.
- The test clip can't really play in Chromium: e2e tests stub `HTMLMediaElement.prototype.play` and record `{ muted, loop }` at call time, so the later media error doesn't race the asserts.

---

### Task 1: Video settings and their dialog

**Files:**
- Modify: `src/viewer.ts` (new exports at the top), `src/main.ts` (`menu()`, `renderLinks()` header, new `videoSettings()`), `README.md` (feature list line 10–13)
- Test: `src/viewer.test.ts`, `e2e/v2.spec.ts` (new describe "video settings")

**Interfaces:**
- Produces: `export type VideoPrefs = { autoplay: boolean; loop: boolean; fullscreen: boolean }`, `loadVideoPrefs(st: Storage = localStorage): VideoPrefs`, `saveVideoPrefs(p: VideoPrefs, st: Storage = localStorage): void`.

- [ ] **Step 1: Failing unit tests** in `src/viewer.test.ts` (in-memory Storage like `lock.test.ts`):
  - nothing saved → `{ autoplay: true, loop: true, fullscreen: false }`
  - `"not json"` → defaults
  - `'{"loop":false,"autoplay":"yes"}'` → `{ autoplay: true, loop: false, fullscreen: false }`
  - `save({autoplay:false, loop:false, fullscreen:true})` then `load` → same object
- [ ] **Step 2: Failing e2e** in describe "video settings":
  - `"Videos settings start with play and repeat on, full screen off, and are remembered"`: boot, add EDIT_LINK, Menu → "Videos": checkboxes "Play automatically" checked, "Repeat" checked, "Full screen" unchecked. Uncheck "Repeat", check "Full screen", "Done". Reload, Links screen header "Videos": "Repeat" unchecked, "Full screen" checked.
- [ ] **Step 3:** `npm test -- viewer` and `npx playwright test -g "video settings"` → FAIL (not exported / no "Videos" button).
- [ ] **Step 4: Implement.** The three functions in `src/viewer.ts`. `videoSettings()` in `src/main.ts`: `dialog(h2 "Videos", three <label><input type=checkbox> text</label>, buttons "Done")`; every `onchange` saves the whole object at once. "Videos" button after "App lock" in `menu()` (closes the sheet first, like App lock) and in the Links header.
- [ ] **Step 5:** README line 10: add "videos play by themselves and repeat (menu → Videos)".
- [ ] **Step 6:** `npm test` and `npx playwright test` → PASS. Commit `feat: video settings for autoplay, repeat and full screen`.

### Task 2: The viewer follows the settings

**Files:**
- Modify: `src/viewer.ts` (`openViewer`: bar, `build` video branch, `render`)
- Test: `e2e/v2.spec.ts` (new describe "video playback"); `README.md` line 76

**Interfaces:**
- Consumes: `loadVideoPrefs()` from Task 1.

- [ ] **Step 1: Failing e2e** in describe "video playback". Helper `stubPlay(page, refusals = 0)` = `page.addInitScript` that replaces `HTMLMediaElement.prototype.play` with one that pushes `{ muted: this.muted, loop: this.loop }` to `window.__plays` and rejects with `new DOMException("no", "NotAllowedError")` while `refusals` remain, else resolves. Settings via `page.addInitScript(() => localStorage.setItem("video", ...))` before `gallery(page)`.
  - `"an opened video plays by itself and repeats"`: open clip.mp4 → `__plays` equals `[{ muted: false, loop: true }]`.
  - `"with play off it waits"`: `{"autoplay":false}` → after 300 ms `__plays` is empty.
  - `"with repeat off it plays once"`: `{"loop":false}` → `__plays` equals `[{ muted: false, loop: false }]` (read at play time: the unplayable clip is swapped for an error message soon after).
  - `"refused with sound, it plays muted; refused again, it stops trying"`: refusals 1 → `[{muted:false},{muted:true}]` (loop ignored); refusals 2 → exactly two entries after 300 ms.
  - `"a video swiped to plays"`: open notes.txt (2 / 5), ArrowLeft → `1 / 5`, `__plays` has one entry.
  - `"audio does not play by itself"`: open song.wav → `__plays` empty after 300 ms.
  - `"full screen by default hides the bar for videos only"`: `{"fullscreen":true}`; open notes.txt → not `immersive`; ArrowLeft → `immersive`; ArrowRight → not `immersive`.
  - `"Full screen button works for this video only"`: open clip.mp4 → bar has "Full screen", not `immersive`; click it → `immersive`; ArrowRight (notes.txt) → not `immersive` and no visible "Full screen" button; ArrowLeft → not `immersive`.
- [ ] **Step 2:** `npx playwright test -g "video playback"` → FAIL.
- [ ] **Step 3: Implement** in `openViewer`:
  - `const prefs = loadVideoPrefs();` at the top.
  - Video branch of `build`: `media.loop = prefs.loop` (video only). After `media.src = u`: if the slide is current, `start(media)`.
  - `start(v)` (video only, `prefs.autoplay`): `v.play().catch((e) => e?.name === "NotAllowedError" && ((v.muted = true), v.play().catch(() => {})))`.
  - `render`: the current slide's video with a `src` already set gets `start` (a neighbour kept from before).
  - Full screen: a "Full screen" bar button (`hidden` unless the current file is a video) that adds `immersive`. `let outside = false; let wasVideo = false;` — in `render`, when the current file is a video: on entering from a non-video save `outside = immersive`, then set `immersive = prefs.fullscreen`; when it is not a video and `wasVideo`, set `immersive = outside`.
- [ ] **Step 4:** `npm test` and `npx playwright test` → PASS (existing "focus mode" and "a video the browser cannot play shows a way out" stay green).
- [ ] **Step 5:** README line 76: after "Tap the photo or video to hide all buttons; tap again to show them." add "Videos start by themselves and repeat; **Full screen** hides the buttons for the video you're watching. Change the defaults in menu → Videos (if the iPhone refuses to start a video with sound, it starts muted)."
- [ ] **Step 6:** Commit `feat: videos play by themselves, repeat and can open full screen`.
