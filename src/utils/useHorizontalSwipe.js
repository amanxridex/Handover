import { useRef } from 'react';

/**
 * Shared horizontal swipe detector matching HomeFeedScreen thresholds.
 * Returns touch event handlers to attach to a screen root container.
 */
export function useHorizontalSwipe({
  disabled = false,
  onSwipeLeft,
  onSwipeRight,
  minDistance = 58,
  maxDurationMs = 650,
} = {}) {
  const startXRef = useRef(null);
  const startYRef = useRef(null);
  const startTimeRef = useRef(0);
  const ignoreRef = useRef(false);

  const reset = () => {
    ignoreRef.current = false;
    startXRef.current = null;
    startYRef.current = null;
  };

  const onTouchStart = (e) => {
    reset();
    if (disabled) {
      ignoreRef.current = true;
      return;
    }
    const touch = e.touches?.[0];
    if (!touch || e.touches.length !== 1) return;

    let node = e.target;
    while (node && node !== e.currentTarget) {
      const tag = node.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        ignoreRef.current = true;
        return;
      }
      if (typeof window !== 'undefined') {
        const style = window.getComputedStyle(node);
        const ovX = style?.overflowX;
        if (
          (ovX === 'auto' || ovX === 'scroll') &&
          node.scrollWidth > node.clientWidth + 4
        ) {
          ignoreRef.current = true;
          return;
        }
      }
      node = node.parentElement;
    }

    startXRef.current = touch.clientX;
    startYRef.current = touch.clientY;
    startTimeRef.current = Date.now();
  };

  const onTouchEnd = (e) => {
    if (
      ignoreRef.current ||
      startXRef.current === null ||
      startYRef.current === null
    ) {
      reset();
      return;
    }
    const touch = e.changedTouches?.[0];
    const startX = startXRef.current;
    const startY = startYRef.current;
    const elapsed = Date.now() - startTimeRef.current;
    reset();
    if (!touch || elapsed > maxDurationMs) return;

    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (Math.abs(dx) < minDistance || Math.abs(dx) < Math.abs(dy) * 1.35) {
      return;
    }

    if (dx < 0) {
      onSwipeLeft?.();
    } else {
      onSwipeRight?.();
    }
  };

  return {
    onTouchStart,
    onTouchEnd,
    onTouchCancel: reset,
  };
}
