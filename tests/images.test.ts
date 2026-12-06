import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { boot } from '../src/boot';
import { capture, onCapture } from '../src/capture';
import { COPY_ATTRIBUTE } from '../src/image-copy';
import { PLACEHOLDER_SRC } from '../src/images';
import type { LastframePolicy } from '../src/policy';
import {
  openAnotherTab,
  overlayShadow,
  putRawFrame,
  readAllFrames,
  reload,
  startLiveApp,
} from './helpers';

/**
 * jsdom has no layout, no image decoding, and no canvas, so each test states where
 * its images are and how large they are, and the canvas below stands in for the
 * browser's: it refuses to read pixels drawn from a `tainted` source.
 */
interface ImageSetup {
  top?: number;
  left?: number;
  width?: number;
  height?: number;
  natural?: [number, number];
  complete?: boolean;
}

function layOut(selector: string, setup: ImageSetup): HTMLImageElement {
  const image = document.querySelector<HTMLImageElement>(selector)!;
  const { top = 0, left = 0, width = 100, height = 75 } = setup;
  const [naturalWidth, naturalHeight] = setup.natural ?? [400, 300];
  const complete = setup.complete ?? true;
  const rect = { top, left, width, height, right: left + width, bottom: top + height };
  image.getBoundingClientRect = () => ({ ...rect, x: left, y: top, toJSON: () => rect });
  Object.defineProperty(image, 'complete', { value: complete });
  Object.defineProperty(image, 'naturalWidth', { value: complete ? naturalWidth : 0 });
  Object.defineProperty(image, 'naturalHeight', { value: complete ? naturalHeight : 0 });
  return image;
}

interface CanvasSetup {
  tainted?: string[];
  transparent?: string[];
}

function fakeCanvas({ tainted = [], transparent = [] }: CanvasSetup = {}) {
  const drawn: Array<{ src: string; width: number; height: number }> = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => {
    let source = '';
    return {
      drawImage(image: HTMLImageElement, _x: number, _y: number, width: number, height: number) {
        source = image.getAttribute('src') ?? '';
        drawn.push({ src: source, width, height });
      },
      getImageData(_x: number, _y: number, width: number, height: number) {
        if (tainted.includes(source)) {
          throw new DOMException('The canvas has been tainted', 'SecurityError');
        }
        const data = new Uint8ClampedArray(width * height * 4).fill(255);
        if (transparent.includes(source)) data[3] = 0;
        return { data };
      },
    };
  }) as never);
  // Four base64 characters per pixel keeps sizes easy to reason about in budget tests.
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (
    this: HTMLCanvasElement,
    type = 'image/png',
  ) {
    return `data:${type};base64,${'A'.repeat(4 * this.width * this.height)}`;
  });
  return drawn;
}

async function storedHTML(): Promise<string> {
  const [frame] = await readAllFrames();
  return frame.html;
}

function storedImage(html: string, selector: string): HTMLImageElement {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return doc.querySelector<HTMLImageElement>(selector)!;
}

async function captureWith(
  policy: LastframePolicy,
  html: string,
  setups: Record<string, ImageSetup>,
) {
  await startLiveApp(policy, html);
  for (const [selector, setup] of Object.entries(setups)) layOut(selector, setup);
  return capture();
}

