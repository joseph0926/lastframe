# Overlay image decode repro

A standalone page that checks whether a frame full of large images slows the live app down. It
does not import Lastframe: `index.html` rebuilds the overlay the way `mountOverlay()` in
`src/overlay.ts` does in 0.1.0 (a fixed host with `contain: strict`, an open shadow root, the
captured CSS, `inert` wrappers, and the captured HTML set with `innerHTML`). The images keep the
attributes they had in the app, so they stay `loading="lazy" decoding="async"`.

It was written to investigate a desktop gallery (Tauri 2, macOS WKWebView) whose thumbnails are
the original 4000x3000 photos. After Lastframe was added, the app became interactive later than
it had without it.

## Run

```bash
./generate-images.sh
node server.mjs 8765
```

Open `http://127.0.0.1:8765/` and leave the tab in front. The page reloads itself 35 times (5
conditions x 7 rounds, round 0 is a warmup) and posts each run to `results.jsonl`. Then:

```bash
node summarize.mjs results.jsonl
```

`generate-images.sh` needs `ffmpeg`. The summary shows accepted and excluded runs per condition. A run with a failed visible image or an empty visible grid is excluded. Older result files have no failure counts. Each run adds a fresh query to the image URLs, so no run
reuses another run's cached image.

## Timeline of one run

1. At page start, the overlay is mounted (except in the `none-*` conditions).
2. At 1300 ms the "list arrives": the app grid (11 rows x 5 columns, as a virtualized grid with
   overscan) is inserted into `#root` under the overlay.
3. On the next frame the app collects the images inside the viewport and waits for them.
4. The overlay is removed, as `ready()` does with `transition: false`.

## Conditions

| Condition            | Overlay                    | The app waits for                         |
| -------------------- | -------------------------- | ----------------------------------------- |
| `none-decode`        | none                       | `img.decode()` of the visible images      |
| `overlay-decode`     | frame with the same images | `img.decode()` of the visible images      |
| `placeholder-decode` | frame with empty cells     | `img.decode()` of the visible images      |
| `none-load`          | none                       | `load` of the visible images, then 2 rAFs |
| `overlay-load`       | frame with the same images | `load` of the visible images, then 2 rAFs |

## Measures

- `listToReadyMs`: from inserting the app grid until the wait ends.
- `maxFrameGapBeforeInsertMs`: the longest gap between animation frames before the list arrives.
- `maxTaskLateBeforeInsertMs`: how late a 10 ms interval ran at worst before the list arrives,
  which shows whether the main thread itself was blocked rather than only rendering.
- `overlayLoadedAtInsert`, `overlayOffscreenLoadedAtInsert`: overlay images loaded when the list
  arrives, and how many of them lie outside the viewport, clipped by the frame's `overflow: hidden`.

## Results, 2026-12-02

Safari 27.2 on macOS 27.2 (MacBook Air M2), window 1470 wide. Medians of 6 runs per condition
from the second batch in `results/2026-12-02-safari-27.2.jsonl`, the one with the main-thread
probe. The first batch shows the same pattern.

| Condition            | `listToReadyMs` | `maxTaskLateBeforeInsertMs` | Overlay images loaded (offscreen) |
| -------------------- | --------------- | --------------------------- | --------------------------------- |
| `none-decode`        | 352             | 6                           |                                   |
| `overlay-decode`     | 339             | 472                         | 40 (20)                           |
| `placeholder-decode` | 403             | 6                           | 0                                 |
| `none-load`          | 616             | 6                           |                                   |
| `overlay-load`       | 612             | 297                         | 40 (20)                           |

- An overlay with the same images did not slow the app's wait once its own images had loaded.
- Painting the overlay's images blocked the main thread for 0.3 to 0.5 s soon after mounting.
  The same overlay with empty cells did not.
- The overlay loaded images below the viewport that the user cannot see.
- Waiting for `decode()` ended sooner than waiting for `load` and two frames.

## Limits

- This is Safari, not WKWebView, and the images come over HTTP, not a custom scheme such as
  Tauri's `asset://`. Work the native side does to serve images is not reproduced.
- The captured CSS here is a few lines, not a full Tailwind build.
- View Transitions (`transition: true`) are not covered.

## Follow-up in the real app, 2026-12-02

The gallery app itself (Tauri 2, macOS WKWebView, `asset://` thumbnails) was then measured by
recording the screen across app launches, with the frame's corner marker changing color when the
app's list arrived. Unlike this Safari repro, the frame's full-size images did slow the app there:
removing images from the frame (`exclude: ['img']`) cut the time from the list arriving to the
frame being removed from a median of 1183 ms to 850 ms, with no overlap between the two sets of 7
and 9 runs. The cause on the WKWebView or `asset://` side was not identified.

The same runs found a second issue: the frame can request thumbnails before the app has opened
access to the photo folder, and then shows broken images.

## Follow-up with image copies, 2026-12-03

With 0.2.0 the gallery stored its thumbnails as small copies only after the `<img>` elements got
`crossorigin="anonymous"`. Without it the page (`tauri://localhost`) could not read the pixels of
`asset://localhost` images, so every thumbnail kept its URL. Tauri's asset protocol already sends
`Access-Control-Allow-Origin`. With copies, the frame showed the photo grid at a median of 633 ms,
the time from the list arriving to the frame being removed fell from 1183 ms to 950 ms, and the
app became interactive at 2512 ms against 2577 ms without Lastframe (7 runs each). No run showed
broken images, since the frame no longer requests the thumbnails.
