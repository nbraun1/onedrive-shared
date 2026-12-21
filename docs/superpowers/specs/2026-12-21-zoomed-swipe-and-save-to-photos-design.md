# Swipe while zoomed, Save to Photos — design

## Why
- On the phone a zoomed photo traps you: one finger only pans, so you must pinch back to fit before you can go to the next photo.
- Save in the installed iPhone app ends somewhere unclear (Files) instead of the Photos library.

## Goals
- Zoomed photo: pan to its left or right edge and keep dragging, and the neighbour slides in, as in the iPhone Photos app. Released past 20% of the stage width it switches (at fit, like every step); earlier it springs back. Panning inside the photo is unchanged.
- Save: the share sheet offers "Save Image" / "Save Video", and the second tap says "Save to Photos" for photos and videos.

## Non-goals
- Writing to Photos without the share sheet: the web can't. iOS needs the extra tap (user activation).
- Files over 200 MB: still a browser download.

## Approaches
- **Edge overflow (picked):** the part of a pan the clamp cuts off moves the track. Matches iPhone Photos and keeps panning intact.
- Any horizontal flick while zoomed switches: breaks panning a zoomed photo sideways. Rejected.
- Save: give the shared File the item's OneDrive `mimeType` (download servers may answer `application/octet-stream`, which makes iOS offer only "Save to Files"). Picked; the only lever the web has.

## Builder's calls
- Past the first or last file the overflow resists (÷3), like the normal swipe.
- "Save to Photos" only when the file is an image or video and `navigator.canShare` accepts it; otherwise "Save / Share" as before.
