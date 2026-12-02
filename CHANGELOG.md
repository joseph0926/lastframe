# lastframe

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
