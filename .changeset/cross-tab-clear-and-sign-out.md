---
'lastframe': patch
---

A capture in progress no longer stores its frame after another tab calls `clearFrames()`, which 0.2.2 did for an idle capture copying images. The clear and a mark that captures check before writing now change in one IndexedDB transaction; the database version stays the same. A tab whose scope was changed by another tab, such as on sign-out, no longer captures the previous user's screen under the new scope; it captures again once it calls `setScope()` itself or reloads.
