import { useEffect } from 'react';

const SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
  'Spacebar',
]);

let manualLockCount = 0;
let autoDetectedModal = false;
let isLocked = false;
let listenersAttached = false;
let lastTouchY = 0;
let lastTouchX = 0;

interface SavedBodyStyles {
  htmlOverflow: string;
  htmlOverscrollBehavior: string;
  bodyOverflow: string;
  bodyOverscrollBehavior: string;
  bodyPaddingRight: string;
}

let savedStyles: SavedBodyStyles | null = null;

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return Boolean(el.closest('[contenteditable="true"]'));
}

function isVerticallyScrollable(el: HTMLElement): boolean {
  const cs = window.getComputedStyle(el);
  const oy = cs.overflowY;
  if (oy !== 'auto' && oy !== 'scroll' && oy !== 'overlay') return false;
  return el.scrollHeight > el.clientHeight + 1;
}

function canScrollVertically(el: HTMLElement, deltaY: number): boolean {
  if (!isVerticallyScrollable(el)) return false;
  if (deltaY < 0) return el.scrollTop > 0.5;
  if (deltaY > 0) return el.scrollTop + el.clientHeight < el.scrollHeight - 0.5;
  return false;
}

function canScrollHorizontally(el: HTMLElement, deltaX: number): boolean {
  const cs = window.getComputedStyle(el);
  const ox = cs.overflowX;
  if (ox !== 'auto' && ox !== 'scroll' && ox !== 'overlay') return false;
  if (el.scrollWidth <= el.clientWidth + 1) return false;
  if (deltaX < 0) return el.scrollLeft > 0.5;
  if (deltaX > 0) return el.scrollLeft + el.clientWidth < el.scrollWidth - 0.5;
  return false;
}

