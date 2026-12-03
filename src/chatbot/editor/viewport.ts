// packages/features/ai/src/chatbot/editor/viewport.ts

/**
 * @fileoverview Fill the visible height
 * @description Sizes an element so the page around it fits its scroll area exactly: the element
 * ends where the visible area ends, minus whatever the page still shows below it (its padding,
 * the app's footer). Used by the workshop canvas. DOM only, no React; call it in the browser.
 *
 * @version 0.1.0
 * @since 0.3.14
 * @author AMBROISE PARK Consulting
 */

/** The element's nearest scrolling ancestor, else the document's scrolling element. */
function scrollAreaOf(element: HTMLElement): HTMLElement {
  for (let at = element.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (
      overflowY === 'auto' ||
      overflowY === 'scroll' ||
      overflowY === 'overlay'
    )
      return at;
  }
  return (document.scrollingElement ?? document.documentElement) as HTMLElement;
}

/**
 * Sets `element`'s block size so its scroll area no longer scrolls (when the page allows it): first
 * up to the bottom of the visible area, then less by what still overflows below it. Never below
 * `min` (the page then scrolls).
 *
 * @param element - Element to size (its height is the free variable of the page)
 * @param min - Smallest height, in px
 * @returns The height set, in px
 */
export function fillVisibleHeight(element: HTMLElement, min: number): number {
  const area = scrollAreaOf(element);
  const isDocument =
    area === document.scrollingElement || area === document.documentElement;
  const top = isDocument
    ? element.getBoundingClientRect().top + window.scrollY
    : element.getBoundingClientRect().top -
      area.getBoundingClientRect().top -
      area.clientTop +
      area.scrollTop;
  let height = Math.max(min, Math.floor(area.clientHeight - top));
  element.style.blockSize = `${height}px`;
  // What still overflows sits below the element (page padding, footer): give it that room.
  for (let pass = 0; pass < 2; pass++) {
    const overflow = area.scrollHeight - area.clientHeight;
    if (overflow <= 0 || height <= min) break;
    height = Math.max(min, height - Math.ceil(overflow));
    element.style.blockSize = `${height}px`;
  }
  return height;
}
