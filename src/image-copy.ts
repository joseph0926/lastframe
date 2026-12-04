export const COPY_ATTRIBUTE = 'data-lastframe-image-copy';

/** Prepare sources in an inert fragment so inserting a frame only requests the chosen image. */
export function applyStoredImageCopies(content: DocumentFragment): void {
  for (const image of content.querySelectorAll<HTMLImageElement>(`img[${COPY_ATTRIBUTE}]`)) {
    const copy = image.getAttribute(COPY_ATTRIBUTE)!;
    image.removeAttribute(COPY_ATTRIBUTE);
    // Only a single raster data URL may become a source candidate.
    if (!/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(copy)) continue;

    const original = image.getAttribute('srcset');
    const sources =
      image.parentElement?.tagName === 'PICTURE'
        ? Array.from(image.parentElement.querySelectorAll(':scope > source[srcset]'))
        : [];
    const candidates = sources.map((source) => ({
      source,
      srcset: source.getAttribute('srcset')!,
    }));
    for (const { source } of candidates) source.removeAttribute('srcset');
    image.setAttribute('srcset', copy + ' 1x');

    image.addEventListener(
      'error',
      () => {
        for (const { source, srcset } of candidates) source.setAttribute('srcset', srcset);
        if (original === null) image.removeAttribute('srcset');
        else image.setAttribute('srcset', original);
      },
      { once: true },
    );
  }
}
