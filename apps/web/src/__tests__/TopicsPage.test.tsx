import { afterEach, expect, it, spyOn } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Navigation from "next/navigation";
import * as Auth from "@/hooks/useAuth";
import * as Catalog from "@/hooks/useBlueskySocialCatalog";
import * as Header from "@/components/FeedHeader/FeedHeader";
import * as Topics from "@/lib/topicArticles";
import TopicsPage from "@/app/topics/page";

const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });

it("filters locally, keeps remote search explicit and restores the feed after an outage", async () => {
  const did = "did:plc:viewer";
  const moderation = { userDid: did, prefs: { labelers: [] } };
  const session = { did };
  const client = new QueryClient();
  const load = spyOn(Topics, "loadTopicArticles").mockImplementation(async args => {
    if (args.search) throw new Error("Unavailable");
    return [{ title: "The Final", description: "Recap", url: "https://example.com/game", sharers: ["fan.test"] }];
  });
  const params = new URLSearchParams("topic=sports");
  const spies = [
    load,
    spyOn(Auth, "useAuth").mockReturnValue({ session, getOAuthSession: () => session } as unknown as ReturnType<typeof Auth.useAuth>),
    spyOn(Catalog, "useBlueskySocialCatalog").mockReturnValue({ data: { moderation } } as unknown as ReturnType<typeof Catalog.useBlueskySocialCatalog>),
    spyOn(Navigation, "useSearchParams").mockReturnValue(params as ReturnType<typeof Navigation.useSearchParams>),
    spyOn(Header, "FeedHeader").mockImplementation(({ children }) => <header>{children}</header>),
  ];
  restores.push(() => client.clear(), ...spies.map(spy => () => spy.mockRestore()));
  const view = render(<QueryClientProvider client={client}><TopicsPage /></QueryClientProvider>);
  expect(await screen.findByText("The Final")).toBeTruthy();
  expect(screen.queryByRole("navigation", { name: "Article Topics" })).toBeNull();
  expect(screen.getByText("Shared by @fan.test")).toBeTruthy();
  expect(screen.getByRole("link").getAttribute("href")).toBe("https://example.com/game");
  const filter = screen.getByLabelText("Filter Articles");
  fireEvent.change(filter, { target: { value: "Lions" } });
  expect(screen.getByText("No articles match your filter.")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText(/Search .* for More Articles/));
  expect(await screen.findByText(/Search is unavailable/)).toBeTruthy();
  expect(load.mock.calls[1][0].search).toBe("Lions");
  fireEvent.click(screen.getByText("Back to Filtered Articles"));
  fireEvent.change(filter, { target: { value: "fan.test" } });
  await waitFor(() => expect(screen.getByText("The Final")).toBeTruthy());
  expect(load).toHaveBeenCalledTimes(2);
  for (const topic of ["sports", "finance", "wire", "circle"]) {
    params.set("topic", topic);
    view.rerender(<QueryClientProvider client={client}><TopicsPage /></QueryClientProvider>);
    const sidebar = screen.getByRole("complementary", { name: "Search and Filter" });
    expect(sidebar.contains(screen.getByLabelText("Filter Articles"))).toBe(true);
    expect(sidebar.contains(await screen.findByText("The Final"))).toBe(false);
    expect(sidebar.contains(screen.queryByLabelText("Stock or ETF"))).toBe(topic === "finance");
    expect(sidebar.contains(screen.queryByLabelText("Team Name"))).toBe(topic === "sports");
  }
});