describe('image copies', () => {
  it('stores a readable image as a copy sized to how it was displayed', async () => {
    const drawn = fakeCanvas();

    await captureWith({ routes: ['/'] }, '<img class="photo" src="/photo.jpg" alt="Lake">', {
      '.photo': { width: 100, height: 75, natural: [4000, 3000] },
    });

    const [frame] = await readAllFrames();
    const image = storedImage(frame.html, '.photo');
    expect(drawn).toEqual([{ src: '/photo.jpg', width: 100, height: 75 }]);
    expect(image.getAttribute(COPY_ATTRIBUTE)).toMatch(/^data:image\/jpeg;base64,A+$/);
    expect(image.getAttribute('alt')).toBe('Lake');
    expect(frame.imageCopies).toBe(1);
  });

  it('keeps the aspect ratio and covers the displayed box when the image is cropped', async () => {
    const drawn = fakeCanvas();

    await captureWith({ routes: ['/'] }, '<img class="cover" src="/wide.jpg">', {
      '.cover': { width: 100, height: 100, natural: [400, 200] },
    });

    expect(drawn).toEqual([{ src: '/wide.jpg', width: 200, height: 100 }]);
  });

  it('never makes a copy larger than the original', async () => {
    const drawn = fakeCanvas();

    await captureWith({ routes: ['/'] }, '<img class="icon" src="/icon.jpg">', {
      '.icon': { width: 200, height: 200, natural: [32, 32] },
    });

    expect(drawn).toEqual([{ src: '/icon.jpg', width: 32, height: 32 }]);
  });

  it('keeps the URL of an image whose pixels the page cannot read, and copies the rest', async () => {
    fakeCanvas({ tainted: ['https://cdn.example/avatar.jpg'] });

    await captureWith(
      { routes: ['/'] },
      '<img class="avatar" src="https://cdn.example/avatar.jpg" srcset="https://cdn.example/avatar@2x.jpg 2x">' +
        '<img class="logo" src="/logo.jpg">',
      { '.avatar': {}, '.logo': { left: 120 } },
    );

    const [frame] = await readAllFrames();
    const avatar = storedImage(frame.html, '.avatar');
    expect(avatar.getAttribute('src')).toBe('https://cdn.example/avatar.jpg');
    expect(avatar.getAttribute('srcset')).toBe('https://cdn.example/avatar@2x.jpg 2x');
    expect(storedImage(frame.html, '.logo').getAttribute(COPY_ATTRIBUTE)).toMatch(
      /^data:image\/jpeg/,
    );
    expect(frame.imageCopies).toBe(1);
  });

  it('keeps the URL of an image that has not loaded', async () => {
    const drawn = fakeCanvas();

    await captureWith({ routes: ['/'] }, '<img class="late" src="/late.jpg">', {
      '.late': { complete: false },
    });

    expect(drawn).toEqual([]);
    expect(storedImage(await storedHTML(), '.late').getAttribute('src')).toBe('/late.jpg');
  });

  it('stores images with transparent pixels as PNG', async () => {
    fakeCanvas({ transparent: ['/badge.png'] });

    await captureWith({ routes: ['/'] }, '<img class="badge" src="/badge.png">', { '.badge': {} });

    expect(storedImage(await storedHTML(), '.badge').getAttribute(COPY_ATTRIBUTE)).toMatch(
      /^data:image\/png;base64,/,
    );
  });

  it('retains original responsive candidates for restore-time fallback', async () => {
    fakeCanvas();

    await captureWith(
      { routes: ['/'] },
      '<picture><source srcset="/hero.avif" type="image/avif">' +
        '<img class="hero" src="/hero.jpg" srcset="/hero-2x.jpg 2x" sizes="100px"></picture>',
      { '.hero': {} },
    );

    const html = await storedHTML();
    const hero = storedImage(html, '.hero');
    expect(html).toContain('/hero.avif');
    expect(hero.getAttribute('srcset')).toBe('/hero-2x.jpg 2x');
    expect(hero.getAttribute('sizes')).toBe('100px');
    expect(hero.getAttribute(COPY_ATTRIBUTE)).toMatch(/^data:image/);
  });

  it('never copies masked images', async () => {
    const drawn = fakeCanvas();

    await captureWith({ routes: ['/'], mask: true }, '<img class="face" src="/face.jpg">', {
      '.face': {},
    });

    expect(drawn).toEqual([]);
    expect(await storedHTML()).not.toContain('face.jpg');
  });

  it('reuses the copy on the next capture instead of encoding again', async () => {
    const drawn = fakeCanvas();
    await captureWith({ routes: ['/'] }, '<img class="photo" src="/photo.jpg">', { '.photo': {} });

    await capture();

    expect(drawn).toHaveLength(1);
  });

  it('reads fresh pixels after a reload, scope change, or clearing stored frames', async () => {
    const { clearFrames, setScope } = await import('../src/index');
    const drawn = fakeCanvas();
    await captureWith({ routes: ['/'] }, '<img class="photo" src="/avatar">', { '.photo': {} });
    document.querySelector('.photo')!.dispatchEvent(new Event('load'));
    await capture();
    setScope('next');
    await capture();
    await clearFrames();
    await capture();
    expect(drawn).toHaveLength(4);
  });

  it('skips legacy copies whose original source cannot be recovered', async () => {
    fakeCanvas();
    await captureWith({ routes: ['/'] }, '<img class="photo" src="/photo.jpg">', { '.photo': {} });
    // End the live visit before editing its stored frame so idle capture cannot replace it.
    await reload();
    const [frame] = await readAllFrames();
    expect(frame.imageCopies).toBe(1);
    delete frame.imageCopyFormat;
    frame.html = '<div id="root"><img src="data:image/jpeg;base64,AAAA"></div>';
    await putRawFrame(frame);
    await boot({ routes: ['/'] });
    expect(overlayShadow()).toBeNull();
  });

  it('paints the copy on the next visit', async () => {
    fakeCanvas();
    await captureWith({ routes: ['/'] }, '<img class="photo" src="/photo.jpg">', { '.photo': {} });
    await reload();

    await boot({ routes: ['/'] });

    const painted = overlayShadow()?.querySelector('.photo');
    expect(painted?.getAttribute('srcset')).toMatch(/^data:image\/jpeg;base64,/);
  });
});