function isVisibleModalOverlay(el: HTMLElement): boolean {
  if (el.id === 'erp-isolated-print-mount' || el.closest('#erp-isolated-print-mount')) {
    return false;
  }
  if (el.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  const cs = window.getComputedStyle(el);
  if (
    cs.position !== 'fixed' ||
    cs.display === 'none' ||
    cs.visibility === 'hidden' ||
    cs.pointerEvents === 'none' ||
    parseFloat(cs.opacity || '1') <= 0
  ) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getEffectiveZIndex(el: HTMLElement): number {
  const raw = window.getComputedStyle(el).zIndex;
  const parsed = parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Returns visible top-level modal overlay roots sorted by stacking order (last = topmost).
 * Nested `.fixed.inset-0` scrims inside a parent modal root (e.g. mobile drawer backdrop) are skipped
 * so the drawer wrapper itself remains the active root.
 */
function getActiveModalRoots(): HTMLElement[] {
  if (typeof document === 'undefined') return [];
  if (document.body.classList.contains('has-print-mount')) return [];

  const candidates = Array.from(document.querySelectorAll<HTMLElement>('.fixed.inset-0')).filter(
    isVisibleModalOverlay
  );

  const rootSet = new Set(candidates);
  const topLevel = candidates.filter((el) => {
    let parent = el.parentElement;
    while (parent) {
      if (rootSet.has(parent)) return false;
      parent = parent.parentElement;
    }
    return true;
  });

  topLevel.sort((a, b) => {
    const zDiff = getEffectiveZIndex(a) - getEffectiveZIndex(b);
    if (zDiff !== 0) return zDiff;
    const pos = a.compareDocumentPosition(b);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });

  return topLevel;
}

function hasScrollableAncestorWithin(
  target: HTMLElement,
  boundary: HTMLElement,
  deltaX: number,
  deltaY: number
): boolean {
  const isHorizontal = Math.abs(deltaX) > Math.abs(deltaY);
  let node: HTMLElement | null = target;

  while (node) {
    if (isHorizontal) {
      if (canScrollHorizontally(node, deltaX)) return true;
    } else if (deltaY !== 0) {
      if (canScrollVertically(node, deltaY)) return true;
    }
    if (node === boundary) break;
    node = node.parentElement;
  }

  return false;
}

function hasAnyVerticallyScrollableWithin(target: HTMLElement, boundary: HTMLElement): boolean {
  let node: HTMLElement | null = target;
  while (node) {
    if (isVerticallyScrollable(node)) return true;
    if (node === boundary) break;
    node = node.parentElement;
  }
  return false;
}

function shouldPreventGesture(
  targetNode: EventTarget | null,
  deltaX: number,
  deltaY: number
): boolean {
  if (document.body.classList.contains('has-print-mount')) return false;
  if (!(targetNode instanceof HTMLElement)) return true;

  // Allow scrolling inside autocomplete dropdown portals rendered to document.body
  const allowedPortal = targetNode.closest<HTMLElement>('[data-modal-scroll-allow="true"]');
  if (allowedPortal) {
    return !hasScrollableAncestorWithin(targetNode, allowedPortal, deltaX, deltaY);
  }

  const roots = getActiveModalRoots();
  if (roots.length === 0) return false;
  const topmost = roots[roots.length - 1];

  // Block scrolling on background page or underlying modals
  if (!topmost.contains(targetNode)) return true;

  // Allow scrolling only inside a scrollable ancestor within the topmost modal
  // and prevent scroll chaining once a boundary is reached
  return !hasScrollableAncestorWithin(targetNode, topmost, deltaX, deltaY);
}

function handleWheel(e: WheelEvent): void {
  if (!isLocked) return;
  if (e.ctrlKey) return; // Allow browser pinch-to-zoom
  if (shouldPreventGesture(e.target, e.deltaX, e.deltaY)) {
    if (e.cancelable) e.preventDefault();
  }
}

function handleTouchStart(e: TouchEvent): void {
  if (!isLocked) return;
  if (e.touches.length > 0) {
    lastTouchY = e.touches[0].clientY;
    lastTouchX = e.touches[0].clientX;
  }
}

function handleTouchMove(e: TouchEvent): void {
  if (!isLocked) return;
  if (e.touches.length !== 1) return; // Allow pinch zoom
  const touch = e.touches[0];
  const deltaY = lastTouchY - touch.clientY;
  const deltaX = lastTouchX - touch.clientX;
  lastTouchY = touch.clientY;
  lastTouchX = touch.clientX;

  if (deltaX === 0 && deltaY === 0) return;
  if (shouldPreventGesture(e.target, deltaX, deltaY)) {
    if (e.cancelable) e.preventDefault();
  }
}

function handleKeyDown(e: KeyboardEvent): void {
  if (!isLocked) return;
  if (document.body.classList.contains('has-print-mount')) return;
  if (!SCROLL_KEYS.has(e.key)) return;
  if (e.altKey || e.ctrlKey || e.metaKey) return;

  const target = e.target as HTMLElement | null;
  if (isEditableElement(target)) return;
  if (target?.closest('[data-modal-scroll-allow="true"]')) return;

  // Let buttons, links, checkboxes, radios respond to Space normally
  if (
    (e.key === ' ' || e.key === 'Spacebar') &&
    target?.closest('button, a, [role="button"], [role="checkbox"], [role="radio"], summary')
  ) {
    return;
  }

  const roots = getActiveModalRoots();
  if (roots.length === 0) return;
  const topmost = roots[roots.length - 1];

  if (!target || !topmost.contains(target)) {
    e.preventDefault();
    return;
  }

  // Inside the topmost modal: allow keyboard scroll only if focused inside a scrollable area
  if (!hasAnyVerticallyScrollableWithin(target, topmost)) {
    e.preventDefault();
  }
}

function attachListeners(): void {
  if (listenersAttached || typeof document === 'undefined') return;
  document.addEventListener('wheel', handleWheel, { passive: false, capture: true });
  document.addEventListener('touchstart', handleTouchStart, { passive: true, capture: true });
  document.addEventListener('touchmove', handleTouchMove, { passive: false, capture: true });
  document.addEventListener('keydown', handleKeyDown, { passive: false, capture: true });
  listenersAttached = true;
}

function detachListeners(): void {
  if (!listenersAttached || typeof document === 'undefined') return;
  document.removeEventListener('wheel', handleWheel, true);
  document.removeEventListener('touchstart', handleTouchStart, true);
  document.removeEventListener('touchmove', handleTouchMove, true);
  document.removeEventListener('keydown', handleKeyDown, true);
  listenersAttached = false;
}

function syncLockState(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const isPrinting = document.body.classList.contains('has-print-mount');
  const shouldLock = !isPrinting && (manualLockCount > 0 || autoDetectedModal);

  if (shouldLock && !isLocked) {
    const html = document.documentElement;
    const body = document.body;
    savedStyles = {
      htmlOverflow: html.style.overflow,
      htmlOverscrollBehavior: html.style.overscrollBehavior,
      bodyOverflow: body.style.overflow,
      bodyOverscrollBehavior: body.style.overscrollBehavior,
      bodyPaddingRight: body.style.paddingRight,
    };

    const scrollbarWidth = window.innerWidth - html.clientWidth;
    if (scrollbarWidth > 0) {
      const currentPad = parseFloat(window.getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = `${currentPad + scrollbarWidth}px`;
    }

    html.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'none';
    html.setAttribute('data-modal-open', 'true');

    isLocked = true;
    attachListeners();
  } else if (!shouldLock && isLocked) {
    const html = document.documentElement;
    const body = document.body;

    detachListeners();
    html.removeAttribute('data-modal-open');

    if (savedStyles) {
      html.style.overflow = savedStyles.htmlOverflow;
      html.style.overscrollBehavior = savedStyles.htmlOverscrollBehavior;
      body.style.overflow = savedStyles.bodyOverflow;
      body.style.overscrollBehavior = savedStyles.bodyOverscrollBehavior;
      body.style.paddingRight = savedStyles.bodyPaddingRight;
      savedStyles = null;
    }

    isLocked = false;
  }
}

export function lockBackgroundScroll(): void {
  manualLockCount += 1;
  syncLockState();
}

export function unlockBackgroundScroll(): void {
  manualLockCount = Math.max(0, manualLockCount - 1);
  syncLockState();
}

/**
 * Reusable React hook to explicitly lock background page scrolling while a popup/modal is open.
 */
export function useModalScrollLock(isOpen: boolean): void {
  useEffect(() => {
    if (!isOpen) return;
    lockBackgroundScroll();
    return () => {
      unlockBackgroundScroll();
    };
  }, [isOpen]);
}

/**
 * Global observer initialized once at app startup so every active popup/modal across the ERP
 * automatically locks background page scrolling (wheel, touchpad, touch, keyboard) and restores
 * normal scrolling when the last popup closes.
 */
export function initGlobalModalScrollLock(): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return () => {};
  }

  let rafId: number | null = null;

  const evaluate = () => {
    rafId = null;
    autoDetectedModal = getActiveModalRoots().length > 0;
    syncLockState();
  };

  const scheduleEvaluate = () => {
    if (rafId !== null) return;
    if (typeof window.requestAnimationFrame === 'function') {
      rafId = window.requestAnimationFrame(evaluate);
    } else {
      evaluate();
    }
  };

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'childList') {
        scheduleEvaluate();
        return;
      }
      if (m.type === 'attributes') {
        const target = m.target as HTMLElement | null;
        if (
          target === document.body ||
          target?.classList?.contains('fixed') ||
          target?.hasAttribute?.('data-modal-overlay')
        ) {
          scheduleEvaluate();
          return;
        }
      }
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'aria-hidden'],
  });

  const handleResize = () => scheduleEvaluate();
  window.addEventListener('resize', handleResize);

  // Initial check
  evaluate();

  return () => {
    observer.disconnect();
    window.removeEventListener('resize', handleResize);
    if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    autoDetectedModal = false;
    syncLockState();
  };
}
