---
'lastframe': minor
---

`window.__LASTFRAME_ROUTE__` is now documented, typed, and the only thing that names the screen once it is set. An app whose URL does not change between screens returns a path for the screen it opens on and `null` for the others, so a frame captured elsewhere is never painted over the next launch.

**Changed behavior.** When the value is set and its answer is not a path starting with `/` (`null`, a function that returns nothing, a string without the leading slash, another type, or a function that throws), no frame is stored and none is shown. Before, Lastframe fell back to the URL pathname in all of these cases and could store the wrong screen under it. Apps that do not set the value are unaffected.

The type of the global ships with `lastframe` and `lastframe/react`, and development builds log every unusable answer except `null`. Change `version` in the release that starts using the value, so frames captured before it are discarded.