describe('idle capture', () => {
  /** Holds the idle callback that `ready()` schedules, so the test decides when it runs. */
  function holdIdleCallback(): () => void {
    const callbacks: Array<() => void> = [];
    vi.stubGlobal('requestIdleCallback', (callback: () => void) => callbacks.push(callback));
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    return () => callbacks.splice(0).forEach((callback) => callback());
  }

  const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
  const twoPhotos =
    '<p class="text">Inbox</p><img class="a" src="/a.jpg"><img class="b" src="/b.jpg">';

  async function startWithTwoPhotos(routes = ['/']): Promise<() => void> {
    const runIdle = holdIdleCallback();
    await startLiveApp({ routes }, twoPhotos);
    // Opens to one database complete in request order, so once this read is done,
    // the connection `ready()` requested is open, as it is when idle time comes.
    await readAllFrames();
    layOut('.a', {});
    layOut('.b', { left: 120 });
    return runIdle;
  }

  it('encodes one image per task, so the page can respond in between', async () => {
    const drawn = fakeCanvas();
    const runIdle = await startWithTwoPhotos();
    const captured = new Promise((resolve) => onCapture(resolve));

    runIdle();
    expect(drawn).toHaveLength(0);
    await nextTask();
    expect(drawn).toHaveLength(1);
    await nextTask();
    expect(drawn).toHaveLength(2);

    await captured;
    const html = await storedHTML();
    expect(storedImage(html, '.a').getAttribute(COPY_ATTRIBUTE)).toMatch(/^data:image\/jpeg/);
    expect(storedImage(html, '.b').getAttribute(COPY_ATTRIBUTE)).toMatch(/^data:image\/jpeg/);
  });

  it('gives way to a capture that starts meanwhile, so an older frame never overwrites it', async () => {
    fakeCanvas();
    const runIdle = await startWithTwoPhotos();

    runIdle();
    document.querySelector('.text')!.textContent = 'Archive';
    window.dispatchEvent(new Event('pagehide'));
    await settle();

    const frames = await readAllFrames();
    expect(frames).toHaveLength(1);
    expect(frames[0].html).toContain('Archive');
    expect(frames[0].imageCopies).toBe(2);
  });

  it('stores nothing when another tab changes the scope meanwhile', async () => {
    fakeCanvas();
    const runIdle = await startWithTwoPhotos();

    runIdle();
    window.localStorage.setItem('lastframe:scope', 'next');
    await settle();

    expect(await readAllFrames()).toEqual([]);
  });

  it('stores nothing when frames are cleared meanwhile', async () => {
    const { clearFrames } = await import('../src/index');
    fakeCanvas();
    const runIdle = await startWithTwoPhotos();

    runIdle();
    await clearFrames();
    await settle();

    expect(await readAllFrames()).toEqual([]);
  });

  it('stores nothing when another tab clears frames meanwhile', async () => {
    fakeCanvas();
    const other = await openAnotherTab();
    const runIdle = await startWithTwoPhotos();

    runIdle();
    await other.clearFrames();
    await settle();

    expect(await readAllFrames()).toEqual([]);
  });

  it('never stores the screen from before a clear when idle time comes before storage opens', async () => {
    fakeCanvas();
    const other = await openAnotherTab();
    const runIdle = holdIdleCallback();
    await startLiveApp({ routes: ['/'] }, twoPhotos);
    layOut('.a', {});
    layOut('.b', { left: 120 });

    runIdle();
    document.querySelector('.text')!.textContent = 'Signed out';
    await other.clearFrames();
    await settle();

    const frames = await readAllFrames();
    expect(frames.every(({ html }) => html.includes('Signed out'))).toBe(true);
  });

  it('keeps going when a route outside the policy is captured meanwhile', async () => {
    fakeCanvas();
    const runIdle = await startWithTwoPhotos();

    runIdle();
    window.history.pushState(null, '', '/other');
    expect(await capture()).toBeNull();
    await settle();

    const frames = await readAllFrames();
    expect(frames.map(({ route }) => route)).toEqual(['/']);
    expect(frames[0].imageCopies).toBe(2);
  });

  it('keeps going when another route is captured meanwhile', async () => {
    fakeCanvas();
    const runIdle = await startWithTwoPhotos(['/', '/other']);

    runIdle();
    window.history.pushState(null, '', '/other');
    await capture();
    await settle();

    const frames = await readAllFrames();
    expect(frames.map(({ route }) => route).sort()).toEqual(['/', '/other']);
    expect(frames.find(({ route }) => route === '/')?.imageCopies).toBe(2);
  });

  it('keeps the URL of an image whose source changed meanwhile', async () => {
    const drawn = fakeCanvas();
    const runIdle = await startWithTwoPhotos();
    const captured = new Promise((resolve) => onCapture(resolve));

    runIdle();
    document.querySelector('.a')!.setAttribute('src', '/c.jpg');
    await captured;

    const html = await storedHTML();
    expect(drawn.map(({ src }) => src)).toEqual(['/b.jpg']);
    expect(storedImage(html, '.a').getAttribute('src')).toBe('/a.jpg');
    expect(storedImage(html, '.a').hasAttribute(COPY_ATTRIBUTE)).toBe(false);
  });
});

