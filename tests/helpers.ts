import { onTestFinished } from 'vitest';
import { boot } from '../src/boot';
import { resetCapture } from '../src/capture';
import { resetChannel } from '../src/channel';
import type { Frame } from '../src/frame';
import type { LastframePolicy } from '../src/policy';
import { ready } from '../src/ready';
import { clearFrameStore, openDB } from '../src/storage';

export function navigate(pathname: string): void {
  window.history.replaceState(null, '', pathname);
}

export function renderApp(html: string): HTMLElement {
  const root = document.getElementById('root')!;
  root.innerHTML = html;
  return root;
}

/** First visit: boot finds nothing, the app renders and calls ready(). */
export async function startLiveApp(policy: LastframePolicy, html: string): Promise<void> {
  await boot(policy);
  renderApp(html);
  ready({ transition: false });
}

/**
 * Simulates a reload: page state is dropped, IndexedDB and localStorage stay,
 * and the DOM returns to the empty HTML shell.
 */
export async function reload(): Promise<void> {
  await resetCapture();
  resetChannel();
  document.getElementById('lastframe-overlay')?.remove();
  document.documentElement.removeAttribute('data-lastframe');
  document.body.innerHTML = '<div id="root"></div>';
}

/** Every stored frame, without the clear mark record that shares the store. */
export async function readAllFrames(): Promise<Frame[]> {
  const db = await openDB();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('frames', 'readonly').objectStore('frames').getAll();
      request.onsuccess = () => {
        const records = request.result as Array<{ key: string }>;
        resolve(records.filter((record) => record.key.includes('|')) as Frame[]);
      };
      request.onerror = () => reject(request.error ?? new Error('getAll failed'));
    });
  } finally {
    db.close();
  }
}

/**
 * Another tab with its connection already open, so its transactions start the
 * moment they are called, ordered against this page's as in the browser.
 */
export async function openAnotherTab() {
  const db = await openDB();
  onTestFinished(() => db.close());
  return {
    /** What `clearFrames()` does to storage. Unlike a clear in this tab, image copies stay. */
    clearFrames: () => clearFrameStore(db),
    /** What `clearFrames()` of Lastframe 0.2.2 and earlier does: it only empties the store. */
    emptyStore: () =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction('frames', 'readwrite');
        tx.objectStore('frames').clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('clear failed'));
      }),
  };
}

export async function putRawFrame(value: unknown): Promise<void> {
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('frames', 'readwrite');
      tx.objectStore('frames').put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('put failed'));
    });
  } finally {
    db.close();
  }
}

export function overlayShadow(): ShadowRoot | null {
  return document.getElementById('lastframe-overlay')?.shadowRoot ?? null;
}

export function flushIdle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Values of `window.__LASTFRAME_ROUTE__` that name no route. Typed loosely
 * because most of them are mistakes the declared type would reject.
 */
export const unusableRouteOverrides: Array<[description: string, override: unknown]> = [
  ['is null', null],
  ['returns null', () => null],
  ['is a path without a leading slash', 'favorites'],
  ['returns a path without a leading slash', () => 'favorites'],
  ['returns a number', () => 42],
  ['returns nothing', () => undefined],
  [
    'throws',
    () => {
      throw new Error('app state is not ready');
    },
  ],
];

export function setRouteOverride(override: unknown): void {
  (window as { __LASTFRAME_ROUTE__?: unknown }).__LASTFRAME_ROUTE__ = override;
}
