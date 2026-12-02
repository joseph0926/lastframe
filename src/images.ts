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
/** Covers a ` src=""` the copy may add to an image that had only `srcset`. */
const SRC_ATTRIBUTE_ALLOWANCE = 16;

/** An image inside the frame's visible area that has loaded, so it may be copied. */
export interface ImageCandidate {
  live: HTMLImageElement;
  clone: HTMLImageElement;
  /** Displayed size in CSS pixels. */
  width: number;
  height: number;
}

interface Offset {
  x: number;
  y: number;
}

const NO_OFFSET: Offset = { x: 0, y: 0 };

/** Reused across captures, so a capture on `pagehide` mostly skips encoding. */
const copies = new WeakMap<HTMLImageElement, { key: string; src: string | null }>();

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
    // A fixed element stays put while its ancestors scroll.
    if ((x !== 0 || y !== 0) && getComputedStyle(element).position !== 'fixed') {
      offset = { x, y };
    }
  }
  cache.set(element, offset);
  return offset;
}

function isInFrame(element: Element, rect: DOMRect, cache: Map<Element, Offset>): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  const { x, y } = scrolledBy(element, cache);
  const top = rect.top + y;
  const left = rect.left + x;
  return (
    top < window.innerHeight &&
    top + rect.height > 0 &&
    left < window.innerWidth &&
    left + rect.width > 0
  );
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

function setSource(image: HTMLImageElement, src: string): void {
  image.setAttribute('src', src);
  image.removeAttribute('srcset');
  image.removeAttribute('sizes');
  const parent = image.parentElement;
  if (parent?.tagName === 'PICTURE') {
    parent.querySelectorAll(':scope > source').forEach((source) => source.remove());
  }
}

/**
 * The placeholder has no size of its own, so the clone carries the displayed one:
 * attributes for an image sized by its content, and an aspect ratio for one with
 * a single dimension set in CSS.
 */
function replaceWithPlaceholder(image: HTMLImageElement, live: HTMLImageElement): void {
  const rect = live.getBoundingClientRect();
  setSource(image, PLACEHOLDER_SRC);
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

/**
 * Replaces images outside the frame's visible area with placeholders and returns
 * the loaded images inside it, in document order.
 */
export function prepareImages(
  clone: Element,
  pairs: Map<Element, HTMLImageElement>,
): ImageCandidate[] {
  const offsets = new Map<Element, Offset>();
  const candidates: ImageCandidate[] = [];
  for (const image of Array.from(clone.querySelectorAll('img'))) {
    const live = pairs.get(image);
    if (!live) continue;
    const rect = live.getBoundingClientRect();
    if (!isInFrame(live, rect, offsets)) {
      replaceWithPlaceholder(image, live);
    } else if (isLoaded(live)) {
      candidates.push({ live, clone: image, width: rect.width, height: rect.height });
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

/**
 * The copy keeps the image's aspect ratio and is just large enough to cover the
 * displayed box at one image pixel per CSS pixel, so `object-fit` still works.
 * It is never larger than the original.
 */
function readCopy(candidate: ImageCandidate): string | null {
  const { live, width, height } = candidate;
  const scale = Math.min(1, Math.max(width / live.naturalWidth, height / live.naturalHeight));
  const copyWidth = Math.max(1, Math.round(live.naturalWidth * scale));
  const copyHeight = Math.max(1, Math.round(live.naturalHeight * scale));
  const key = `${live.currentSrc || live.src} ${copyWidth}x${copyHeight}`;
  const cached = copies.get(live);
  if (cached?.key === key) return cached.src;
  const src = encode(live, copyWidth, copyHeight);
  copies.set(live, { key, src });
  return src;
}

/**
 * Replaces each candidate with its copy while the copies fit in `budget` bytes.
 * A candidate that cannot be read, or does not fit, keeps its URL. Returns the
 * number of copies.
 */
export function copyImages(candidates: ImageCandidate[], budget: number): number {
  let remaining = budget;
  let copied = 0;
  for (const candidate of candidates) {
    const src = readCopy(candidate);
    if (!src) continue;
    const cost = src.length + SRC_ATTRIBUTE_ALLOWANCE;
    if (cost > remaining) continue;
    remaining -= cost;
    setSource(candidate.clone, src);
    copied += 1;
  }
  return copied;
}
