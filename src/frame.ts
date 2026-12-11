import { warn } from './log';
import { normalizePathname, type ResolvedPolicy, type ResolvedRoute } from './policy';

export type FrameStyle = { type: 'inline'; css: string } | { type: 'external'; href: string };

/** Attributes and a few computed properties of `<html>` or `<body>` at capture time. */
export interface FrameShellNode {
  attrs: Record<string, string>;
  style: string;
}

/** One stored frame: the visual state of a route the last time the user saw it. */
export interface Frame {
  key: string;
  route: string;
  scope: string | null;
  version: string | null;
  mask: string;
  html: string;
  shell: { html: FrameShellNode; body: FrameShellNode };
  styles: FrameStyle[];
  fonts: string[];
  /** Images stored as copies in `html`. Missing in frames from 0.1.0. */
  imageCopies?: number;
  /** Format 1 retains the original candidates. Older copies cannot fall back. */
  imageCopyFormat?: 1;
  capturedAt: number;
}

export interface FrameCheck {
  policy: ResolvedPolicy;
  route: ResolvedRoute;
  key: string;
  scope: string | null;
  maskSignature: string;
  now: number;
}

export function frameKey(scope: string | null, route: string): string {
  return `${scope ?? ''}|${route}`;
}

/**
 * Once the app sets `window.__LASTFRAME_ROUTE__`, only its answer counts. Falling
 * back to the URL would store, or show, a frame under a route the app did not name.
 */
function overriddenRoute(
  override: Exclude<Window['__LASTFRAME_ROUTE__'], undefined>,
): string | null {
  // The declared type is what apps should give, not what a page is sure to hold.
  let value: unknown;
  try {
    value = typeof override === 'function' ? override() : override;
  } catch (error) {
    warn('window.__LASTFRAME_ROUTE__ threw, so no frame is stored or shown', error);
    return null;
  }
  if (typeof value === 'string' && value.startsWith('/')) return normalizePathname(value);
  if (value !== null) {
    const got = typeof value === 'string' ? JSON.stringify(value) : typeof value;
    warn(
      `window.__LASTFRAME_ROUTE__ gave ${got}, so no frame is stored or shown. Give a path that starts with "/", or null.`,
    );
  }
  return null;
}

/** The route of the screen on this page, or `null` when the app says there is none to store or show. */
export function currentRoute(): string | null {
  const override = window.__LASTFRAME_ROUTE__;
  if (override !== undefined) return overriddenRoute(override);
  try {
    const pathname = window.location.pathname;
    if (pathname) return normalizePathname(pathname);
  } catch {}
  return '/';
}

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export function frameBytes(frame: Pick<Frame, 'html' | 'styles' | 'fonts' | 'shell'>): number {
  return utf8Length(
    JSON.stringify([frame.html, frame.styles, frame.fonts, frame.shell.html, frame.shell.body]),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** IndexedDB content is outside our control, so every field is checked before use. */
export function isFrameShape(value: unknown): value is Frame {
  if (!isRecord(value)) return false;
  const shell = value.shell;
  return (
    typeof value.key === 'string' &&
    typeof value.route === 'string' &&
    (value.scope === null || typeof value.scope === 'string') &&
    (value.version === null || typeof value.version === 'string') &&
    typeof value.mask === 'string' &&
    typeof value.html === 'string' &&
    typeof value.capturedAt === 'number' &&
    (value.imageCopies === undefined || typeof value.imageCopies === 'number') &&
    Array.isArray(value.styles) &&
    Array.isArray(value.fonts) &&
    isRecord(shell) &&
    isRecord(shell.html) &&
    isRecord(shell.body)
  );
}

/**
 * The single rule for whether a stored frame may be shown. Boot uses it to decide
 * whether to paint, and pruning uses the inverse to decide what to delete.
 */
export function isFrameUsable(value: unknown, check: FrameCheck): value is Frame {
  if (!isFrameShape(value)) return false;
  const { policy } = check;
  if (value.key !== check.key || value.scope !== check.scope) return false;
  if (value.version !== policy.version) return false;
  if (value.mask !== check.maskSignature) return false;
  if (check.now - value.capturedAt > policy.ttl || value.capturedAt > check.now + 60_000) {
    return false;
  }
  if (!policy.styles && (value.styles.length > 0 || value.fonts.length > 0)) return false;
  if ((value.imageCopies ?? 0) > 0 && (policy.images === 'url' || value.imageCopyFormat !== 1))
    return false;
  return frameBytes(value) <= policy.maxBytes;
}
