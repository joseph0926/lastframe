# Image refetch cost

A standalone page that measures what it costs to copy cross-origin images that were shown
without the `crossorigin` attribute, by requesting each one again in CORS mode. It does not import
Lastframe: the copy is drawn the way `encode()` in `src/images.ts` does in 0.2.0 (draw at the
displayed size, read the pixels, `toDataURL('image/jpeg', 0.8)`).

The question it answers is in `docs/todo.md` ("다른 출처 이미지의 픽셀을 읽을 수 없을 때의 처리
정하기"): a request again would cost a second download and a second decode of the original, and
whether that blocks the page was not known.

## Run

```bash
../decode-repro/generate-images.sh
node server.mjs 8765 8766
```

Open `http://127.0.0.1:8765/` and leave the tab in front. The page uses the image port passed to the server (8766 by default), so they
are cross-origin to the page. The page reloads itself 40 times (5 conditions x 8 rounds, round 0
is a warmup) and posts each run to `results.jsonl`. Then:

```bash
node summarize.mjs results.jsonl
```

Each run adds a fresh token to the image URLs, so the grid's first load never comes from an
earlier run's cache. The server counts the image requests it receives per token.

## One run

1. 25 different 4000x3000 JPEGs (about 2.5 MB each) are shown as 200x150 thumbnails.
2. After every `decode()` resolves, two frames and 500 ms pass.
3. A copy of each image is made in turn, at 200x150, while a 10 ms interval and animation frames
   record how late they run.

## Conditions

| Condition        | `<img>` has `crossorigin` | Copy drawn from                                                        | Image response   |
| ---------------- | ------------------------- | ---------------------------------------------------------------------- | ---------------- |
| `direct`         | yes                       | the image on screen (0.2.0 when the app sets the attribute)            | no cache headers |
| `image-none`     | no                        | `new Image()` with `crossOrigin = 'anonymous'`, `decode()`             | no cache headers |
| `image-max-age`  | no                        | same                                                                   | `max-age` 1 year |
| `bitmap-none`    | no                        | `fetch()` in CORS mode, `createImageBitmap()` resized to the copy size | no cache headers |
| `bitmap-max-age` | no                        | same                                                                   | `max-age` 1 year |

Every image response carries `Access-Control-Allow-Origin: *`, like the image CDNs checked on
2026-12-04 and Tauri's asset protocol. "No cache headers" stands for the asset protocol, and
`max-age` for an image CDN.

## Measures

- `copyMs`: from the first copy to the last. `perImageMedianMs`, `perImageMaxMs` per image.
- `refetchRequests`: image requests the server received beyond the grid's first load.
- `maxTaskLateMs`, `taskLateOver50`: how late the 10 ms interval ran at worst, and how many times
  it was more than 50 ms late. This shows whether the main thread itself was blocked.
- `maxFrameGapMs`: the longest gap between animation frames.
- `longTaskCount`, `longTaskTotalMs`: Long Tasks API entries. Chrome only.

## Results, 2026-12-04

MacBook Air M2, macOS 27.2. Medians of 7 runs per condition (round 0 skipped), from
`results/2026-12-04-chrome-158-safari-27.2.jsonl`. Chrome 158 was driven by Playwright with a
fresh profile, window 1280x900. Safari 27.2 ran in the user's window, 1470x782.

| Browser | Condition        | `copyMs` | Per image | `maxTaskLateMs` | `maxFrameGapMs` | Long tasks | `refetchRequests` |
| ------- | ---------------- | -------- | --------- | --------------- | --------------- | ---------- | ----------------- |
| Chrome  | `direct`         | 990      | 37        | 980             | 983             | 1 (990 ms) | 0                 |
| Chrome  | `image-none`     | 1903     | 74        | 37              | 33              | 0          | 25                |
| Chrome  | `image-max-age`  | 1778     | 70        | 36              | 33              | 0          | 0                 |
| Chrome  | `bitmap-none`    | 1355     | 52        | 7               | 18              | 0          | 25                |
| Chrome  | `bitmap-max-age` | 1238     | 48        | 7               | 18              | 0          | 0                 |
| Safari  | `direct`         | 64       | 2         | 54              | 64              | n/a        | 0                 |
| Safari  | `image-none`     | 2412     | 89        | 38              | 50              | n/a        | 25                |
| Safari  | `image-max-age`  | 2147     | 86        | 33              | 78              | n/a        | 0                 |
| Safari  | `bitmap-none`    | 1768     | 68        | 85              | 96              | n/a        | 25                |
| Safari  | `bitmap-max-age` | 1633     | 65        | 66              | 75              | n/a        | 0                 |

- Requesting again in CORS mode made every copy succeed in both browsers.
- Without caching headers, both browsers downloaded every image again. With `max-age`, both took
  the CORS request from the HTTP cache, although the first load was not in CORS mode.
- `new Image()` spread the work over many short tasks: no long task in Chrome, and in Safari the
  interval's worst lateness had a median of 33 to 38 ms (one Safari `image-none` run reached
  1088 ms).
- `createImageBitmap()` with a resize kept Chrome's main thread almost free, but in Safari every
  image blocked it for 65 to 85 ms (`taskLateOver50` was 25 in every run).
- `direct` in Chrome was one task of about 1 s: 0.2.0 copies all images in one synchronous loop,
  and drawing each 4000x3000 image cost about 37 ms there. In Safari the same loop took 64 ms.

## Follow-up in the real app, 2026-12-04

The same copy code ran inside the desktop gallery (Stillfold 0.3.3, Tauri 2, macOS WKWebView,
`asset://` thumbnails of 4000x3000 photos, 25 in the viewport), in two temporary builds that were
installed in turn and then replaced by the app's daily build again. Each launch waited 4 s after
the app's `useFrameReady(true)`, so Lastframe's own capture ran first. Results are in
`results/2026-12-04-stillfold-wkwebview.jsonl`; the first two launches of each build are skipped.

| Build                                                  | Runs | `copyMs` | Per image | Worst image | `maxTaskLateMs` | `maxFrameGapMs` |
| ------------------------------------------------------ | ---- | -------- | --------- | ----------- | --------------- | --------------- |
| `direct` (thumbnails have `crossorigin`)               | 7    | 40       | 1         | 4           | 49              | 59              |
| `image` (no `crossorigin`, `new Image()` in CORS mode) | 8    | 2602     | 100       | 237         | 129             | 225             |

- All 25 copies succeeded in every run of both builds.
- In the `image` build the main thread was more than 50 ms late once or twice per run, and the
  longest gap between frames was about 0.2 s.
- `fetch()` of an `asset://` URL failed (`TypeError: Load failed`): the app's CSP has no `asset:`
  in `connect-src`, so `createImageBitmap()` from a fetched blob is not available there.
- Two more `image` launches were left out: animation frames stopped during them
  (`maxFrameGapMs` 0 and 2408), so the window was most likely hidden. Of 24 launches, 3 recorded
  nothing.
- Requests could not be counted here. Tauri's asset responses carry no caching headers, which in
  Safari meant a full download every time.