describe('image budget', () => {
  // A 100x75 copy is 30 000 base64 characters with the fake canvas.
  const twoPhotos = '<img class="first" src="/1.jpg"><img class="second" src="/2.jpg">';
  const layout = { '.first': {}, '.second': { left: 120 } };

  it('copies images in document order while they fit in maxBytes, and keeps URLs for the rest', async () => {
    fakeCanvas();

    const captured = await captureWith({ routes: ['/'], maxBytes: 45_000 }, twoPhotos, layout);

    const html = await storedHTML();
    expect(captured?.bytes).toBeLessThanOrEqual(45_000);
    expect(storedImage(html, '.first').getAttribute(COPY_ATTRIBUTE)).toMatch(/^data:image\/jpeg/);
    expect(storedImage(html, '.second').getAttribute('src')).toBe('/2.jpg');
  });

  it('does not encode images when the frame already exceeds the limit', async () => {
    const drawn = fakeCanvas();
    const captured = await captureWith({ routes: ['/'], maxBytes: 100 }, twoPhotos, layout);
    expect(captured).toBeNull();
    expect(drawn).toHaveLength(0);
  });

  it('stores the URLs without encoding when the frame exactly fits', async () => {
    const drawn = fakeCanvas();
    const baseline = await captureWith({ routes: ['/'], images: 'url' }, twoPhotos, layout);
    await reload();
    const captured = await captureWith(
      { routes: ['/'], maxBytes: baseline!.bytes },
      twoPhotos,
      layout,
    );
    expect(captured?.bytes).toBe(baseline!.bytes);
    expect(drawn).toHaveLength(0);
  });

  it('still stores the frame with URLs when no copy fits', async () => {
    fakeCanvas();

    const captured = await captureWith({ routes: ['/'], maxBytes: 20_000 }, twoPhotos, layout);

    const [frame] = await readAllFrames();
    expect(captured).not.toBeNull();
    expect(frame.imageCopies).toBe(0);
    expect(frame.html).toContain('src="/1.jpg"');
  });
});

