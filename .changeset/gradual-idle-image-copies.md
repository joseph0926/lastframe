---
'lastframe': patch
---

Copy images one per task during the idle capture, so encoding large originals no longer blocks input in one long task. A capture of the same route on hide, `pagehide`, or a direct `capture()` call still runs at once and takes precedence over an idle capture in progress, which is also dropped if the scope changes or frames are cleared meanwhile. A capture no longer replaces a newer frame of the same route that another tab stored meanwhile; `capture()` then resolves to `null`.
