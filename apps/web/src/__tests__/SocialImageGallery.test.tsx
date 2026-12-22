import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  mock,
} from "bun:test";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { Toaster } from "@/components/shared/Toaster";
import { SocialImageGallery } from "@/components/Social/SocialImageGallery";
import { SocialPostEmbed } from "@/components/Social/SocialPostEmbed";
import type { ModerationOpts } from "@atproto/api";

const browserGlobals = [
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "getComputedStyle",
] as const;
const originalBrowserGlobals = browserGlobals.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
);
beforeAll(() => {
  Object.defineProperty(globalThis, "requestAnimationFrame", {
    configurable: true,
    value: (callback: FrameRequestCallback) =>
      setTimeout(() => callback(performance.now()), 0),
  });
  Object.defineProperty(globalThis, "cancelAnimationFrame", {
    configurable: true,
    value: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
  });
  Object.defineProperty(globalThis, "getComputedStyle", {
    configurable: true,
    value: window.getComputedStyle.bind(window),
  });
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 10));
  for (const [name, descriptor] of originalBrowserGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

const image = {
  thumb: "https://publisher.example/thumb.jpg",
  fullsize: "https://publisher.example/original.jpg",
  alt: "A portrait",
  aspectRatio: { width: 600, height: 1200 },
};
const originalFetch = globalThis.fetch;
afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});
function imageFetch() {
  globalThis.fetch = Object.assign(
    mock(
      async () =>
        new Response("png bytes", { headers: { "content-type": "image/png" } }),
    ),
    { preconnect: originalFetch.preconnect },
  ) as typeof fetch;
}

function pointer(target: Element, type: string, x: number, y: number, id = 1) {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({ clientX: x, clientY: y, pointerId: id, pointerType: "touch", button: 0 })) Object.defineProperty(event, key, { value });
  fireEvent(target, event);
  return event;
}
const secondImage = { ...image, thumb: "https://publisher.example/two.jpg", fullsize: "https://publisher.example/two-original.jpg", alt: "Second Photo" };

const carouselImages = [
  image,
  secondImage,
  ...[3, 4, 5].map(number => ({
    ...image,
    thumb: `https://publisher.example/${number}.jpg`,
    fullsize: `https://publisher.example/${number}-original.jpg`,
    alt: `Photo ${number}`,
  })),
];

function wheel(target: Element, deltaX: number, deltaY = 0, ctrlKey = false) {
  const event = new window.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX, deltaY, ctrlKey });
  fireEvent(target, event);
  return event;
}