describe('images outside the frame', () => {
  it('replaces them with an empty placeholder that keeps their size', async () => {
    const drawn = fakeCanvas();

    await captureWith(
      { routes: ['/'] },
      '<img class="below" src="/below.jpg" srcset="/below-2x.jpg 2x" loading="lazy" style="border-radius: 4px">',
      { '.below': { top: 2000, width: 120, height: 90 } },
    );

    const below = storedImage(await storedHTML(), '.below');
    expect(drawn).toEqual([]);
    expect(below.getAttribute('srcset')).toBe(PLACEHOLDER_SRC + ' 1x');
    expect(below.getAttribute('src')).toBe('/below.jpg');
    expect(below.getAttribute('width')).toBe('120');
    expect(below.getAttribute('height')).toBe('90');
    expect(below.getAttribute('style')).toBe('border-radius: 4px;aspect-ratio:120 / 90');
  });

  it('keeps width and height attributes the app set', async () => {
    fakeCanvas();

    await captureWith(
      { routes: ['/'] },
      '<img class="below" src="/b.jpg" width="40" height="30">',
      {
        '.below': { top: 2000, width: 120, height: 90 },
      },
    );

    const below = storedImage(await storedHTML(), '.below');
    expect(below.getAttribute('width')).toBe('40');
    expect(below.getAttribute('height')).toBe('30');
  });

  it('judges position as the frame paints it: unscrolled, from the top', async () => {
    fakeCanvas();
    await startLiveApp(
      { routes: ['/'] },
      '<div class="list"><img class="scrolled-past" src="/top.jpg"><img class="in-view" src="/deep.jpg"></div>',
    );
    // The list is scrolled by 600 px, so the live viewport shows the second image,
    // while the frame, painted unscrolled, shows the first.
    const list = document.querySelector('.list')!;
    Object.defineProperty(list, 'scrollTop', { value: 600 });
    layOut('.scrolled-past', { top: -400 });
    layOut('.in-view', { top: 300 });

    await capture();

    const html = await storedHTML();
    expect(storedImage(html, '.scrolled-past').getAttribute(COPY_ATTRIBUTE)).toMatch(
      /^data:image\/jpeg/,
    );
    expect(storedImage(html, '.in-view').getAttribute('srcset')).toBe(PLACEHOLDER_SRC + ' 1x');
  });

  it('treats a zero-size image as outside the frame', async () => {
    fakeCanvas();

    await captureWith({ routes: ['/'] }, '<img class="hidden" src="/h.jpg">', {
      '.hidden': { width: 0, height: 0 },
    });

    expect(storedImage(await storedHTML(), '.hidden').getAttribute('srcset')).toBe(
      PLACEHOLDER_SRC + ' 1x',
    );
  });
});

describe("images: 'url'", () => {
  it('stores URLs only, but still empties images outside the frame', async () => {
    const drawn = fakeCanvas();

    await captureWith(
      { routes: ['/'], images: 'url' },
      '<img class="shown" src="/shown.jpg"><img class="below" src="/below.jpg">',
      { '.shown': {}, '.below': { top: 2000 } },
    );

    const [frame] = await readAllFrames();
    expect(drawn).toEqual([]);
    expect(frame.imageCopies).toBe(0);
    expect(storedImage(frame.html, '.shown').getAttribute('src')).toBe('/shown.jpg');
    expect(storedImage(frame.html, '.below').getAttribute('srcset')).toBe(PLACEHOLDER_SRC + ' 1x');
  });

  it('does not paint a frame that holds copies once the policy switches to URLs', async () => {
    fakeCanvas();
    await captureWith({ routes: ['/'] }, '<img class="photo" src="/photo.jpg">', { '.photo': {} });
    await reload();

    await boot({ routes: ['/'], images: 'url' });

    expect(overlayShadow()).toBeNull();
  });
});
