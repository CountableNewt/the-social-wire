import { describe, expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";

import {
  SidebarCountBadge,
  readLaterSavedCountLabel,
} from "@/components/AppSidebar/SidebarCountBadge";

describe("SidebarCountBadge", () => {
  it("formats singular and plural saved link labels", () => {
    expect(readLaterSavedCountLabel(1)).toBe("1 saved link");
    expect(readLaterSavedCountLabel(2)).toBe("2 saved links");
  });

  it("renders the active Read Later count", () => {
    render(<SidebarCountBadge kind="saved" count={3} />);

    const badge = screen.getByLabelText("3 saved links");
    expect(badge.textContent).toBe("3");
    expect(Array.from(badge.classList)).toEqual(expect.arrayContaining(["border", "border-(--purple-border)"]));
  });

  it("hides zero counts", () => {
    const { container } = render(<SidebarCountBadge kind="saved" count={0} />);

    expect(container.childElementCount).toBe(0);
  });
});

it("keeps zero totals visible but hides the publication placeholder", () => {
  const { container, rerender } = render(<SidebarCountBadge kind="total" count={0} />);
  expect(container.textContent?.trim()).toBe("0");
  expect(container.firstElementChild?.classList.contains("border")).toBe(true);
  rerender(<SidebarCountBadge placement="publication" count={0} />);
  expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  rerender(<SidebarCountBadge placement="publication" count={130} />);
  expect(container.firstElementChild?.getAttribute("aria-label")).toBe("130 unread");
  expect(container.firstElementChild?.classList.contains("opacity-0")).toBe(false);
});
