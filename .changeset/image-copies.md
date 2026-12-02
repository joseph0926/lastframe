---
'lastframe': minor
---

Frames store images as small copies instead of URLs.

- Each `<img>` the page can read is stored as a JPEG copy (PNG when it has transparent pixels) at its displayed size, so painting a frame no longer requests and decodes the originals. An image the page cannot read, such as a cross-origin image without CORS, keeps its URL.
- Copies only use the room the rest of the frame leaves under `maxBytes`; images that do not fit keep their URLs.
- Images the unscrolled frame would not show are stored as empty placeholders of the same size and are not requested.
- New option `images: 'copy' | 'url'` (default `'copy'`). `'url'` stores only URLs, as before, and discards stored frames that hold copies.