describe("Social Image Gallery", () => {
  it("defers offscreen slides and retains the loaded image until the next slide finishes", () => {
    render(<SocialImageGallery images={carouselImages} />);
    const slides = screen.getAllByRole("img", { hidden: true });
    expect(slides.map(img => img.getAttribute("src"))).toEqual(carouselImages.map(item => item.thumb));
    expect(slides.every(img => img.getAttribute("loading") === "lazy")).toBe(true);
    fireEvent.load(slides[0]);
    fireEvent.click(screen.getByRole("button", { name: "Next Photo" }));
    expect(screen.getByRole("img")).toBe(slides[0]);
    expect(slides[0].classList.contains("pointer-events-auto")).toBe(true);
    expect(slides[1].classList.contains("pointer-events-none")).toBe(true);
    expect(screen.getByRole("button", { name: "Open Image 2: Second Photo" }).getAttribute("aria-busy")).toBe("true");
    fireEvent.load(slides[1]);
    expect(screen.getByRole("img")).toBe(slides[1]);
    expect(slides[0].classList.contains("pointer-events-none")).toBe(true);
    expect(slides[1].classList.contains("pointer-events-auto")).toBe(true);
    expect(screen.getByRole("button", { name: "Open Image 2: Second Photo" }).getAttribute("aria-busy")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Previous Photo" }));
    expect(screen.getByRole("img")).toBe(slides[0]);
    expect(screen.getAllByRole("img", { hidden: true })).toEqual(slides);
  });

  it("ignores late slide loads after navigating ahead and settles failed image loads", () => {
    render(<SocialImageGallery images={carouselImages} />);
    const slides = screen.getAllByRole("img", { hidden: true });
    fireEvent.load(slides[0]);
    fireEvent.click(screen.getByRole("button", { name: "Show Photo 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Show Photo 3" }));
    fireEvent.load(slides[1]);
    expect(screen.getByRole("img")).toBe(slides[0]);
    fireEvent.load(slides[2]);
    expect(screen.getByRole("img")).toBe(slides[2]);
    fireEvent.click(screen.getByRole("button", { name: "Show Photo 2" }));
    expect(screen.getByRole("img")).toBe(slides[1]);
    fireEvent.error(slides[1]);
    expect(screen.getByRole("status").textContent).toBe("Image Couldn’t Be Loaded");
    expect(screen.getByRole("button", { name: "Open Image 2: Second Photo" }).getAttribute("aria-busy")).toBe("false");
  });

  it("recovers from an image error when the same slide subsequently loads successfully", () => {
    render(<SocialImageGallery images={[image]} />);
    const slide = screen.getByRole("img");
    fireEvent.error(slide);
    expect(screen.getByRole("status").textContent).toBe("Image Couldn’t Be Loaded");
    fireEvent.load(slide);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("img")).toBe(slide);
    expect(screen.getByRole("button", { name: "Open Image 1: A portrait" }).getAttribute("aria-busy")).toBe("false");
  });

  it("does not carry a failed source into a replacement image while its successful load settles", () => {
    const view = render(<SocialImageGallery images={[image]} />);
    fireEvent.error(screen.getByRole("img"));
    expect(screen.getByRole("status")).toBeTruthy();
    view.rerender(<SocialImageGallery images={[secondImage]} />);
    expect(screen.queryByRole("status")).toBeNull();
    const replacement = screen.getByRole("img");
    expect(replacement.getAttribute("src")).toBe(secondImage.thumb);
    const open = screen.getByRole("button", { name: "Open Image 1: Second Photo" });
    expect(open.getAttribute("aria-busy")).toBe("true");
    fireEvent.load(replacement);
    expect(open.getAttribute("aria-busy")).toBe("false");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("reserves the same uncropped viewport across mixed image ratios and loading", () => {
    render(<SocialImageGallery images={[image, { ...secondImage, aspectRatio: { width: 1200, height: 600 } }, ...carouselImages.slice(2)]} />);
    const viewport = screen.getByRole("button", { name: "Open Image 1: A portrait" });
    expect(viewport.style.aspectRatio).toBe("600 / 1200");
    fireEvent.click(screen.getByRole("button", { name: "Next Photo" }));
    expect(screen.getByRole("button", { name: "Open Image 2: Second Photo" })).toBe(viewport);
    expect(viewport.style.aspectRatio).toBe("600 / 1200");
    expect(screen.getByRole("img").classList.contains("object-contain")).toBe(true);
  });

  it("reserves a fallback viewport when image dimensions are absent or invalid", () => {
    const view = render(<SocialImageGallery images={[{ ...image, aspectRatio: undefined }]} />);
    expect(screen.getByRole("button", { name: "Open Image 1: A portrait" }).style.aspectRatio).toBe("1 / 1");
    view.rerender(<SocialImageGallery images={[{ ...image, aspectRatio: { width: 0, height: 1200 } }]} />);
    expect(screen.getByRole("button", { name: "Open Image 1: A portrait" }).style.aspectRatio).toBe("1 / 1");
  });

  it("navigates one uncropped photo at a time using arrows, dots, and keyboard", () => {
    render(<SocialImageGallery images={carouselImages} />);
    screen.getAllByRole("img", { hidden: true }).forEach(img => fireEvent.load(img));
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByText("1 / 5")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Previous Photo" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Next Photo" }));
    expect(screen.getByRole("img").getAttribute("src")).toBe(secondImage.thumb);
    expect(screen.getByRole("button", { name: "Show Photo 2" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "View Image 2 Alt Text" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("group", { name: "Post Images" }), { key: "ArrowLeft" });
    expect(screen.getByRole("img").getAttribute("src")).toBe(image.thumb);
    fireEvent.click(screen.getByRole("button", { name: "Show Photo 2" }));
    fireEvent.keyDown(screen.getByRole("group", { name: "Post Images" }), { key: "Home" });
    expect(screen.getByText("1 / 5")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("swipes horizontally without stealing vertical scroll or opening the viewer after dragging", () => {
    render(<SocialImageGallery images={carouselImages} />);
    const button = screen.getByRole("button", { name: "Open Image 1: A portrait" });
    const container = screen.getByRole("group", { name: "Post Images" });
    const capture = mock(() => {});
    Object.defineProperty(container, "setPointerCapture", { value: capture });
    expect(container.style.touchAction).toBe("pan-y");
    pointer(button, "pointerdown", 150, 50);
    const vertical = pointer(container, "pointermove", 145, 120);
    pointer(container, "pointerup", 145, 120);
    expect(vertical.defaultPrevented).toBe(false);
    expect(capture).not.toHaveBeenCalled();
    expect(screen.getByText("1 / 5")).toBeTruthy();
    pointer(button, "pointerdown", 150, 50);
    pointer(button, "pointerdown", 140, 60, 2);
    pointer(container, "pointermove", 60, 55, 2);
    pointer(container, "pointerup", 60, 55, 2);
    expect(screen.getByText("1 / 5")).toBeTruthy();
    pointer(button, "pointerdown", 150, 50);
    const horizontal = pointer(container, "pointermove", 60, 55);
    pointer(container, "pointerup", 60, 55);
    expect(horizontal.defaultPrevented).toBe(true);
    expect(capture).toHaveBeenCalledWith(1);
    expect(screen.getByText("2 / 5")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Image 2: Second Photo" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("swipes over the carousel controls row while leaving arrow and dot taps independent", () => {
    render(<SocialImageGallery images={carouselImages} />);
    const counter = screen.getByText("1 / 5");
    pointer(counter, "pointerdown", 150, 50);
    pointer(counter, "pointermove", 60, 55);
    pointer(counter, "pointerup", 60, 55);
    expect(screen.getByText("2 / 5")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Image 2: Second Photo" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    const previous = screen.getByRole("button", { name: "Previous Photo" });
    pointer(previous, "pointerdown", 150, 50);
    expect(pointer(previous, "pointermove", 60, 55).defaultPrevented).toBe(false);
    pointer(previous, "pointerup", 60, 55);
    fireEvent.click(previous);
    expect(screen.getByText("1 / 5")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show Photo 2" }));
    expect(screen.getByText("2 / 5")).toBeTruthy();
  });

  it("pages once for a horizontal trackpad burst, ignores vertical scrolling, and reverses without a pause", () => {
    render(<SocialImageGallery images={carouselImages} />);
    const carousel = screen.getByRole("group", { name: "Post Images" });
    expect(wheel(carousel, 0, 100, true).defaultPrevented).toBe(false);
    expect(wheel(carousel, 0, 100).defaultPrevented).toBe(false);
    expect(wheel(carousel, 0, -100).defaultPrevented).toBe(false);
    expect(screen.getByText("1 / 5")).toBeTruthy();
    for (const delta of [100, 70, 40, 15, 4]) wheel(carousel, delta, 0);
    expect(screen.getByText("2 / 5")).toBeTruthy();
    wheel(carousel, -120);
    expect(screen.getByText("1 / 5")).toBeTruthy();
    wheel(carousel, 120);
    expect(screen.getByText("2 / 5")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("moves backward immediately when a previously selected photo is removed", () => {
    const sixth = { ...image, thumb: "https://publisher.example/six.jpg", alt: "Sixth Photo" };
    const view = render(<SocialImageGallery images={[...carouselImages, sixth]} />);
    fireEvent.click(screen.getByRole("button", { name: "Show Photo 6" }));
    view.rerender(<SocialImageGallery images={carouselImages} />);
    expect(screen.getByText("5 / 5")).toBeTruthy();
    wheel(screen.getByRole("group", { name: "Post Images" }), -100);
    expect(screen.getByText("4 / 5")).toBeTruthy();
  });

  it("navigates the full-screen carousel at normal zoom and keeps arrow panning when zoomed", async () => {
    imageFetch();
    render(<SocialImageGallery images={[image, secondImage]} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Image 1: A portrait" }));
    let dialog = await screen.findByRole("dialog");
    const originalDialog = dialog;
    fireEvent.keyDown(within(dialog).getByRole("group", { name: "Image Viewer" }), { key: "ArrowRight" });
    await waitFor(() => expect(within(screen.getByRole("dialog")).getByRole("img").getAttribute("src")).toBe(secondImage.fullsize));
    dialog = screen.getByRole("dialog");
    expect(dialog).toBe(originalDialog);
    expect(document.activeElement).toBe(within(dialog).getByRole("group", { name: "Image Viewer" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Zoom In" }));
    fireEvent.keyDown(within(dialog).getByRole("group", { name: "Image Viewer" }), { key: "ArrowLeft" });
    expect(within(dialog).getByRole("img").getAttribute("src")).toBe(secondImage.fullsize);
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset Zoom" }));
    const viewport = within(dialog).getByRole("group", { name: "Image Viewer" });
    pointer(viewport, "pointerdown", 50, 50);
    pointer(viewport, "pointermove", 150, 55);
    pointer(viewport, "pointerup", 150, 55);
    await waitFor(() => expect(within(screen.getByRole("dialog")).getByRole("img").getAttribute("src")).toBe(image.fullsize));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getAllByRole("button", { name: /^Open Image/ })).toHaveLength(2);
  });

  it("renders a single portrait uncropped at its intrinsic aspect ratio", () => {
    const one = renderToStaticMarkup(<SocialImageGallery images={[image]} />);
    expect(one).toContain("Post Images");
    expect(one).not.toContain("Next Photo");
    expect(one).not.toContain("grid-cols-2");
    expect(one).toContain('width="600" height="1200"');
    expect(one).toContain("h-full w-full object-contain");
    expect(one).toContain("aspect-ratio:600 / 1200");
    expect(one).not.toContain("object-cover");
    expect(one).not.toContain("max-h-96");
  });

  it.each([2, 3, 4])("shows all %i grid tiles with independent viewer targets", async count => {
    imageFetch();
    const items = carouselImages.slice(0, count);
    render(<SocialImageGallery images={items} />);
    expect(screen.getAllByRole("img")).toHaveLength(count);
    expect(screen.queryByRole("button", { name: "Next Photo" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Show Photo/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: `Open Image ${count}: ${items[count - 1].alt}` }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("img").getAttribute("src")).toBe(items[count - 1].fullsize);
    expect(within(dialog).getByRole("button", { name: `Show Photo ${count}` }).getAttribute("aria-pressed")).toBe("true");
  });

  it("switches layouts at five usable photos without treating a grid as a carousel", () => {
    const invalid = { ...carouselImages[4], thumb: "javascript:void(0)" };
    const view = render(<SocialImageGallery images={[...carouselImages.slice(0, 4), invalid]} />);
    const gallery = () => screen.getByRole("group", { name: "Post Images" });
    expect(screen.getAllByRole("button", { name: /^Open Image/ })).toHaveLength(4);
    expect(wheel(gallery(), 100, 0).defaultPrevented).toBe(false);
    view.rerender(<SocialImageGallery images={carouselImages} />);
    expect(wheel(gallery(), 0, 100).defaultPrevented).toBe(false);
    expect(screen.getByText("1 / 5")).toBeTruthy();
    expect(wheel(gallery(), 100, 0).defaultPrevented).toBe(true);
    expect(screen.getByText("2 / 5")).toBeTruthy();
    view.rerender(<SocialImageGallery images={carouselImages.slice(0, 4)} />);
    expect(wheel(gallery(), 100, 0).defaultPrevented).toBe(false);
  });

  it("keeps horizontal wheel momentum from skipping photos across viewer slide changes and does not page on vertical wheel", async () => {
    imageFetch();
    render(<SocialImageGallery images={carouselImages.slice(0, 4)} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Image 2: Second Photo" }));
    const dialog = await screen.findByRole("dialog");
    const slide = () => within(dialog).getByRole("group", { name: "Image Viewer" });
    wheel(dialog, 0, 120);
    expect(within(dialog).getByRole("button", { name: "Show Photo 2" }).getAttribute("aria-pressed")).toBe("true");
    for (const delta of [120, 84, 50, 20, 5]) wheel(slide(), delta, 0);
    expect(within(dialog).getByRole("button", { name: "Show Photo 3" }).getAttribute("aria-pressed")).toBe("true");
    wheel(slide(), -120);
    expect(within(dialog).getByRole("img").getAttribute("src")).toBe(secondImage.fullsize);
    fireEvent.click(within(dialog).getByRole("button", { name: "Alt Text" }));
    expect(within(dialog).getByText(secondImage.alt)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Show Photo 4" }));
    expect(within(dialog).getByRole("img").getAttribute("src")).toBe(carouselImages[3].fullsize);
  });

  it("opens the full-size dialog, resets zoom on reopen and does not navigate the post", async () => {
    imageFetch();
    const postClick = mock(() => undefined);
    await act(async () => {
      render(
        <div onClick={postClick}>
          <SocialImageGallery images={[image]} />
        </div>,
      );
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Open Image 1: A portrait" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("img").getAttribute("src")).toBe(
      image.fullsize,
    );
    expect(postClick).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Zoom In" }));
    expect(within(dialog).getByText("150%")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset Zoom" }));
    expect(within(dialog).getByText("100%")).toBeTruthy();
    fireEvent.wheel(within(dialog).getByRole("img").parentElement!, {
      deltaY: -200,
      clientX: 20,
      clientY: 20,
    });
    expect(within(dialog).getByText("149%")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(
      screen.getByRole("button", { name: "Open Image 1: A portrait" }),
    );
    expect(
      within(await screen.findByRole("dialog")).getByText("100%"),
    ).toBeTruthy();
  });
  it("shows badges only for described images and opens alt text independently of the image viewer", async () => {
    imageFetch();
    const postClick = mock(() => undefined);
    render(<div onClick={postClick}><SocialImageGallery images={[
      image,
      { ...image, thumb: "https://publisher.example/blank.jpg", alt: " \n\t" },
    ]} /></div>);
    const badge = screen.getByRole("button", { name: "View Image 1 Alt Text" });
    expect(screen.queryByRole("button", { name: "View Image 2 Alt Text" })).toBeNull();
    expect(badge.parentElement?.tagName).toBe("DIV");
    fireEvent.click(badge);
    const dialog = await screen.findByRole("dialog", { name: "Alt Text" });
    expect(within(dialog).getByText(image.alt)).toBeTruthy();
    expect(within(dialog).queryByRole("img")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Zoom In" })).toBeNull();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(postClick).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Open Image 1: A portrait" }));
    const viewer = await screen.findByRole("dialog");
    expect(within(viewer).getByRole("img").getAttribute("src")).toBe(image.fullsize);
  });
  it("reports unsupported clipboard rather than claiming an image was copied", async () => {
    imageFetch();
    const original = Object.getOwnPropertyDescriptor(
      globalThis,
      "ClipboardItem",
    );
    Reflect.deleteProperty(globalThis, "ClipboardItem");
    try {
      render(<><Toaster /><SocialImageGallery images={[image]} /></>);
      fireEvent.click(
        screen.getByRole("button", { name: "Open Image 1: A portrait" }),
      );
      const dialog = await screen.findByRole("dialog");
      const button = within(dialog).getByRole("button", { name: "Copy Image" });
      await waitFor(() =>
        expect((button as HTMLButtonElement).disabled).toBe(false),
      );
      fireEvent.click(button);
      expect((await within(dialog).findByRole("alert")).textContent).toContain(
        "unavailable in this browser",
      );
      expect(screen.queryByText("Image Copied")).toBeNull();
    } finally {
      if (original)
        Object.defineProperty(globalThis, "ClipboardItem", original);
    }
  });
  it("aborts original loading when the dialog closes", async () => {
    let signal: AbortSignal | undefined;
    globalThis.fetch = Object.assign(
      mock(async (_url: unknown, init?: RequestInit) => {
        signal = init?.signal as AbortSignal;
        return await new Promise<Response>(() => {});
      }),
      { preconnect: originalFetch.preconnect },
    ) as typeof fetch;
    render(<SocialImageGallery images={[image]} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Open Image 1: A portrait" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(signal?.aborted).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(signal?.aborted).toBe(true));
  });
  it("sizes video by its declared ratio with the playback rail and no redundant link", () => {
    const moderation: ModerationOpts = {
      userDid: "did:plc:viewer",
      prefs: {
        adultContentEnabled: false,
        labels: {},
        labelers: [],
        mutedWords: [],
        hiddenPosts: [],
      },
    };
    const html = renderToStaticMarkup(
      <SocialPostEmbed
        moderation={moderation}
        embed={{
          $type: "app.bsky.embed.video#view",
          cid: "bafyreia",
          playlist: "https://video.example/video.m3u8",
          aspectRatio: { width: 1080, height: 1920 },
        }}
      />,
    );
    expect(html).toContain("aspect-ratio:1080 / 1920");
    expect(html).toContain('width="1080" height="1920"');
    expect(html).toContain('aria-label="Video Controls"');
    expect(html).not.toContain("Open Video");
    expect(html).not.toContain("max-h-96");
  });
});
