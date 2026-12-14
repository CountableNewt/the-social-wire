import { expect, it, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TopicArticleCard } from "@/components/EntryList/TopicArticleCard";
import * as Auth from "@/hooks/useAuth";
import * as Preview from "@/lib/composeLinkPreviewClient";

it.each([true, false])("only requests publisher metadata when a visible card needs it (has thumbnail: %p)", async hasThumb => {
  const client = new QueryClient();
  const session = { did: "did:plc:viewer" };
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session, getOAuthSession: () => session } as unknown as ReturnType<typeof Auth.useAuth>);
  const image = "https://example.org/og.jpg";
  const preview = spyOn(Preview, "fetchLinkPreview").mockResolvedValue({ image });
  const original = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");
  let show: (() => void) | undefined;
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      show = () => callback([{ isIntersecting: true }]);
    }
    observe() {}
    disconnect() {}
  } });
  try {
    const thumbnail = hasThumb ? "https://example.org/example.png" : undefined;
    const article = { url: "https://example.org/article", title: "Cats &amp; Dogs", description: "A summary", thumbnail,
      sharers: ["a.test", "b.test", "c.test", "d.test"] };
    const { container } = render(<QueryClientProvider client={client}><TopicArticleCard article={article} /></QueryClientProvider>);
    expect(screen.getByText("Cats & Dogs")).toBeTruthy();
    expect(screen.getByText("Shared by @a.test, @b.test, @c.test and 1 more")).toBeTruthy();
    expect(screen.queryByText("?")).toBeNull();
    if (hasThumb) {
      const img = container.querySelector('img[width="192"]')!;
      expect(img.getAttribute("src")).toBe(thumbnail!);
      fireEvent.error(img);
    }
    expect(preview).not.toHaveBeenCalled();
    await act(async () => { show!(); });
    await waitFor(() => expect(container.querySelector('img[width="192"]')?.getAttribute("src")).toBe(image));
    expect(preview).toHaveBeenCalledTimes(1);
    fireEvent.error(container.querySelector('img[width="192"]')!);
    expect(container.querySelector('img[width="192"]')).toBeNull();
    expect(screen.getByRole("link").getAttribute("href")).toBe(article.url);
  } finally {
    cleanup();
    auth.mockRestore();
    preview.mockRestore();
    client.clear();
    if (original) Object.defineProperty(globalThis, "IntersectionObserver", original);
    else Reflect.deleteProperty(globalThis, "IntersectionObserver");
  }
});
