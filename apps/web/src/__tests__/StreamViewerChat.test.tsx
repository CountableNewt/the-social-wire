import { afterEach, expect, it, spyOn } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StreamViewerChat } from "@/components/media/StreamViewerChat";
import * as actors from "@/lib/forgeEmbed/forgeAtprotoHelpers";

const did = "did:plc:q7suwaz53ztc4mbiqyygbn43";
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach(client => client.clear());
});

function mount(channel: string, node = "https://stream.place") {
  const client = new QueryClient();
  clients.push(client);
  return render(
    <QueryClientProvider client={client}><StreamViewerChat node={node} channel={channel} /></QueryClientProvider>,
  );
}

it("opens the interactive chat and keeps the same first-party destination available", () => {
  mount(did);
  const frame = screen.getByTitle("Interactive Streamplace Chat");
  const src = new URL(frame.getAttribute("src")!);
  expect(src.origin).toBe("https://stream.place");
  expect(decodeURIComponent(src.pathname)).toBe(`/chat-popout/${did}`);
  expect(src.searchParams.get("reverse")).toBe("true");
  expect(src.searchParams.has("hideChatBox")).toBe(false);
  expect(src.searchParams.has("hidePinnedComments")).toBe(false);
  const fallback = screen.getByRole("link", { name: "Open on Streamplace" });
  expect(fallback.getAttribute("href")).toBe(src.href);
  expect(fallback.getAttribute("target")).toBe("_blank");
  expect(screen.getByRole("status").textContent).toBe("Loading chat…");
  fireEvent.load(frame);
  expect(screen.queryByRole("status")).toBeNull();
});

it("resolves channel handles to the documented DID-based chat route", async () => {
  const resolve = spyOn(actors, "resolveActorDid").mockResolvedValue(did);
  try {
    mount("xan.lol", "https://live.example.org");
    expect(screen.getByRole("status").textContent).toContain("Finding");
    const frame = await screen.findByTitle("Interactive Streamplace Chat");
    expect(decodeURIComponent(frame.getAttribute("src")!)).toBe(`https://live.example.org/chat-popout/${did}?reverse=true`);
    expect(resolve).toHaveBeenCalledWith("xan.lol", expect.anything());
  } finally {
    resolve.mockRestore();
  }
});

it("can recover from lookup failure and offers the first-party channel meanwhile", async () => {
  const resolve = spyOn(actors, "resolveActorDid").mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValue(did);
  try {
    mount("xan.lol");
    const retry = await screen.findByRole("button", { name: "Retry Chat" });
    expect(screen.getByRole("link", { name: "Open on Streamplace" }).getAttribute("href")).toBe("https://stream.place/xan.lol");
    fireEvent.click(retry);
    expect(await screen.findByTitle("Interactive Streamplace Chat")).toBeTruthy();
  } finally {
    resolve.mockRestore();
  }
});

it("rejects malformed node origins before creating any frame or link", () => {
  mount(did, "javascript:alert(1)");
  expect(screen.getByRole("status").textContent).toContain("unavailable");
  expect(screen.queryByTitle("Interactive Streamplace Chat")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});
