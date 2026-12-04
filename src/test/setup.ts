import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => cleanup());

// jsdom lacks these browser APIs that Grafana UI components use.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
globalThis.IntersectionObserver ??= ResizeObserverStub as unknown as typeof IntersectionObserver;
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      // Legacy listeners are still called by some Grafana UI components.
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      addListener: () => {},
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// Combobox measures option text with a canvas, which jsdom does not implement.
HTMLCanvasElement.prototype.getContext = function () {
  return { measureText: (text: string) => ({ width: text.length * 7 }), font: '' };
} as unknown as typeof HTMLCanvasElement.prototype.getContext;
