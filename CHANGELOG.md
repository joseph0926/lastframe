# lastframe

## 0.2.3

### Patch Changes

- 3a04164: A capture in progress no longer stores its frame after another tab calls `clearFrames()`, which 0.2.2 did for an idle capture copying images. The clear and a mark that captures check before writing now change in one IndexedDB transaction; the database version stays the same. A tab whose scope was changed by another tab, such as on sign-out, no longer captures the previous user's screen under the new scope; it captures again once it calls `setScope()` itself or reloads.

## 0.2.2

### Patch Changes

- f58d10c: Copy images one per task during the idle capture, so encoding large originals no longer blocks input in one long task. A capture of the same route on hide, `pagehide`, or a direct `capture()` call still runs at once and takes precedence over an idle capture in progress, which is also dropped if the scope changes or frames are cleared meanwhile. A capture no longer replaces a newer frame of the same route that another tab stored meanwhile; `capture()` then resolves to `null`.

## 0.2.1

### Patch Changes

- ed9f56e: Keep image URL selectors working in restored frames. When a copy cannot load, retry the original responsive image. Invalidate cached pixels when the account or image changes, avoid encoding frames that already fill their budget, and improve visibility checks for sticky headers, clipped images, and excluded content.

## 0.2.0

### Minor Changes

- 5b0883a: Frames store images as small copies instead of URLs.

  - Each `<img>` the page can read is stored as a JPEG copy (PNG when it has transparent pixels) at its displayed size, so painting a frame no longer requests and decodes the originals. An image the page cannot read, such as a cross-origin image without CORS, keeps its URL.
  - Copies only use the room the rest of the frame leaves under `maxBytes`; images that do not fit keep their URLs.
  - Images the unscrolled frame would not show are stored as empty placeholders of the same size and are not requested.
  - New option `images: 'copy' | 'url'` (default `'copy'`). `'url'` stores only URLs, as before, and discards stored frames that hold copies.

## 0.1.0

### Minor Changes

- 6b27514: First release of Lastframe, the successor of `@firsttx/prepaint`.

  - Framework-agnostic core with `ready()`, plus `createRoot` and `useFrameReady` for React.
  - Vite 7 and 8 plugin with flat options, and `renderBootScript` for other bundlers.
  - Pattern routes (`/projects/:id`, `/docs/*`), per-route masking, `exclude`, `version`, `maxFrames`, and `timeout`.
  - Masking stores a skeleton instead of the real content; `setScope` and `clearFrames` keep frames per user.
  - CSS is captured through the CSSOM and `html`/`body` selectors keep working inside the overlay.
  - See docs/migration.md for the move from `@firsttx/prepaint`.
