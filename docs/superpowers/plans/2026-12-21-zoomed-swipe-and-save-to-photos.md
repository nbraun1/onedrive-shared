# Swipe while zoomed, Save to Photos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A zoomed photo swipes to its neighbour once panned past its edge; Save hands iOS a correctly typed file and says "Save to Photos".

**Architecture:** Both changes live in `openViewer` in `src/viewer.ts`. The pan branch of `pointermove` already clamps the pan in `applyZoom`; the part the clamp cut off moves the track, and `pointerup` steps on it like a normal swipe. `onSave` types the blob with the item's OneDrive `mimeType`.

**Tech Stack:** TypeScript, Vite, Playwright (Chromium, iPhone 13 profile; CDP touch events).

**Spec:** `docs/superpowers/specs/2026-12-21-zoomed-swipe-and-save-to-photos-design.md`

## Global Constraints

- Switch threshold: `stage.clientWidth * 0.2`, same as the unzoomed swipe.
- Overflow past the first/last file resists: `/ 3`.
- Label after preparing: "Save to Photos" for image/video when `navigator.canShare({ files })` is true, else "Save / Share".

## Review Focus

- Pan that stays inside the photo's room: no track movement, no switch (existing test keeps a 150 px drag, adjusted to stay in range).
- Overflow under 20%: springs back, photo stays zoomed and current.
- First file, overflow towards nothing: resists, no switch.
- Desktop mouse drag of a zoomed photo inside its room: still only pans (existing desktop test).
- Download answered with a different Content-Type than the item's mimeType: shared file uses the mimeType.

---

### Task 1: Swipe past the edge of a zoomed photo

**Files:**
- Modify: `src/viewer.ts` (pointermove `drag.pan` branch, pointerup)
- Test: `e2e/v2.spec.ts` (describe "pinching a photo on a phone")

- [ ] **Step 1: Write the failing tests** in "pinching a photo on a phone":
  - `"a zoomed photo dragged past its edge goes to the next one at fit"`: portrait, pinch 100→200, drag from centre by −(room + 0.4 × stage width) → `"5 / 5"`, `zoomOf` is null.
  - `"a short drag past the edge springs back and stays zoomed"`: same with −(room + 0.1 × width) → `"4 / 5"`, `zoomOf(page).s` ≈ 2, track transform `translateX(0px)` after 300 ms.
  - Change the existing "two fingers zoom…" last drag to stay inside the room (−(room − 20) after the earlier −80) so it still asserts no switch.
  - `room` = `(2 * visible width − stage width) / 2 − current x`, computed in the page like the "can't be dragged off" test.
- [ ] **Step 2:** `npx playwright test e2e/v2.spec.ts -g "pinching"` → the two new tests FAIL.
- [ ] **Step 3: Implement.** In the pan branch after `applyZoom()`: `const over = drag.pan.x + dx - zoom.x;` resist at first/last (`/3`), `drag.dx = over; setTrack(over, false)`. In pointerup: for a pan drag with `|dx| > stage.clientWidth * 0.2` call `step(dx < 0 ? 1 : -1)`, else if `dx` `setTrack(0, true)`. The two early resets (mouse released outside the stage in pointermove, second finger in pointerdown) check `drag.dx` instead of `drag.horizontal`, so an overflowed pan springs back too.
- [ ] **Step 4:** Run the whole e2e suite and `npm test` → PASS.
- [ ] **Step 5:** Commit `feat: a zoomed photo swipes to the next one past its edge`.

### Task 2: Save to Photos

**Files:**
- Modify: `src/viewer.ts` (`onSave`)
- Test: `e2e/v2.spec.ts`

- [ ] **Step 1: Write the failing test** `"Save hands the share sheet the photo's own type and says Save to Photos"`: init script stubs `navigator.canShare = () => true` and `navigator.share = async (d) => (window.__shared = d.files.map(f => f.type))`; open `photo1.jpg` (fake server answers `image/png`, item says `image/jpeg`); click Save → button "Save to Photos" → click → `__shared` equals `["image/jpeg"]`.
- [ ] **Step 2:** Run it → FAIL (label "Save / Share").
- [ ] **Step 3: Implement.** Blob type `item.file?.mimeType || res Content-Type`; label `"Save to Photos"` when `viewKind(item)` is image/video and `navigator.canShare?.({ files: [new File([blob], item.name, { type })] })`, else `"Save / Share"`.
- [ ] **Step 4:** Full e2e + unit suite → PASS (desktop "saves a file as a download" still sees "Save / Share").
- [ ] **Step 5:** Commit `feat: Save offers Save to Photos with the file's real type`, update README if it describes Save.
