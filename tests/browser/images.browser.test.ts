import { describe, expect, inject, it } from 'vitest';
import { boot } from '../../src/boot';
import { capture } from '../../src/capture';
import { PLACEHOLDER_SRC } from '../../src/images';
import { overlayShadow, readAllFrames, reload, startLiveApp } from '../helpers';

const origin = inject('imageOrigin');
let requestId = 0;

/** A fresh URL per call, so no test sees an image another test loaded. */
function imageUrl(path: '/plain.png' | '/cors.png'): string {
  requestId += 1;
  return `${origin}${path}?n=${requestId}`;
}

async function imagesLoaded(): Promise<void> {
  await Promise.all(Array.from(document.querySelectorAll('img'), (image) => image.decode()));
}

function storedImage(html: string, selector: string): HTMLImageElement {
  return new DOMParser()
    .parseFromString(html, 'text/html')
    .querySelector<HTMLImageElement>(selector)!;
}

async function naturalSize(src: string): Promise<[number, number]> {
  const image = new Image();
  image.src = src;
  await image.decode();
  return [image.naturalWidth, image.naturalHeight];
}

function requested(url: string): boolean {
  return performance.getEntriesByType('resource').some((entry) => entry.name === url);
}

const SIZE = 'style="display:block;width:100px;height:75px"';

describe('image copies in a real browser', () => {
  it('copies a CORS image and keeps the URL of a cross-origin image it cannot read', async () => {
    const plain = imageUrl('/plain.png');
    const cors = imageUrl('/cors.png');
    await startLiveApp(
      { routes: ['/'] },
      `<img class="plain" src="${plain}" ${SIZE}>` +
        `<img class="cors" src="${cors}" crossorigin="anonymous" ${SIZE}>`,
    );
    await imagesLoaded();

    await capture();

    const [frame] = await readAllFrames();
    const copy = storedImage(frame.html, '.cors').getAttribute('src')!;
    expect(storedImage(frame.html, '.plain').getAttribute('src')).toBe(plain);
    expect(copy).toMatch(/^data:image\/jpeg;base64,/);
    expect(await naturalSize(copy)).toEqual([100, 75]);
    expect(frame.imageCopies).toBe(1);
  });

  it('paints the copy on the next visit without requesting the original', async () => {
    const cors = imageUrl('/cors.png');
    await startLiveApp(
      { routes: ['/'] },
      `<img class="cors" src="${cors}" crossorigin="anonymous" ${SIZE}>`,
    );
    await imagesLoaded();
    await capture();
    await reload();
    performance.clearResourceTimings();

    await boot({ routes: ['/'] });

    const painted = overlayShadow()!.querySelector<HTMLImageElement>('.cors')!;
    await painted.decode();
    expect(painted.naturalWidth).toBe(100);
    expect(requested(cors)).toBe(false);
  });

  it('empties images the unscrolled frame would not show, using real layout', async () => {
    const top = imageUrl('/cors.png');
    const deep = imageUrl('/cors.png');
    await startLiveApp(
      { routes: ['/'] },
      `<img class="top" src="${top}" crossorigin="anonymous" ${SIZE}>` +
        `<div style="height:${window.innerHeight * 2}px"></div>` +
        `<img class="deep" src="${deep}" crossorigin="anonymous" ${SIZE}>` +
        `<div style="height:${window.innerHeight}px"></div>`,
    );
    await imagesLoaded();
    // Scrolled so that only the deep image is in the live viewport.
    window.scrollTo(0, window.innerHeight * 2);

    try {
      await capture();
    } finally {
      window.scrollTo(0, 0);
    }

    const [frame] = await readAllFrames();
    expect(storedImage(frame.html, '.top').getAttribute('src')).toMatch(/^data:image\/jpeg/);
    expect(storedImage(frame.html, '.deep').getAttribute('src')).toBe(PLACEHOLDER_SRC);
  });
});
