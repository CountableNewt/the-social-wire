import { afterEach, beforeEach, expect, it } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ModerationOpts } from "@atproto/api";
import { fireEvent, render } from "@testing-library/react";
import { SocialPostEmbed } from "@/components/Social/SocialPostEmbed";
import { StreamPlayerProvider } from "@/components/media/StreamPlayerProvider";

const restores: (() => void)[] = [];
beforeEach(() => {
  for (const [name, value] of Object.entries({ getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0), cancelAnimationFrame: clearTimeout })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restores.push(() => { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); });
  }
});
afterEach(() => { restores.splice(0).reverse().forEach(restore => restore()); });

const external = { uri: "https://stream.place/xan.lol", title: "Stream Announcement", description: "Playing Minecraft", thumb: "https://example.com/minecraft.jpg" };
const moderation: ModerationOpts = { userDid: "did:plc:viewer", prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] } };
const stream = { handle: "xan.lol", title: "Sunset Build", did: "did:plc:example", viewers: 0, activity: "Minecraft" };

function post(streams: typeof stream[]) {
  const client = new QueryClient();
  client.setQueryData(["streamplace", "live-directory"], streams);
  return render(<QueryClientProvider client={client}><StreamPlayerProvider><SocialPostEmbed
    embed={{ $type: "app.bsky.embed.external#view", external }} moderation={moderation}
  /></StreamPlayerProvider></QueryClientProvider>);
}
it("shows current broadcast metadata without mounting a player or repeating the post author", () => {
  const view = post([stream]);
  try {
    expect(view.container.querySelector("video, iframe")).toBeNull();
    expect(view.getByText("Live")).toBeTruthy();
    expect(view.getByText("Sunset Build")).toBeTruthy();
    expect(view.getByLabelText("0 viewers")).toBeTruthy();
    expect(view.getByRole("button", { name: "More Stream Actions for @xan.lol" })).toBeTruthy();
    expect(view.queryByText("@xan.lol")).toBeNull();
  } finally { view.unmount(); }
});
it("retains the original preview without claiming a historical announcement is live", () => {
  const view = post([]);
  try {
    expect(view.queryByText("Live")).toBeNull();
    expect(view.getByText("Stream Announcement")).toBeTruthy();
    expect(view.container.querySelector("img")?.src).toBe(external.thumb);
    expect(view.getByRole("button", { name: "Watch Stream from @xan.lol" })).toBeTruthy();
  } finally { view.unmount(); }
});

it("exposes stream and mini-player actions from the embedded post menu", async () => {
  const view = post([stream]);
  try {
    fireEvent.keyDown(view.getByRole("button", { name: "More Stream Actions for @xan.lol" }), { key: "ArrowDown" });
    expect(await view.findByRole("menuitem", { name: "Watch Stream" })).toBeTruthy();
    expect(view.getByRole("menuitem", { name: "Watch in Mini Player" })).toBeTruthy();
    expect(view.getByRole("menuitem", { name: "Open on Streamplace" }).getAttribute("href")).toBe(external.uri);
  } finally { view.unmount(); }
});
