const LINE_DELTA_PX = 40;

function normalizeDelta(delta: number, deltaMode: number, pageSize: number): number {
  if (deltaMode === 1) return delta * LINE_DELTA_PX;
  if (deltaMode === 2) return delta * Math.max(pageSize, 1);
  return delta;
}

function canScrollHorizontally(element: HTMLElement, delta: number): boolean {
  if (element.scrollWidth <= element.clientWidth + 1) return false;
  const overflowX = window.getComputedStyle(element).overflowX;
  if (overflowX !== "auto" && overflowX !== "scroll" && overflowX !== "overlay") return false;
  if (delta < 0) return element.scrollLeft > 0;
  return element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
}

/**
 * Forwards horizontal wheel/trackpad gestures (and Shift + vertical wheel) from
 * anywhere inside a multi-column workspace to its horizontal column strip, while
 * preserving nested horizontal scrollers (e.g. tablists, carousels, code blocks).
 */
export function handleMultiColumnHorizontalWheel(
  viewport: HTMLElement,
  event: WheelEvent,
): boolean {
  if (event.ctrlKey || event.defaultPrevented) return false;
  const maxScrollLeft = viewport.scrollWidth - viewport.clientWidth;
  if (maxScrollLeft <= 1) return false;

  let rawDelta = 0;
  if (event.shiftKey && event.deltaX === 0 && event.deltaY !== 0) {
    rawDelta = event.deltaY;
  } else if (Math.abs(event.deltaX) > Math.abs(event.deltaY) && event.deltaX !== 0) {
    rawDelta = event.deltaX;
  } else {
    return false;
  }

  const delta = normalizeDelta(rawDelta, event.deltaMode, viewport.clientWidth);
  if (!delta) return false;

  let node: Element | null =
    event.target instanceof Element
      ? event.target
      : event.target instanceof Node
        ? event.target.parentElement
        : null;
  while (node && node !== viewport) {
    if (node instanceof HTMLElement && canScrollHorizontally(node, delta)) {
      return false;
    }
    node = node.parentElement;
  }

  const nextScrollLeft = Math.max(0, Math.min(maxScrollLeft, viewport.scrollLeft + delta));
  viewport.scrollLeft = nextScrollLeft;
  event.preventDefault();
  return true;
}
