import { getChannel } from './channel';
import { collectStyles } from './css';
import { currentRoute, frameBytes, frameKey, type Frame, type FrameShellNode } from './frame';
import {
  copyImages,
  copyImagesGradually,
  pairImages,
  prepareImages,
  type ImageCandidate,
} from './images';
import { debug, warn } from './log';
import { applyMask, measureMedia, needsMediaSizes, removeExcluded, type MediaSize } from './mask';
import { matchRoute, maskSignature } from './policy';
import { isEventHandlerAttribute } from './sanitize';
import { adoptStoredScope, isPageScope, readScope } from './scope';
import { deleteLegacyDatabase, openDB, pruneFrames, readClearMark, writeFrame } from './storage';

export type CapturedFrame = Pick<Frame, 'route' | 'capturedAt'> & { bytes: number };

type CaptureListener = (frame: CapturedFrame) => void;

const IDLE_CAPTURE_TIMEOUT = 2000;

/**
 * Inherited and canvas-level properties of `<html>` and `<body>` are copied as
 * computed values, so the frame looks right even when the page's own CSS has not
 * loaded yet at boot.
 */
const SHELL_PROPERTIES = [
  'background-color',
  'color',
  'color-scheme',
  'font-family',
  'font-size',
  'font-weight',
  'line-height',
  'letter-spacing',
  'margin',
  'padding',
] as const;

const listeners = new Set<CaptureListener>();
let captureRoot: Element | null = null;
let dbPromise: Promise<IDBDatabase> | null = null;
/** The open connection of `dbPromise`, for reads that must start synchronously. */
let connection: IDBDatabase | null = null;
let stopListening: (() => void) | null = null;
let captureCount = 0;
/**
 * The latest capture of each frame key, so an idle capture still copying images
 * knows a later capture of the same frame has overtaken it.
 */
const latestCaptures = new Map<string, number>();

function getDB(): Promise<IDBDatabase> {
  // One connection for the page's lifetime: on `pagehide` there is no time to open one.
  if (!dbPromise) {
    const opening = openDB().then((db) => {
      const forget = () => {
        if (dbPromise === opening) dbPromise = null;
        if (connection === db) connection = null;
      };
      db.addEventListener('close', forget);
      db.addEventListener('versionchange', forget);
      if (dbPromise === opening) connection = db;
      return db;
    });
    opening.catch(() => {
      if (dbPromise === opening) dbPromise = null;
    });
    dbPromise = opening;
  }
  return dbPromise;
}

function readShellNode(element: Element): FrameShellNode {
  const attrs: Record<string, string> = {};
  for (const attribute of Array.from(element.attributes)) {
    if (attribute.name === 'style' || isEventHandlerAttribute(attribute.name)) continue;
    if (attribute.name.startsWith('data-lastframe')) continue;
    attrs[attribute.name] = attribute.value;
  }
  let style = '';
  try {
    const computed = getComputedStyle(element);
    for (const property of SHELL_PROPERTIES) {
      const value = computed.getPropertyValue(property);
      if (value) style += `${property}:${value};`;
    }
  } catch {}
  return { attrs, style };
}

function readShell(): Frame['shell'] {
  const html = readShellNode(document.documentElement);
  const body = readShellNode(document.body);
  // The canvas takes the body background when <html> has none.
  if (/background-color:(?:transparent|rgba\(0, 0, 0, 0\));/.test(html.style)) {
    const bodyBackground = /background-color:([^;]+);/.exec(body.style)?.[1];
    if (bodyBackground) {
      html.style = html.style.replace(
        /background-color:[^;]+;/,
        `background-color:${bodyBackground};`,
      );
    }
  }
  return { html, body };
}

function resolveRoot(selector: string): Element | null {
  if (captureRoot?.isConnected) return captureRoot;
  try {
    return document.querySelector(selector);
  } catch {
    return null;
  }
}

/**
 * Returns the clone to store, with images outside the frame's visible area already
 * replaced, and the images that may still be stored as copies.
 */
