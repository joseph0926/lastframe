import { describe, expect, inject, it } from 'vitest';
import { boot } from '../../src/boot';
import { capture } from '../../src/capture';
import { COPY_ATTRIBUTE } from '../../src/image-copy';
import { PLACEHOLDER_SRC } from '../../src/images';
import { overlayShadow, putRawFrame, readAllFrames, reload, startLiveApp } from '../helpers';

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
    const copy = storedImage(frame.html, '.cors').getAttribute(COPY_ATTRIBUTE)!;
    expect(storedImage(frame.html, '.plain').getAttribute('src')).toBe(plain);
    expect(copy).toMatch(/^data:image\/jpeg;base64,/);
    expect(await naturalSize(copy)).toEqual([100, 75]);
    expect(frame.imageCopies).toBe(1);
  });

  it('copies a CORS-enabled image only when the app loaded it with crossorigin', async () => {
    const original = imageUrl('/cors.png');
    const readable = imageUrl('/cors.png');
    await startLiveApp(
      { routes: ['/'] },
      `<img class="original" src="${original}" ${SIZE}>` +
        `<img class="readable" crossorigin="anonymous" src="${readable}" ${SIZE}>`,
    );
    await imagesLoaded();
    performance.clearResourceTimings();

    await capture();
    const [frame] = await readAllFrames();
    expect(frame.imageCopies).toBe(1);
    expect(requested(original)).toBe(false);
    expect(document.querySelector('.original')!.hasAttribute('crossorigin')).toBe(false);

    await reload();
    await boot({ routes: ['/'] });
    const shadow = overlayShadow()!;
    const fromUrl = shadow.querySelector<HTMLImageElement>('.original')!;
    const fromCopy = shadow.querySelector<HTMLImageElement>('.readable')!;
    await Promise.all([fromUrl.decode(), fromCopy.decode()]);
    expect(fromUrl.currentSrc).toBe(original);
    expect(fromUrl.naturalWidth).toBe(400);
    expect(fromCopy.currentSrc).toMatch(/^data:image\/jpeg;base64,/);
    expect(fromCopy.naturalWidth).toBe(100);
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
    expect(painted.matches('img[src="' + cors + '"]')).toBe(true);
    expect(requested(cors)).toBe(false);
  });

  it('uses the original picture candidate when a stored copy fails', async () => {
    const fallback = imageUrl('/plain.png');
    const chosen = imageUrl('/cors.png');
    await startLiveApp(
      { routes: ['/'] },
      `<picture><source srcset="${chosen} 1x"><img src="${fallback}" crossorigin="anonymous" sizes="100px" ${SIZE}></picture>`,
    );
    await imagesLoaded();
    await capture();
    // End the live visit before editing its stored frame so idle capture cannot replace it.
    await reload();
    const [frame] = await readAllFrames();
    expect(frame.imageCopies).toBe(1);
    const doc = new DOMParser().parseFromString(frame.html, 'text/html');
    doc.querySelector('img')!.setAttribute(COPY_ATTRIBUTE, 'data:image/jpeg;base64,AAAA');
    await putRawFrame({ ...frame, html: doc.body.innerHTML });
    await boot({ routes: ['/'] });
    const image = overlayShadow()!.querySelector('img')!;
    await expect.poll(() => image.complete && image.naturalWidth).toBe(400);
    expect(image.currentSrc).toBe(chosen);
    expect(image.src).toBe(fallback);
    expect(image.sizes).toBe('100px');
  });

  it('keeps a sticky logo after scrolling and skips an image clipped inside the viewport', async () => {
    const url = imageUrl('/cors.png');
    await startLiveApp(
      { routes: ['/'] },
      `<header style="position:sticky;top:0"><img class="logo" src="${url}" crossorigin="anonymous" ${SIZE}></header><div style="overflow:hidden;height:40px"><div style="height:70px"></div><img class="clipped" src="${url}" ${SIZE}></div><div style="height:400vh"></div>`,
    );
    await imagesLoaded();
    window.scrollTo(0, innerHeight * 2);
    try {
      await capture();
    } finally {
      window.scrollTo(0, 0);
    }
    const [frame] = await readAllFrames();
    expect(storedImage(frame.html, '.logo').hasAttribute(COPY_ATTRIBUTE)).toBe(true);
    expect(storedImage(frame.html, '.clipped').srcset).toBe(PLACEHOLDER_SRC + ' 1x');
  });

  it('keeps an image moved into view by removing an excluded banner', async () => {
    const url = imageUrl('/cors.png');
    await startLiveApp(
      { routes: ['/'] },
      `<div data-lastframe-exclude style="height:150vh"></div><img src="${url}" crossorigin="anonymous" ${SIZE}>`,
    );
    await imagesLoaded();
    await capture();
    await reload();
    await boot({ routes: ['/'] });
    const image = overlayShadow()!.querySelector('img')!;
    await image.decode();
    expect(image.getBoundingClientRect().top).toBeLessThan(innerHeight);
    expect(image.naturalWidth).toBe(100);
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
    expect(storedImage(frame.html, '.top').getAttribute(COPY_ATTRIBUTE)).toMatch(
      /^data:image\/jpeg/,
    );
    expect(storedImage(frame.html, '.deep').getAttribute('srcset')).toBe(PLACEHOLDER_SRC + ' 1x');
  });
});
