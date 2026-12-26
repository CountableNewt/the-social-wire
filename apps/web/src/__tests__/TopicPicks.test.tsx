import { afterEach, beforeEach, expect, it, mock, spyOn } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { TopicPicks } from "@/components/TopicPicks";
import * as auth from "@/hooks/useAuth";
import * as market from "@/lib/marketDataClient";

const restores: (() => void)[] = [];
let did = "did:plc:alice";
beforeEach(() => {
  did = "did:plc:alice";
  const spy = spyOn(auth, "useAuth").mockImplementation(() => ({
    session: { did }, getOAuthSession: () => ({ did } as unknown as OAuthSession),
  }) as ReturnType<typeof auth.useAuth>);
  restores.push(() => spy.mockRestore());
});
afterEach(() => {
  cleanup();
  restores.splice(0).reverse().forEach(restore => restore());
  for (const topic of ["sports", "finance"]) window.localStorage.removeItem("the-social-wire.topic-picks.v1.did:plc:alice." + topic);
});

function mount(topic: "sports" | "finance") {
  const client = new QueryClient();
  restores.push(() => client.clear());
  const filter = mock((value: string) => value);
  const node = () => <QueryClientProvider client={client}><TopicPicks topic={topic} onFilter={filter} /></QueryClientProvider>;
  const view = render(node());
  return { filter, refresh: () => view.rerender(node()) };
}

it("stores arbitrary teams per viewer, ignores duplicate names and removes a saved filter", () => {
  const { filter, refresh } = mount("sports");
  for (const team of ["  Chicago Sky ", "chicago sky"]) {
    fireEvent.change(screen.getByLabelText("Team Name"), { target: { value: team } });
    fireEvent.click(screen.getByText("Add Team"));
  }
  expect(screen.getAllByLabelText(/^Remove /)).toHaveLength(1);
  did = "did:plc:bob";
  refresh();
  expect(screen.queryByText("Chicago Sky")).toBeNull();
  did = "did:plc:alice";
  refresh();
  fireEvent.click(screen.getByText("Chicago Sky"));
  expect(filter).toHaveBeenLastCalledWith("Chicago Sky");
  fireEvent.click(screen.getByLabelText("Remove Chicago Sky"));
  expect(filter).toHaveBeenLastCalledWith("");
  expect(screen.queryByText("Chicago Sky")).toBeNull();
});

it("only searches on submit and fetches a dated, attributed quote on request", async () => {
  const search = spyOn(market, "searchMarketSymbols").mockResolvedValue([{ ticker: "NVDA", name: "NVIDIA" }]);
  const quotes = spyOn(market, "fetchMarketQuotes").mockResolvedValue([{
    ticker: "NVDA", price: 138.42, previousClose: 135.16, change: 3.26, changePercent: 2.41,
    asOf: "2026-12-09T19:00:00Z", marketOpen: true, stale: true,
  }]);
  restores.push(() => search.mockRestore(), () => quotes.mockRestore());
  const { filter } = mount("finance");
  fireEvent.change(screen.getByLabelText("Stock or ETF"), { target: { value: "nvid" } });
  expect(search).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Search"));
  fireEvent.click(await screen.findByText("NVIDIA"));
  expect(search).toHaveBeenCalledTimes(1);
  expect(filter).toHaveBeenCalledWith("NVDA");
  expect(quotes).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Quote for NVDA"));
  const attribution = await screen.findByText(/Tiingo.*As of.*Delayed/);
  expect(attribution.querySelector("time")?.dateTime).toBe("2026-12-09T19:00:00Z");
  expect(quotes).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByLabelText("Remove NVDA"));
  expect(screen.queryByText(/Tiingo/)).toBeNull();
});

it("preserves watchlist controls if the market catalog is unavailable", async () => {
  const search = spyOn(market, "searchMarketSymbols").mockRejectedValue(new Error("offline"));
  restores.push(() => search.mockRestore());
  mount("finance");
  fireEvent.change(screen.getByLabelText("Stock or ETF"), { target: { value: "ABC" } });
  fireEvent.click(screen.getByText("Search"));
  expect((await screen.findByRole("alert")).textContent).toContain("unavailable");
});