function prepareRoot(
  root: Element,
  mask: boolean | string[],
  exclude: string[],
): { clone: Element; images: ImageCandidate[] } {
  const clone = root.cloneNode(true) as Element;
  const sizes = needsMediaSizes(clone, mask)
    ? measureMedia(root, clone)
    : new Map<Element, MediaSize>();
  const imagePairs = pairImages(root, clone);
  const layoutMayShift = removeExcluded(clone, exclude);
  applyMask(clone, mask, sizes);
  clone.querySelectorAll('input[type="password" i]').forEach((input) => {
    input.removeAttribute('value');
  });
  for (const element of [clone, ...Array.from(clone.querySelectorAll('*'))]) {
    for (const attribute of Array.from(element.attributes)) {
      if (isEventHandlerAttribute(attribute.name)) element.removeAttribute(attribute.name);
    }
  }
  return { clone, images: prepareImages(clone, imagePairs, layoutMayShift) };
}

/**
 * Captures the current page as a frame right now. Lastframe already captures on
 * its own when the page is hidden and while idle; call this before navigations it
 * cannot see, such as `location.assign()`.
 *
 * Resolves to `null` when the page is not eligible: the app has not called
 * `ready()`, the route is not in the policy, `window.__LASTFRAME_ROUTE__` gives no
 * route, or the frame is too large. It also resolves to `null` when another tab
 * has meanwhile stored a newer frame of the same route, which is kept, cleared the
 * frames, or changed the scope.
 */
export function capture(): Promise<CapturedFrame | null> {
  return captureFrame(false);
}

/**
 * Any capture is dropped when, before it is written, the scope changes or the
 * frames are cleared in any tab. With `gradual`, images are copied one per task,
 * and the capture is also dropped when a later capture of the same frame starts or
 * capturing stops. Without it, the frame is taken in one go, as `pagehide` requires.
 */
async function captureFrame(gradual: boolean): Promise<CapturedFrame | null> {
  // An idle capture can wait for the connection, so it reads the clear mark before
  // cloning the page even right after `ready()`.
  if (gradual && !connection) await getDB().catch(() => {});
  const channel = getChannel();
  const policy = channel.policy;
  if (channel.status !== 'live' || !policy) return null;

  const route = currentRoute();
  if (route === null) return null;
  const rule = matchRoute(policy, route);
  if (!rule) return null;

  const root = resolveRoot(policy.root);
  if (!root || !document.body) {
    warn(`Root element ${policy.root} was not found; nothing captured`);
    return null;
  }

  const scope = readScope();
  if (!isPageScope(scope)) {
    debug(`Another tab changed the scope; ${route} still shows the previous one, not captured`);
    return null;
  }
  // Read before the page is cloned, so a clear in any tab ordered after this read
  // stops the frame from being written. A hide or `pagehide` capture before the
  // connection is open reads it a moment after the clone instead.
  const clearMark = connection ? readClearMark(connection) : getDB().then(readClearMark);
  clearMark.catch(() => {});
  const unchanged = () => readScope() === scope;
  const key = frameKey(scope, route);
  const id = ++captureCount;
  latestCaptures.set(key, id);
  const wanted = gradual ? () => latestCaptures.get(key) === id && unchanged() : unchanged;
  let frame: Frame;
  let bytes: number;
  try {
    const { styles, fonts } = policy.styles ? collectStyles() : { styles: [], fonts: [] };
    const { clone, images } = prepareRoot(root, rule.mask, policy.exclude);
    frame = {
      key,
      route,
      scope,
      version: policy.version,
      mask: maskSignature(rule.mask),
      html: clone.outerHTML,
      shell: readShell(),
      styles,
      fonts,
      imageCopies: 0,
      capturedAt: Date.now(),
    };
    bytes = frameBytes(frame);
    if (policy.images === 'copy' && bytes < policy.maxBytes && images.length > 0) {
      // Copies get the room the rest of the frame leaves under maxBytes.
      const budget = policy.maxBytes - bytes;
      const copied = gradual
        ? await copyImagesGradually(images, budget, scope, wanted)
        : copyImages(images, budget, scope);
      if (copied === null) return null;
      if (copied > 0) {
        frame.html = clone.outerHTML;
        frame.imageCopies = copied;
        frame.imageCopyFormat = 1;
        bytes = frameBytes(frame);
      }
    }
  } catch (error) {
    warn(`Failed to serialize ${route}`, error);
    return null;
  }

  if (bytes > policy.maxBytes) {
    warn(`Frame for ${route} is ${bytes} bytes, over maxBytes (${policy.maxBytes}); skipped`);
    return null;
  }

  try {
    const result = await writeFrame(await getDB(), frame, await clearMark, wanted);
    if (result === 'kept-newer') debug(`Kept a newer frame for ${route} stored by another tab`);
    if (result === 'cleared') debug(`Frames were cleared while ${route} was captured; skipped`);
    if (result !== 'written') return null;
  } catch (error) {
    warn(`Failed to store the frame for ${route}`, error);
    return null;
  }

  const captured: CapturedFrame = { route, capturedAt: frame.capturedAt, bytes };
  const copies = frame.imageCopies ? `, ${frame.imageCopies} image copies` : '';
  debug(`Captured ${route} (${(bytes / 1024).toFixed(1)} KiB${copies})`);
  listeners.forEach((listener) => listener(captured));
  return captured;
}

