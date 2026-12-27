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

    // Tangled embed uses the shared ForgeLanguageBar language-to-color mapping.
    const languageSegments = cards[3]?.querySelectorAll("ul[aria-label='Language breakdown'] li span[style]");
    expect(languageSegments?.length).toBe(3);
    expect(
      Array.from(languageSegments ?? []).map((el) => (el as HTMLElement).style.backgroundColor),
    ).toEqual(["rgb(49, 120, 198)", "rgb(0, 173, 216)", "rgb(240, 81, 56)"]);

    // Multi-column preview reflects the real workspace chrome (MAX_COLUMNS = 10).
    expect(cards[4]?.textContent).toContain("2 / 10 Columns");
    expect(cards[4]?.textContent).toContain("Single View");
    expect(cards[4]?.textContent).toContain("Update Saved");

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
