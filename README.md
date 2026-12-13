<p align="center">
  <img src="./assets/banner.webp" alt="lastframe" width="720" />
</p>

<p align="center">
  <b>Show a saved preview while your app loads on a return visit.</b><br />
  For client-rendered apps. No server rendering or framework migration required.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/lastframe"><img src="https://img.shields.io/npm/v/lastframe.svg" alt="npm version" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/joseph0926/lastframe"><img src="https://api.scorecard.dev/projects/github.com/joseph0926/lastframe/badge" alt="OpenSSF Scorecard" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="https://joseph0926.github.io/lastframe/"><b>Live demo</b></a> (reload the page to see it work)
  &nbsp;|&nbsp; <a href="./docs/README.ko.md">한국어</a>
</p>

---

**Maintenance status.** We maintain existing features and fix bugs reported in real use. New feature development is paused. If you have a [use case](https://github.com/joseph0926/lastframe/issues/new?template=feature.yml), tell us what your users are trying to do.

Lastframe saves a copy of a page in the browser. When the browser loads that page again, Lastframe can show the copy while your app starts underneath. This gives users a head start on reading. **Clicks on the preview are lost.** The app takes input once the preview is gone. See [when to use it](#when-to-use-it) before enabling a route.

<p align="center">
  <img src="./assets/revisit.svg" alt="A saved preview fills the blank screen while the app loads, then gives way to the live screen." width="760" />
</p>

- **Framework support** through React's `createRoot` wrapper or a `ready()` call in Vue, Svelte, Solid, or plain DOM
- **Tiny boot path**: a self-contained script of about 4 KB gzipped reads one IndexedDB record and paints
- **Separate preview** rendered in a sanitized, inert overlay outside your app's container
- **Privacy controls**: mask content into a skeleton before it is stored, exclude elements, scope frames per user, and clear them on sign-out
- **Vite 7 and 8** plugin, plus a bundler-agnostic build helper

## Install

```bash
npm install lastframe
```

## Quick start (Vite + React)

**1. List the routes worth replaying.** Nothing is captured until you do.

```ts
// vite.config.ts
import react from '@vitejs/plugin-react';
import { lastframe } from 'lastframe/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), lastframe({ routes: ['/', '/inbox', '/projects/:id'] })],
});
```

**2. Swap one import.**

```tsx
// main.tsx
import { createRoot } from 'lastframe/react'; // instead of 'react-dom/client'

createRoot(document.getElementById('root')!).render(<App />);
```

By default, Lastframe removes the preview and starts automatic capture when React first updates the page. These two steps work best when that first render already contains useful content. If it shows a spinner or an empty list, Lastframe can remove the preview too soon and save the loading state for next time.

### Wait for real content

If the content arrives later, set `waitForReady` on the root and call `useFrameReady` on each screen that can restore a preview.

```tsx
import { createRoot, useFrameReady } from 'lastframe/react';

createRoot(container, { waitForReady: true }).render(<App />);

function Inbox() {
  const { data } = useQuery(inboxQuery);
  useFrameReady(data !== undefined);
  // ...
}
```

Signal readiness as soon as the user can use the live content, including cached data. Handle empty and error screens too. If no screen signals readiness, the preview can cover the app until `timeout` expires (10 seconds by default).

### Other frameworks

The core works with anything that renders into an element. Call `ready()` once your UI is on screen:

```ts
import { ready } from 'lastframe';

createApp(App).mount('#root'); // Vue
ready();
```

```ts
mount(App, { target: document.getElementById('root')! }); // Svelte
ready();
```

If your app does not render into `#root`, set `root` in the plugin options, or pass the element: `ready({ root: element })`.

### Other bundlers

`lastframe/build` returns the boot script for a policy. Put it in a classic `<script>` at the top of `<head>`, before your bundle:

```ts
import { renderBootScript } from 'lastframe/build';

const code = await renderBootScript({ routes: ['/', '/inbox'] });
html = html.replace('<head>', () => `<head><script>${code}</script>`);
```

## How it works

1. **Capture.** After `ready()`, Lastframe serializes your app root, its CSS, and the look of `<html>` and `<body>` when the page is idle. It also tries to save when the page is hidden or closed. The browser may close the page before the write finishes. Frames are stored in IndexedDB, keyed by route.
2. **Paint.** On the next visit, the boot script runs before your bundle, reads the frame for the current route, sanitizes it, and paints it in a fixed overlay inside a shadow root. Your app's container is never touched.
3. **Hand off.** Your app renders underneath. `ready()` removes the overlay in the same frame the live UI appears, with a View Transition cross-fade where supported. Captured CSS keeps working inside the shadow root because selectors for `:root`, `html`, and `body` are rewritten to target stand-in elements.

## Options

All options go to the Vite plugin (or `renderBootScript`). They are validated at build time, so a typo fails the build instead of silently disabling Lastframe.

| Option      | Default   | Description                                                                                                       |
| ----------- | --------- | ----------------------------------------------------------------------------------------------------------------- |
| `routes`    | required  | Pathnames to capture and restore. `:param` matches one segment, a trailing `*` matches the rest. Exact paths win. |
| `mask`      | `false`   | `true` stores the whole page as a skeleton; a selector list masks only matching elements.                         |
| `exclude`   | `[]`      | Selectors removed from every frame: toasts, open modals, chat widgets.                                            |
| `version`   | none      | Frames captured under another version are discarded. Set it to your release id to drop frames after a deploy.     |
| `ttl`       | 7 days    | Maximum age of a frame, in milliseconds.                                                                          |
| `timeout`   | 10 000    | The frame is removed this many milliseconds after it was painted, even without `ready()`.                         |
| `maxBytes`  | 1 MiB     | Frames larger than this are not stored. Image copies only fill the room the rest of the frame leaves.             |
| `maxFrames` | 50        | Only the newest frames are kept.                                                                                  |
| `styles`    | `true`    | Store CSS with the frame. Turn off if your stylesheets can contain user data.                                     |
| `images`    | `'copy'`  | `'copy'` stores readable images as small copies; `'url'` stores only their URLs. See [Images](#images).           |
| `root`      | `'#root'` | The element your app renders into.                                                                                |
| `inline`    | `false`   | Vite only. Inline the boot script instead of emitting a hashed file. Needs a CSP hash or `nonce`.                 |
| `nonce`     | none      | Vite only. CSP nonce for the script tag.                                                                          |
| `debug`     | dev only  | Vite only. Log `[lastframe]` messages to the console.                                                             |

Routes can override the mask:

```ts
lastframe({
  routes: ['/', { path: '/billing', mask: true }, { path: '/inbox', mask: ['.message-body'] }],
});
```

### Screens the URL does not name

Lastframe ignores the query string and hash by default. For example, `/#/` and `/#/orders/578` both use `/`. In our react-admin test, opening an order directly showed the saved dashboard for 10 seconds because only the dashboard signaled readiness. For hash routing, set `window.__LASTFRAME_ROUTE__` **before the boot script** to distinguish screens or return `null` for screens to skip.

Frames are keyed by the pathname. If your app switches screens without changing the URL, as a desktop app with one address does, a frame captured on one screen would be painted over another. Set `window.__LASTFRAME_ROUTE__` to tell Lastframe which screen is showing:

```ts
// This app always opens on the full library, so only that screen is stored.
window.__LASTFRAME_ROUTE__ = () => (place === 'library' && query === '' ? '/' : null);
```

- The value is a path that starts with `/`, or a function that returns one. It replaces the pathname both when a frame is captured and when one is painted, and it is matched against `routes` like any pathname. A function is called each time.
- `null` means the current screen is neither stored nor shown, and the frame already in storage stays as it is. Any other answer, and a function that throws, is treated the same way and logged in development. Once the value is set, Lastframe never falls back to the URL.
- Return a path only while the app shows what it will open with next time: every state that resets on launch, such as a filter, a search, or a list scrolled away from its start, is at its default.
- The boot script runs before your app. It only sees a value that an earlier script has set, and otherwise looks up the pathname. So name the opening screen with its pathname, as above, unless you set the value before the boot script.
- Change `version` in the release that starts using it. Frames captured before may show another screen.

### Images

With `images: 'copy'`, each `<img>` in the frame is stored as a small JPEG copy (PNG when it has transparent pixels) at the size it was displayed, drawn from the image already on screen. The frame keeps the original `src` for CSS selectors and displays the copy without requesting the original. If the browser blocks the copy (for example, under an image Content Security Policy) or cannot decode it, Lastframe retries once with the original image sources, including `<picture>` and `srcset`.

- If the page cannot read a visible image's pixels, Lastframe keeps its original sources and continues capturing the frame. It makes no extra request to copy that image. On the next visit the browser uses the original sources, so the image may be unavailable if the app has yet to open access to it. Images still loading at capture time also keep their sources.
- Copies only use the room the rest of the frame leaves under `maxBytes`, in document order. Images that do not fit keep their URLs.
- The frame is painted from the top of the page, unscrolled. When the capture can determine that an image will be outside the visible area, it is stored as a same-size empty placeholder in both modes, so the original is not requested.

To make a cross-origin image readable, load it with `crossorigin="anonymous"` **only if the image server allows your app's origin** through CORS (`Access-Control-Allow-Origin`) and the image is available without cross-origin credentials. For example, a Tauri 2 gallery can set this attribute on its `asset://` thumbnails when it first renders them. The attribute changes the browser's request. If the server denies it, the image can fail to display even on the live page.

## Privacy and safety

A frame is a copy of what was on screen. Decide what is allowed to be copied.

```tsx
<span data-lastframe-mask>{user.email}</span>      {/* stored as a skeleton block */}
<Toast data-lastframe-exclude />                   {/* never stored */}
```

- **Mask** with `data-lastframe-mask` or the `mask` option. Masking happens before the frame is written, so the real text and images never reach IndexedDB. Password field values are never stored.
- **Scope frames to the user** so a shared computer never shows the previous user's screen. Frames are only replayed for the scope that captured them.

  ```ts
  import { clearFrames, setScope } from 'lastframe';

  setScope(hash(user.id)); // after sign-in; use an opaque value
  // on sign-out:
  setScope(null);
  await clearFrames();
  ```

  Other open tabs never store the previous user's screen: a capture in progress is dropped when frames are cleared, and a tab whose scope was changed elsewhere stops capturing until it calls `setScope()` itself or reloads.

- **Version frames** with `version` so a deploy never replays an old UI.
- The overlay is sanitized on restore: scripts, frames, event handlers, links, form targets, and executable URLs are removed. It is marked `inert` and `aria-hidden`, and it swallows pointer events.
- With `images: 'copy'`, the pixels of unmasked images are stored in the frame and kept until the frame expires (`ttl`) or is deleted. Use `images: 'url'` to store only URLs; frames that already hold copies are then discarded.
- IndexedDB is not encrypted. Treat frames like anything else in same-origin storage.
- When several tabs capture the same route for the same user, Lastframe keeps the newest capture. If saving a new frame fails, an earlier valid frame can still appear on the next visit.

## API

### `lastframe` (core)

| Export                | Description                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------------------- |
| `ready(options?)`     | The live UI is on screen: remove the frame and start capturing. Options: `transition`, `root`. |
| `capture()`           | Capture the current page now, for example before `location.assign()`.                          |
| `onCapture(listener)` | Subscribe to captured frames. Returns an unsubscribe function.                                 |
| `setScope(scope)`     | Tie frames to an identity. `null` clears it.                                                   |
| `clearFrames()`       | Delete every stored frame.                                                                     |
| `stopCapture()`       | Stop automatic capture for this page load.                                                     |
| `getRestoredFrame()`  | `{ route, capturedAt, paintedAt }` of the frame painted on this load, or `null`.               |
| `getStatus()`         | `'pending' \| 'restoring' \| 'restored' \| 'live'`.                                            |

### `lastframe/react`

| Export                          | Description                                                                         |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| `createRoot(container, opts?)`  | Drop-in for `react-dom/client`. Extra options: `transition`, `waitForReady`.        |
| `useFrameReady(isReady = true)` | Mark the UI ready when `isReady` turns true. Only needed with `waitForReady: true`. |

### Styling hooks

- `html[data-lastframe="restored"]` is set while a frame is painted. Use it to hide your own HTML loading indicator.
- Inside the frame, the stand-in root carries `data-lastframe-frame`. Your CSS is captured with the frame, so `[data-lastframe-frame] .live-badge { display: none }` styles only the frame. The demo uses this to draw an afterimage on the headline while the frame is showing.

## When to use it

Consider a frequently reopened page where people read first and can safely see older content, such as a reference list. Skip pages where people click immediately or need current data. Lastframe restores a preview on a new document load. It does not replay previews during navigation within a running single-page app.

In [automated Chromium tests of Memos and the react-admin demo](./bench/default-install/README.md) (in Korean), both apps loaded data after the first render. The two-step React setup alone gave no consistent benefit. With a readiness signal, the target appeared 45–442 ms earlier across the four test conditions (median paired differences). The live controls became usable 7–28 ms later.

When the test clicked 250 ms after the target appeared, the preview blocked 21 of 28 clicks. On a throttled connection, waiting one second instead let the test open the correct item sooner in all 14 pairs. These delays were test inputs. Check the first click and time to complete a task in your own app. In [earlier tests](./bench/external-revisit/README.md) on a throttled connection, the gap between seeing and being able to click an item was about 0.3 seconds in Memos and 0.8 seconds in Vaultisse.

## Browser support

Any browser with IndexedDB, Shadow DOM, and `inert` (Chrome and Edge 102+, Firefox 112+, Safari 15.5+). The cross-fade uses the View Transitions API where available and falls back to an instant swap; it is skipped for users who prefer reduced motion.

## Debugging

Run the dev server and watch the console:

```
[lastframe] Painted /inbox (captured 41250 ms ago)
[lastframe] Live after 1840 ms on the frame
[lastframe] Captured /inbox (18.2 KiB)
```

Set `debug: true` in the plugin to keep these logs in a production build.

## Coming from FirstTx

Lastframe is the successor of `@firsttx/prepaint`. See the [migration guide](./docs/migration.md).

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md). Run the demo locally with `pnpm demo`.

## License

MIT © [joseph0926](https://github.com/joseph0926)
