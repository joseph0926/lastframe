import { COPY_ATTRIBUTE } from './image-copy';

/**
 * Images in a frame are stored as small copies when the page can read their
 * pixels, so painting a frame does not request and decode the originals again.
 * An image the page cannot read (cross-origin without CORS) keeps its URL.
 *
 * The frame is painted unscrolled and clipped to the viewport, so an image that
 * would land outside that area is replaced by an empty placeholder of the same
 * size and loads nothing.
 */

/** A 1x1 transparent GIF. It loads nothing, and the sanitizer accepts it. */
export const PLACEHOLDER_SRC =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const JPEG_QUALITY = 0.8;
const COPY_SRC = /^data:image\/(?:png|jpeg);base64,/;
/** An image inside the frame's visible area that has loaded, so it may be copied. */
export interface ImageCandidate {
  live: HTMLImageElement;
  clone: HTMLImageElement;
  /** The source the clone was taken with. */
  source: string;
  /** Displayed size in CSS pixels. */
  width: number;
  height: number;
}

interface Offset {
  x: number;
  y: number;
  sticky?: boolean;
}

const NO_OFFSET: Offset = { x: 0, y: 0 };

/** Reused across captures, so a capture on `pagehide` mostly skips encoding. */
let cacheScope: string | null = null;
let copies = new WeakMap<HTMLImageElement, { key: string; src: string | null }>();
/** Changes whenever the cached copies are dropped, so a capture in progress can tell. */
let copiesGeneration = 0;

export function clearImageCopies(): void {
  copies = new WeakMap();
  copiesGeneration += 1;
}

function forgetLoadedImage(this: HTMLImageElement): void {
  copies.delete(this);
}

/**
 * Must run before the clone is changed. Both trees have the same structure, so
 * the n-th image of one is the n-th of the other.
 */
export function pairImages(live: Element, clone: Element): Map<Element, HTMLImageElement> {
  const pairs = new Map<Element, HTMLImageElement>();
  const liveImages = live.querySelectorAll('img');
  const cloneImages = clone.querySelectorAll('img');
  if (liveImages.length !== cloneImages.length) return pairs;
  cloneImages.forEach((image, index) => pairs.set(image, liveImages[index]));
  return pairs;
}

