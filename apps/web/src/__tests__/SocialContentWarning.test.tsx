import { afterEach, expect, it } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SocialContentWarning } from "@/components/Social/SocialContentWarning";

const warning = { filter: false, blur: true, noOverride: false };
afterEach(cleanup);

it("mounts warned content only after explicit reveal and supports hiding again", () => {
  render(<div onClick={() => { throw new Error("Warning action navigated the post"); }}><SocialContentWarning decision={warning} label="Post"><p>Sensitive Body</p></SocialContentWarning></div>);
  expect(screen.queryByText("Sensitive Body")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show Post" }));
  expect(screen.getByText("Sensitive Body")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Hide Post" }).getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Hide Post" }));
  expect(screen.queryByText("Sensitive Body")).toBeNull();
});

it("never offers reveal for hidden or non-overridable content", () => {
  const view = render(<SocialContentWarning decision={{ ...warning, noOverride: true }} label="Media"><p>Sensitive Body</p></SocialContentWarning>);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByText("Sensitive Body")).toBeNull();
  view.rerender(<SocialContentWarning decision={{ ...warning, filter: true }} label="Media"><p>Sensitive Body</p></SocialContentWarning>);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByText("Sensitive Body")).toBeNull();
});

it("resets reveal when its post or preference boundary changes", () => {
  const view = render(<SocialContentWarning key="post-1:settings-1" decision={warning} label="Quoted Post"><p>Sensitive Body</p></SocialContentWarning>);
  fireEvent.click(screen.getByRole("button", { name: "Show Quoted Post" }));
  view.rerender(<SocialContentWarning key="post-1:settings-2" decision={warning} label="Quoted Post"><p>Sensitive Body</p></SocialContentWarning>);
  expect(screen.queryByText("Sensitive Body")).toBeNull();
});
