import { describe, expect, it } from "bun:test";
import { createCarouselWheelHandler } from "@/components/Social/socialCarouselWheel";

function wheelFixture() {
  const steps: number[] = [];
  const handle = createCarouselWheelHandler(direction => steps.push(direction));
  let time = 1000;
  function wheel(init: WheelEventInit, elapsed = 10) {
    const event = new window.WheelEvent("wheel", { cancelable: true, ...init });
    time += elapsed;
    Object.defineProperty(event, "timeStamp", { value: time });
    handle(event);
    return event;
  }
  return { steps, wheel };
}

describe("Social carousel wheel gestures", () => {
  it("steps once through a large horizontal pixel burst and its momentum", () => {
    const { wheel, steps } = wheelFixture();
    for (const delta of [5, 4, 6]) wheel({ deltaX: delta });
    expect(steps).toEqual([]);
    for (const delta of [2000, 350, 200, 40, 8, 5, 1]) {
      expect(wheel({ deltaX: delta }).defaultPrevented).toBe(true);
    }
    expect(steps).toEqual([1]);
  });

  it("ignores vertical scrolling so up and down wheel input never pages the carousel", () => {
    const { wheel, steps } = wheelFixture();
    for (const deltaY of [2000, 350, -120, 40]) {
      expect(wheel({ deltaY }).defaultPrevented).toBe(false);
    }
    expect(wheel({ deltaX: 12, deltaY: 20 }).defaultPrevented).toBe(false);
    expect(wheel({ deltaX: 20, deltaY: 20 }).defaultPrevented).toBe(false);
    expect(wheel({ deltaY: 3, deltaMode: 1 }).defaultPrevented).toBe(false);
    expect(wheel({ deltaY: -6, deltaMode: 2 }).defaultPrevented).toBe(false);
    expect(steps).toEqual([]);
  });

  it("recognizes a renewed push during momentum and an immediate reversal", () => {
    const { wheel, steps } = wheelFixture();
    for (const deltaX of [35, 28, 15, 4, 32, 25, -24, -20, -9]) wheel({ deltaX });
    expect(steps).toEqual([1, 1, -1]);
    wheel({ deltaX: -20 }, 110);
    expect(steps).toEqual([1, 1, -1, -1]);
  });

  it("uses horizontal wheel input and advances once per discrete line or page input", () => {
    const { wheel, steps } = wheelFixture();
    wheel({ deltaX: -800, deltaY: 20 });
    wheel({ deltaX: 3, deltaY: -1, deltaMode: 1 });
    wheel({ deltaX: 3, deltaMode: 1 });
    wheel({ deltaX: -6, deltaMode: 2 });
    expect(steps).toEqual([-1, 1, 1, -1]);
  });

  it("leaves pinch-to-zoom and empty events untouched", () => {
    const { wheel, steps } = wheelFixture();
    expect(wheel({ deltaX: 95, ctrlKey: true }).defaultPrevented).toBe(false);
    expect(wheel({ deltaY: 95, ctrlKey: true }).defaultPrevented).toBe(false);
    expect(wheel({}).defaultPrevented).toBe(false);
    expect(steps).toEqual([]);
  });
});
