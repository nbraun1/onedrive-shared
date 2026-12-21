# Video playback settings — design

## Why
- Opening a video means a second tap on play, and a short clip stops at its end. Watching a folder of clips should feel like the Photos app: open, it plays, it repeats.
- Some people want videos to take the whole screen, some want the bar; it should be a default with a per-video switch.

## Goals
- A "Videos" entry next to "App lock" (⋯ menu and the Links screen) opens a dialog with three switches:
  - Play automatically: default on.
  - Repeat: default on.
  - Full screen: default off.
- Saved on this device in `localStorage` (survives closing the app, like the grid/list choice). A missing or broken saved value gives the defaults.
- A video that becomes the current file (opened, or swiped to) starts playing when autoplay is on. The one swiped away pauses (as today).
- Autoplay with sound refused by the browser (`NotAllowedError`): play muted. Refused again: leave the normal play button.
- Repeat on: the video loops.
- Full screen = the viewer's existing focus mode (bar, arrows and notes hidden); the video fits the screen, no cropping.
- Per video: a "Full screen" button in the bar, shown only for videos, hides the bar for the video being watched. A tap brings the bar back (as today). Each video that becomes current starts in the default; leaving videos gives photos and other files back the look they had before.

## Non-goals
- The iPhone's own fullscreen player (`webkitEnterFullscreen`): no swiping there, and it needs a direct tap.
- Audio files: unchanged.
- Remembering the per-video choice after the video is left.
- Resetting the settings each app start ("per session" read as per device, confirmed by the user).

## Approaches
- **Focus mode inside the viewer (picked, user chose B):** swiping keeps working, no tap needed, reuses the `immersive` class.
- Native iPhone player: blocks swiping, may be refused without a tap. Rejected.

## Builder's calls
- Settings are read when the viewer opens; they can't change while it is open.
- One storage key `video` holding JSON `{ autoplay, loop, fullscreen }`; each field falls back to its own default when not a boolean.
- Whether OneDrive's download host lets Safari autoplay after the URL arrives can only be checked on the iPhone.
