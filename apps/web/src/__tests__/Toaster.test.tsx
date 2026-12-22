import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Toaster } from "@/components/shared/Toaster";
import { ToastViewerCleanup } from "@/components/shared/ToastViewerCleanup";
import * as Auth from "@/hooks/useAuth";
import { toast } from "@/lib/toast";

afterEach(cleanup);

test("renders feedback outside the component that raised it and dismisses it", async () => {
  const view = render(<div data-testid="host"><Toaster /></div>);
  act(() => { toast.success("Profile Saved", { description: "Your changes are live." }); });
  const card = await screen.findByRole("group", { name: "Profile Saved" });
  expect(card.textContent).toContain("Your changes are live.");
  expect(view.getByTestId("host").contains(card)).toBe(false);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss Notification" }));
  await waitFor(() => expect(screen.queryByText("Profile Saved") === null).toBe(true));
});

test("announces errors assertively and runs the action once", async () => {
  const retry = mock(() => {});
  render(<Toaster />);
  act(() => { toast.error("Could Not Save", { action: { label: "Retry", onClick: retry } }); });
  expect((await screen.findByRole("alert")).textContent).toBe("Could Not Save");
  fireEvent.click(screen.getByRole("button", { name: "Retry", hidden: true }));
  expect(retry).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByRole("alert") === null).toBe(true));
});

test("reuses one card for a repeated ID", async () => {
  render(<Toaster />);
  act(() => { toast.error("First", { id: "save" }); toast.success("Second", { id: "save" }); });
  await screen.findByRole("group", { name: "Second" });
  expect(document.querySelectorAll('[data-slot="toast"]')).toHaveLength(1);
});

test("clears persistent feedback when the account changes", async () => {
  let did = "did:plc:alice";
  const auth = spyOn(Auth, "useAuth").mockImplementation(() => ({ session: { did } }) as ReturnType<typeof Auth.useAuth>);
  try {
    const tree = () => <><Toaster /><ToastViewerCleanup /></>;
    const view = render(tree());
    act(() => { toast.info("Needs Attention", { timeout: 0 }); });
    await screen.findByText("Needs Attention");
    view.rerender(tree());
    expect(screen.getByText("Needs Attention")).toBeTruthy();
    did = "did:plc:bob";
    view.rerender(tree());
    await waitFor(() => expect(screen.queryByText("Needs Attention") === null).toBe(true));
  } finally { auth.mockRestore(); }
});
