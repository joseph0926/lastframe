declare global {
  interface Window {
    /**
     * Names the screen this page shows, for apps whose URL does not: a path that
     * starts with `/`, or a function that returns one. `null` means the screen
     * should not be stored or shown. Any other answer, or a function that throws,
     * is treated the same way.
     */
    __LASTFRAME_ROUTE__?: string | null | (() => string | null);
  }
}

export {};
