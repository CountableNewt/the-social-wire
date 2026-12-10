const MIN_STROKE_PIXELS = 18;
const STROKE_GAP_MS = 90;

export function createCarouselWheelHandler(onStep: (direction: -1 | 1) => void) {
  let previousTime = -Infinity;
  let previousDelta = 0;
  let peak = 0;
  let distance = 0;
  let stepped = false;

  return (event: WheelEvent) => {
    // Browsers emit ctrl+wheel for trackpad pinch-to-zoom.
    if (event.ctrlKey) return;

    // Ignore vertical scrolling so up/down scroll never hijacks page scrolling to page the carousel.
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;

    const delta = event.deltaX;
    if (!delta) return;
    event.preventDefault();

    const direction = delta > 0 ? 1 : -1;
    if (event.deltaMode !== 0) {
      // Line and page units already describe discrete wheel inputs.
      previousTime = -Infinity;
      onStep(direction);
      return;
    }

    const magnitude = Math.abs(delta);
    const previous = Math.abs(previousDelta);
    const reversed = Math.sign(previousDelta) !== direction;
    // A fresh push can accelerate before the preceding momentum has fully stopped.
    const renewed = previous <= peak * 0.45 && magnitude >= previous + 6 && magnitude >= previous * 1.8;
    if (event.timeStamp - previousTime > STROKE_GAP_MS || reversed || renewed) {
      distance = 0;
      peak = 0;
      stepped = false;
    }

    previousTime = event.timeStamp;
    previousDelta = delta;
    peak = Math.max(peak, magnitude);
    distance += delta;
    if (!stepped && Math.abs(distance) >= MIN_STROKE_PIXELS) {
      stepped = true;
      onStep(direction);
    }
  };
}
