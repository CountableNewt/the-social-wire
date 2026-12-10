import { expect, it, mock } from "bun:test";
import { act, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SocialFeedViewportBoundary } from "@/components/Social/SocialFeedViewportBoundary";
import { renderToStaticMarkup } from "react-dom/server";
import { SocialExternalEmbed } from "@/components/Social/SocialExternalEmbed";
import { StandardSiteArticleCard } from "@/components/Social/StandardSiteArticleCard";

const external = { uri: "https://example.com/article", title: "Article", description: "Description", thumb: "https://example.com/cover.png" };

it("reserves the same thumbnail space before load and after standard.site enrichment", () => {
  const fallback = renderToStaticMarkup(<SocialExternalEmbed external={external} href={external.uri} />);
  const enriched = renderToStaticMarkup(<StandardSiteArticleCard thumb={external.thumb} metadata={{
    documentUri: "at://did:plc:author/site.standard.document/article", publicationUri: "at://did:plc:author/site.standard.publication/site",
    publicationName: "Publication", publicationUrl: "https://example.com", articleUrl: external.uri,
    title: external.title, description: external.description, authorDid: "did:plc:author",
  }} />);
  for (const html of [fallback, enriched]) {
    const node = document.createElement("div");
    node.innerHTML = html;
    const image = node.querySelector("img")!;
    expect(image.parentElement!.className).toBe("relative h-48 w-full bg-muted sm:h-60");
    expect(image.className).toBe("absolute inset-0 h-full w-full object-cover");
    expect(image.getAttribute("src")).toBe(external.thumb);
  }
});

it("does not reserve thumbnail space when an external preview has no safe image", () => {
  for (const thumb of [undefined, "javascript:alert(1)"]) {
    const html = renderToStaticMarkup(<SocialExternalEmbed external={{ ...external, thumb }} href={external.uri} />);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("h-48");
  }
});

it("starts rich cards inside the timeline's lookahead while distant posts retain their fallback", () => {
  const root = document.createElement("div");
  Object.defineProperty(root, "clientHeight", { value: 700 });
  document.body.append(root);
  const href = "https://tangled.org/samclemente.me/the-social-wire";
  const client = new QueryClient();
  client.setQueryData(["socialForgeEmbed", href], {
    kind: "repo", provider: "tangled", href, ownerHandle: "samclemente.me", name: "the-social-wire",
    topics: [], languages: [], defaultBranch: "main",
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");
  let notify: (near: boolean) => void = () => { throw new Error("observer missing"); };
  const disconnect = mock();
  class Observer {
    constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
      expect(options.root).toBe(root);
      expect(options.rootMargin).toBe("1400px 0px");
      notify = near => callback([{ isIntersecting: near } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    observe() {}
    disconnect = disconnect;
  }
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: Observer });
  try {
    const view = render(<QueryClientProvider client={client}>
      <SocialFeedViewportBoundary container={{ current: root }} scope="feed" resetKey={0}>
        <SocialExternalEmbed external={{ ...external, uri: href }} href={href} />
      </SocialFeedViewportBoundary>
    </QueryClientProvider>, { container: root });
    act(() => notify(false));
    expect(view.queryByText("Open Repository")).toBeNull();
    act(() => notify(true));
    expect(view.getByText("Open Repository")).toBeTruthy();
    expect(disconnect).toHaveBeenCalled();
    view.unmount();
  } finally {
    if (original) Object.defineProperty(globalThis, "IntersectionObserver", original);
    else Reflect.deleteProperty(globalThis, "IntersectionObserver");
    client.clear();
    root.remove();
  }
});