/** How far the element's scrolling ancestors have moved it from where the frame paints it. */
function scrolledBy(element: Element, cache: Map<Element, Offset>): Offset {
  const cached = cache.get(element);
  if (cached) return cached;
  let offset = NO_OFFSET;
  const parent = element.parentElement;
  if (parent) {
    const above = scrolledBy(parent, cache);
    const x = above.x + parent.scrollLeft;
    const y = above.y + parent.scrollTop;
    if (x !== 0 || y !== 0 || above.sticky) {
      const position = getComputedStyle(element).position;
      // Scrolling can pin a sticky element at either edge of its container.
      // Its live rectangle no longer tells us where it was at scroll position zero.
      if (position !== 'fixed') offset = { x, y, sticky: position === 'sticky' || above.sticky };
    }
  }
  cache.set(element, offset);
  return offset;
}

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function clipBounds(
  element: Element | null,
  viewport: Bounds,
  offsets: Map<Element, Offset>,
  cache: Map<Element, Bounds>,
): Bounds {
  if (!element || element === document.documentElement) return viewport;
  const cached = cache.get(element);
  if (cached) return cached;
  const style = getComputedStyle(element);
  const parent =
    style.position === 'fixed' || style.position === 'absolute'
      ? viewport
      : clipBounds(element.parentElement, viewport, offsets, cache);
  const clipsX = ['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowX);
  const clipsY = ['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowY);
  let bounds = parent;
  if (style.display !== 'inline' && (clipsX || clipsY)) {
    const rect = element.getBoundingClientRect();
    const offset = scrolledBy(element, offsets);
    const top = rect.top + offset.y;
    const left = rect.left + offset.x;
    bounds = {
      left: clipsX ? Math.max(left, parent.left) : parent.left,
      right: clipsX ? Math.min(left + rect.width, parent.right) : parent.right,
      top: clipsY ? Math.max(top, parent.top) : parent.top,
      bottom: clipsY ? Math.min(top + rect.height, parent.bottom) : parent.bottom,
    };
  }
  cache.set(element, bounds);
  return bounds;
}

function layoutSize(live: HTMLImageElement, rect: DOMRect): { width: number; height: number } {
  const computed = getComputedStyle(live);
  const width = Number.parseFloat(computed.width);
  const height = Number.parseFloat(computed.height);
  return {
    width: Math.round(Number.isFinite(width) ? width : rect.width),
    height: Math.round(Number.isFinite(height) ? height : rect.height),
  };
}

/**
 * The placeholder has no size of its own, so the clone carries the displayed one:
 * attributes for an image sized by its content, and an aspect ratio for one with
 * a single dimension set in CSS.
 */
function replaceWithPlaceholder(image: HTMLImageElement, live: HTMLImageElement): void {
  const rect = live.getBoundingClientRect();
  image.setAttribute('srcset', PLACEHOLDER_SRC + ' 1x');
  if (image.parentElement?.tagName === 'PICTURE') {
    image.parentElement
      .querySelectorAll(':scope > source')
      .forEach((source) => source.removeAttribute('srcset'));
  }
  const { width, height } = layoutSize(live, rect);
  if (width <= 0 || height <= 0) return;
  if (!image.hasAttribute('width') && !image.hasAttribute('height')) {
    image.setAttribute('width', String(width));
    image.setAttribute('height', String(height));
  }
  const style = image.getAttribute('style')?.trim();
  const prefix = style ? `${style.replace(/;$/, '')};` : '';
  image.setAttribute('style', `${prefix}aspect-ratio:${width} / ${height}`);
}

function isLoaded(image: HTMLImageElement): boolean {
  return image.complete && image.naturalWidth > 0 && image.naturalHeight > 0;
}

function currentSource(image: HTMLImageElement): string {
  return image.currentSrc || image.src;
}

/**
 * Replaces images outside the frame's visible area with placeholders and returns
 * the loaded images inside it, in document order.
 */
export function prepareImages(
  clone: Element,
  pairs: Map<Element, HTMLImageElement>,
  layoutMayShift: boolean,
): ImageCandidate[] {
  const offsets = new Map<Element, Offset>();
  const clips = new Map<Element, Bounds>();
  const viewport = { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight };
  const candidates: ImageCandidate[] = [];
  for (const image of Array.from(clone.querySelectorAll('img'))) {
    image.removeAttribute(COPY_ATTRIBUTE);
    const live = pairs.get(image);
    if (!live) continue;
    const rect = live.getBoundingClientRect();
    const offset = scrolledBy(live, offsets);
    // Out-of-flow elements can escape an ancestor's clipping box.
    const position = getComputedStyle(live).position;
    const bounds =
      position === 'fixed' || position === 'absolute'
        ? viewport
        : clipBounds(live.parentElement, viewport, offsets, clips);
    const top = rect.top + offset.y;
    const left = rect.left + offset.x;
    const outside =
      top >= bounds.bottom ||
      top + rect.height <= bounds.top ||
      left >= bounds.right ||
      left + rect.width <= bounds.left;
    if (rect.width <= 0 || rect.height <= 0 || (!layoutMayShift && !offset.sticky && outside)) {
      replaceWithPlaceholder(image, live);
    } else if (isLoaded(live)) {
      candidates.push({
        live,
        clone: image,
        source: currentSource(live),
        width: rect.width,
        height: rect.height,
      });
    }
  }
  return candidates;
}

function hasTransparency(pixels: Uint8ClampedArray): boolean {
  for (let index = 3; index < pixels.length; index += 4) {
    if (pixels[index] < 255) return true;
  }
  return false;
}

/** Returns `null` when the page may not read the image's pixels. */
function encode(image: HTMLImageElement, width: number, height: number): string | null {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, width, height);
    // Throws a SecurityError when the image is cross-origin without CORS.
    const { data } = context.getImageData(0, 0, width, height);
    const type = hasTransparency(data) ? 'image/png' : 'image/jpeg';
    const src = canvas.toDataURL(type, JPEG_QUALITY);
    return COPY_SRC.test(src) ? src : null;
  } catch {
    return null;
  }
}

