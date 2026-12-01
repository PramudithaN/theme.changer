import { inkParams } from '../gl/params';
import type { Theme } from '../ui/theme';

/**
 * Extra CSS pixels captured around each edge of the viewport so small scrolls
 * before or during a transition can be tracked via texture offsets without re-capturing.
 */
export const SCROLL_PADDING_PX = 160;

/**
 * Maximum scroll delta (CSS px) within which a cached pre-captured snapshot is still
 * considered valid without triggering an immediate re-capture. Tied to
 * {@link SCROLL_PADDING_PX} so any accepted snapshot has enough padded pixels to align
 * with the live viewport.
 */
export const SCROLL_TOLERANCE_PX = SCROLL_PADDING_PX;

/**
 * Snapshots of the page in a given theme.
 *
 * In 'full' mode:
 * We capture the document so a snapshot stays valid while scrolling.
 *
 * In 'viewport' mode:
 * We capture the visible viewport plus {@link SCROLL_PADDING_PX} of padding on each side,
 * achieving fast capture time, low memory footprint, and crystal-clear sharpness while
 * supporting scroll-aware overlay alignment.
 */

export interface Snapshot {
  theme: Theme;
  canvas: HTMLCanvasElement;
  /** Texture pixels per CSS pixel. */
  scale: number;
  /** Layout this snapshot is valid for; see {@link layoutKey}. */
  key: string;
  ms: number;
  isViewport: boolean;
  /** Page scroll (CSS px) at the moment capture started. */
  scrollX: number;
  scrollY: number;
  /** Top-left document CSS coordinate of the captured region. */
  originX: number;
  originY: number;
  /** Width and height (CSS px) of the captured region. */
  captureWidth: number;
  captureHeight: number;
}

const BACKGROUND: Record<Theme, string> = {
  light: '#fafafa',
  dark: '#09090b',
};

const isCoarsePointer = (): boolean => window.matchMedia('(pointer: coarse)').matches;

const getComputedBg = (): string | null => {
  if (typeof window === 'undefined') return null;
  const bodyBg = window.getComputedStyle(document.body).backgroundColor;
  if (bodyBg && bodyBg !== 'rgba(0, 0, 0, 0)' && bodyBg !== 'transparent') return bodyBg;
  const docBg = window.getComputedStyle(document.documentElement).backgroundColor;
  if (docBg && docBg !== 'rgba(0, 0, 0, 0)' && docBg !== 'transparent') return docBg;
  return null;
};

/** Device-pixel ratio used for both the snapshots and the overlay canvas. */
export function renderScale(): number {
  const cap = isCoarsePointer() ? 1.5 : 2;
  return Math.min(window.devicePixelRatio || 1, cap);
}

export function documentSize(): { width: number; height: number } {
  const el = document.documentElement;
  return { width: el.clientWidth, height: el.clientHeight };
}

/**
 * Identifies the layout a snapshot depends on (viewport dimensions and render scale).
 */
export function layoutKey(scale: number): string {
  const { width, height } = documentSize();
  return `${width}x${height}@${scale}`;
}

export async function capturePage(theme: Theme, scale: number, maxTextureSize: number): Promise<Snapshot> {
  const t0 = performance.now();
  const key = layoutKey(scale);
  const { width, height } = documentSize();

  // Current scroll position
  const currentScrollX = window.scrollX;
  const currentScrollY = window.scrollY;

  const isFull = inkParams.captureMode === 'full';
  const docWidth = Math.max(width, document.documentElement.scrollWidth);
  const docHeight = Math.max(height, document.documentElement.scrollHeight);

  const originX = isFull ? 0 : Math.max(0, currentScrollX - SCROLL_PADDING_PX);
  const originY = isFull ? 0 : Math.max(0, currentScrollY - SCROLL_PADDING_PX);
  const right = isFull ? docWidth : Math.min(docWidth, currentScrollX + width + SCROLL_PADDING_PX);
  const bottom = isFull ? docHeight : Math.min(docHeight, currentScrollY + height + SCROLL_PADDING_PX);
  const captureWidth = Math.max(width, right - originX);
  const captureHeight = Math.max(height, bottom - originY);

  // Never exceed what the GPU can hold; the shader handles scale != canvas DPR.
  const safeScale = Math.min(scale, maxTextureSize / captureWidth, maxTextureSize / captureHeight);

  // Lazy-loaded: html2canvas is ~200 KB and only needed after first paint.
  const { default: html2canvas } = await import('html2canvas');

  const canvas = await html2canvas(document.body, {
    scale: safeScale,
    backgroundColor: getComputedBg() ?? BACKGROUND[theme],
    x: originX,
    y: originY,
    width: captureWidth,
    height: captureHeight,
    scrollX: currentScrollX,
    scrollY: currentScrollY,
    windowWidth: width,
    windowHeight: height,
    logging: false,
    useCORS: true,
    onclone: (doc) => {
      doc.documentElement.dataset.theme = theme;
      doc.documentElement.classList.remove('light-theme', 'dark-theme');
      doc.documentElement.classList.add(`${theme}-theme`);
      doc.documentElement.classList.toggle('dark', theme === 'dark');
      doc.documentElement.classList.toggle('light', theme === 'light');
      // The live toggle is drawn above the overlay, so leave a hole for it.
      doc.querySelectorAll<HTMLElement>('[data-ink-live]').forEach((el) => {
        el.style.visibility = 'hidden';
      });
    },
  });

  const durationMs = performance.now() - t0;

  return {
    theme,
    canvas,
    scale: safeScale,
    key,
    ms: durationMs,
    isViewport: !isFull,
    scrollX: currentScrollX,
    scrollY: currentScrollY,
    originX,
    originY,
    captureWidth,
    captureHeight,
  };
}
