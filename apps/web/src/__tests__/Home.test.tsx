import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, render, screen, within } from "@testing-library/react";
import Home from "@/app/page";

afterEach(() => {
  cleanup();
});

describe("Landing page feature availability", () => {
  it("features the Atmosphere ecosystem and live surfaces with a single Sign In flow", () => {
    render(<Home />);

    const cards = screen.getAllByRole("article");
    expect(cards.map((card) => within(card).getByRole("heading").textContent)).toEqual([
      "Publications & Read Later",
      "Themed Publication Cards",
      "Social, Events & Live Streams",
      "Rich Tangled Embeds",
      "Multi-Column & Saved Layouts",
    ]);

    expect(cards[3]?.textContent).not.toContain("Saved Layouts");
    expect(cards[4]?.textContent).not.toContain("Tangled");

    const bodyText = document.body.textContent ?? "";
    expect(bodyText).toMatch(/Atmosphere/i);
    for (const tool of ["Leaflet", "pckt", "Offprint", "Bluesky", "Tangled", "L@tr Link", "Streamplace", "RSS"]) {
      expect(bodyText).toContain(tool);
    }
    expect(bodyText).not.toMatch(/ATProto|PDS|podcast/i);

    const signInLinks = screen.getAllByRole("link", { name: /^Sign In$/i });
    expect(signInLinks.length).toBeGreaterThanOrEqual(2);
    for (const link of signInLinks) {
      expect(link.getAttribute("href")).toBe("/login");
    }
    expect(screen.queryByRole("link", { name: /Start Reading/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /Sign In with Bluesky/i })).toBeNull();
    expect(
      screen.getAllByRole("link").some((link) => link.getAttribute("href") === "/podcasts"),
    ).toBe(false);
  });
});
