import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/lib/auth";
import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import { OAuthFeatureBoundary } from "@/components/Auth/OAuthFeatureBoundary";

afterEach(cleanup);

it("keeps an authorized editor mounted while the same viewer receives an updated OAuth handle", async () => {
  const handle = () => ({ did: "did:plc:viewer", getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }) }) as unknown as OAuthSession;
  const view = render(<OAuthFeatureBoundary session={handle()} revision={1} requiredFeature="feedback"><input aria-label="Unsent Feedback" defaultValue="" /></OAuthFeatureBoundary>);
  const input = await screen.findByLabelText("Unsent Feedback") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Keep this unsent text" } });
  view.rerender(<OAuthFeatureBoundary session={handle()} revision={2} requiredFeature="feedback"><input aria-label="Unsent Feedback" defaultValue="" /></OAuthFeatureBoundary>);
  expect(screen.getByLabelText("Unsent Feedback")).toBe(input);
  await waitFor(() => expect((screen.getByLabelText("Unsent Feedback") as HTMLInputElement).value).toBe("Keep this unsent text"));
});

it("does not preserve an editor across a viewer change", async () => {
  const handle = (did: string) => ({ did, getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }) }) as unknown as OAuthSession;
  const view = render(<OAuthFeatureBoundary session={handle("did:plc:first")} revision={1} requiredFeature="feedback"><input aria-label="Private Feedback" defaultValue="" /></OAuthFeatureBoundary>);
  const input = await screen.findByLabelText("Private Feedback") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "First account only" } });
  view.rerender(<OAuthFeatureBoundary session={handle("did:plc:second")} revision={2} requiredFeature="feedback"><input aria-label="Private Feedback" defaultValue="" /></OAuthFeatureBoundary>);
  expect(screen.queryByLabelText("Private Feedback")).toBeNull();
  expect((await screen.findByLabelText("Private Feedback") as HTMLInputElement).value).toBe("");
});

it("ignores a permission completion from the account that was replaced", async () => {
  let finish!: () => void;
  const approval = new Promise<void>(resolve => { finish = resolve; });
  let oldReads = 0;
  const previous = { did: "did:plc:previous", getTokenInfo: async () => ({ scope: oldReads++ ? AT_PROTO_OAUTH_SCOPES : "atproto" }) } as unknown as OAuthSession;
  const current = { did: "did:plc:current", getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }) } as unknown as OAuthSession;
  const approve = spyOn(Auth, "ensureFeatureScopes").mockImplementation(() => approval);
  try {
    const view = render(<OAuthFeatureBoundary session={previous} revision={1} requiredFeature="feedback"><input aria-label="Current Feedback" /></OAuthFeatureBoundary>);
    fireEvent.click(await screen.findByRole("button", { name: "Continue To Permission Approval" }));
    view.rerender(<OAuthFeatureBoundary session={current} revision={2} requiredFeature="feedback"><input aria-label="Current Feedback" /></OAuthFeatureBoundary>);
    expect(await screen.findByLabelText("Current Feedback")).toBeTruthy();
    await act(async () => { finish(); await approval; });
    expect(screen.getByLabelText("Current Feedback")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  } finally { approve.mockRestore(); }
});

it("does not open consent on mount and recovers an already-approved grant after a transient read error", async () => {
  let reads = 0;
  const session = {
    did: "did:plc:viewer",
    getTokenInfo: async () => {
      if (reads++ === 0) throw new Error("offline");
      return { scope: AT_PROTO_OAUTH_SCOPES };
    },
  } as unknown as OAuthSession;
  const approve = spyOn(Auth, "ensureFeatureScopes").mockResolvedValue();
  try {
    render(<OAuthFeatureBoundary session={session} revision={1} requiredFeature="feedback"><input aria-label="Feedback Text" /></OAuthFeatureBoundary>);
    const button = await screen.findByRole("button", { name: "Continue To Permission Approval" });
    expect(approve).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Feedback Text")).toBeNull();
    fireEvent.click(button);
    expect(await screen.findByLabelText("Feedback Text")).toBeTruthy();
    expect(approve).toHaveBeenCalledWith(session, "feedback");
  } finally { approve.mockRestore(); }
});

it("keeps editors unmounted on failure and offers retry without leaking provider details", async () => {
  const read = mock(async () => ({ scope: "atproto" }));
  const session = { did: "did:plc:viewer", getTokenInfo: read } as unknown as OAuthSession;
  const approve = spyOn(Auth, "ensureFeatureScopes").mockRejectedValue(new Error("private provider payload"));
  try {
    render(<OAuthFeatureBoundary session={session} revision={1} requiredFeature="feedback"><input aria-label="Feedback Text" /></OAuthFeatureBoundary>);
    const button = await screen.findByRole("button", { name: "Continue To Permission Approval" });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Couldn’t Open Permission Approval. Please Try Again."));
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByLabelText("Feedback Text")).toBeNull();
    expect(screen.queryByText(/private provider payload/)).toBeNull();
    expect(screen.getByRole("link", { name: "Back To Reader" }).getAttribute("href")).toBe("/read");
  } finally { approve.mockRestore(); }
});
