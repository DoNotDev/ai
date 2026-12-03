// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';

import { fillVisibleHeight } from '../editor/viewport';

// happy-dom lays nothing out: the scroll area's metrics are stubbed from the element's height.
// Page: 200px above the element, `below` px under it (page padding, footer), shown in 900px.
function page(below: number) {
  const area = document.createElement('main');
  area.style.overflowY = 'auto';
  const element = document.createElement('div');
  area.append(element);
  document.body.append(area);
  const height = () => Number.parseFloat(element.style.blockSize) || 0;
  Object.defineProperty(area, 'clientHeight', { value: 900 });
  Object.defineProperty(area, 'clientTop', { value: 0 });
  Object.defineProperty(area, 'scrollTop', { value: 0 });
  Object.defineProperty(area, 'scrollHeight', {
    get: () => Math.max(900, 200 + height() + below),
  });
  area.getBoundingClientRect = () => new DOMRect(0, 0, 1440, 900);
  element.getBoundingClientRect = () => new DOMRect(0, 200, 1440, height());
  return element;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('fillVisibleHeight', () => {
  it('ends the element where the scroll area stops scrolling, the page below it included', () => {
    const element = page(58);
    expect(fillVisibleHeight(element, 320)).toBe(900 - 200 - 58);
    expect(element.style.blockSize).toBe('642px');
  });

  it('never goes below the minimum (the page then scrolls)', () => {
    const element = page(600);
    expect(fillVisibleHeight(element, 320)).toBe(320);
  });
});