/** Subscribes to captured frames. Returns an unsubscribe function. */
export function onCapture(listener: CaptureListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function pruneInBackground(): Promise<void> {
  const policy = getChannel().policy;
  deleteLegacyDatabase();
  try {
    const deleted = await pruneFrames(await getDB(), policy, readScope());
    if (deleted > 0) debug(`Pruned ${deleted} frame(s) the current policy would not show`);
  } catch (error) {
    warn('Failed to prune frames', error);
  }
}

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

/**
 * Registers the automatic capture triggers: once while idle after the app is
 * ready, whenever the page becomes hidden, and on `pagehide`. Called by `ready()`.
 * Calling it again only updates the root element.
 */
export function startCapture(root?: Element | null): void {
  if (root) captureRoot = root;
  if (stopListening) return;
  adoptStoredScope();

  const idleWindow = window as IdleWindow;
  let inFlight: Promise<unknown> | null = null;
  let idleHandle: number | null = null;

  const save = () => {
    if (inFlight) return;
    inFlight = capture().finally(() => (inFlight = null));
  };

  const scheduleIdle = () => {
    if (idleHandle !== null) return;
    const run = () => {
      idleHandle = null;
      // Hidden and pagehide captures still run meanwhile, and overtake this one.
      void captureFrame(true);
    };
    idleHandle = idleWindow.requestIdleCallback
      ? idleWindow.requestIdleCallback(run, { timeout: IDLE_CAPTURE_TIMEOUT })
      : window.setTimeout(run, IDLE_CAPTURE_TIMEOUT);
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') save();
    else scheduleIdle();
  };

  document.addEventListener('visibilitychange', onVisibilityChange, { capture: true });
  window.addEventListener('pagehide', save, { capture: true });
  window.addEventListener('pageshow', scheduleIdle, { capture: true });
  scheduleIdle();
  void pruneInBackground();

  stopListening = () => {
    latestCaptures.clear();
    if (idleHandle !== null) {
      if (idleWindow.cancelIdleCallback) idleWindow.cancelIdleCallback(idleHandle);
      else window.clearTimeout(idleHandle);
    }
    document.removeEventListener('visibilitychange', onVisibilityChange, { capture: true });
    window.removeEventListener('pagehide', save, { capture: true });
    window.removeEventListener('pageshow', scheduleIdle, { capture: true });
  };
}

/** Removes the automatic capture triggers registered by `ready()`. */
export function stopCapture(): void {
  stopListening?.();
  stopListening = null;
  captureRoot = null;
}

/** Test helper: drops the cached connection and listeners between tests. */
export async function resetCapture(): Promise<void> {
  stopCapture();
  listeners.clear();
  const pending = dbPromise;
  dbPromise = null;
  connection = null;
  try {
    (await pending)?.close();
  } catch {}
}