interface CopyRequest {
  key: string;
  width: number;
  height: number;
}

/**
 * The copy keeps the image's aspect ratio and is just large enough to cover the
 * displayed box at one image pixel per CSS pixel, so `object-fit` still works.
 * It is never larger than the original.
 *
 * Returns `null` when the image no longer shows what the clone was taken with.
 */
function copyRequest(candidate: ImageCandidate): CopyRequest | null {
  const { live, source, width, height } = candidate;
  if (!isLoaded(live) || currentSource(live) !== source) return null;
  const scale = Math.min(1, Math.max(width / live.naturalWidth, height / live.naturalHeight));
  const copyWidth = Math.max(1, Math.round(live.naturalWidth * scale));
  const copyHeight = Math.max(1, Math.round(live.naturalHeight * scale));
  return { key: `${source} ${copyWidth}x${copyHeight}`, width: copyWidth, height: copyHeight };
}

function needsEncoding(candidate: ImageCandidate): boolean {
  const request = copyRequest(candidate);
  return request !== null && copies.get(candidate.live)?.key !== request.key;
}

function readCopy(candidate: ImageCandidate): string | null {
  const request = copyRequest(candidate);
  if (!request) return null;
  const { live } = candidate;
  const cached = copies.get(live);
  if (cached?.key === request.key) return cached.src;
  const src = encode(live, request.width, request.height);
  // The same element can load fresh pixels from the same URL.
  live.addEventListener('load', forgetLoadedImage);
  live.addEventListener('error', forgetLoadedImage);
  copies.set(live, { key: request.key, src });
  return src;
}

/**
 * Replaces each candidate with its copy while the copies fit in `budget` bytes.
 * Pauses (yields) before each image it has to encode, so a caller can let the page
 * run in between. Returns the number of copies.
 */
function* fillCopies(
  candidates: ImageCandidate[],
  budget: number,
  scope: string | null,
): Generator<void, number, void> {
  if (cacheScope !== scope) {
    clearImageCopies();
    cacheScope = scope;
  }
  // Include the space, equals sign and two JSON-escaped quotes in frameBytes.
  const overhead = COPY_ATTRIBUTE.length + 6;
  let remaining = budget;
  let copied = 0;
  for (const candidate of candidates) {
    if (remaining <= overhead) break;
    if (needsEncoding(candidate)) yield;
    const src = readCopy(candidate);
    if (!src) continue;
    const cost = src.length + overhead;
    if (cost > remaining) continue;
    remaining -= cost;
    candidate.clone.setAttribute(COPY_ATTRIBUTE, src);
    copied += 1;
  }
  return copied;
}

/**
 * Replaces each candidate with its copy while the copies fit in `budget` bytes.
 * A candidate that cannot be read, or does not fit, keeps its URL. Returns the
 * number of copies.
 */
export function copyImages(
  candidates: ImageCandidate[],
  budget: number,
  scope: string | null,
): number {
  const steps = fillCopies(candidates, budget, scope);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Like {@link copyImages}, but encodes one image per task. Drawing a large original
 * can take tens of milliseconds, and doing all of them in one loop blocks input.
 *
 * Resolves to `null`, leaving the clone partly changed, when `wanted()` turns false
 * or the cached copies are dropped (scope change, `clearFrames`) in between.
 */
export async function copyImagesGradually(
  candidates: ImageCandidate[],
  budget: number,
  scope: string | null,
  wanted: () => boolean,
): Promise<number | null> {
  const steps = fillCopies(candidates, budget, scope);
  let step = steps.next();
  // Read after the first step, which may itself drop the copies of another scope.
  const generation = copiesGeneration;
  while (!step.done) {
    await nextTask();
    if (!wanted() || copiesGeneration !== generation) return null;
    step = steps.next();
  }
  return step.value;
}
