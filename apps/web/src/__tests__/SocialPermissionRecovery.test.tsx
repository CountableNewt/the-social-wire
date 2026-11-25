import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import * as OAuth from "@/lib/auth";
import { SocialPermissionRecovery } from "@/components/Social/SocialPermissionRecovery";
import type { OAuthFeature } from "@/lib/progressiveOAuthScopes";

const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });
function authFixture() {
  const session = { did: "did:plc:reader" } as unknown as OAuthSession;
  const signOut = mock(async () => {});
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did: session.did }, getOAuthSession: () => session, signOut } as unknown as ReturnType<typeof Auth.useAuth>);
  restores.push(() => auth.mockRestore());
  return { session, signOut };
}
for (const [feature, label] of [["socialRead", "Social"], ["posting", "Posting"], ["chat", "Messages"], ["livePosts", "Live Posts"]] as const satisfies readonly (readonly [OAuthFeature, string])[]) {
  it(`requests only ${feature} approval after an explicit click`, async () => {
    const { session, signOut } = authFixture();
    const renew = spyOn(OAuth, "ensureFeatureScopes").mockResolvedValue(undefined);
    restores.push(() => renew.mockRestore());
    render(<SocialPermissionRecovery feature={feature} />);
    expect(renew).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: `Allow ${label} Permissions` }));
    await waitFor(() => expect(renew).toHaveBeenCalledWith(session, feature));
    await waitFor(() => expect((screen.getByRole("button", { name: `Allow ${label} Permissions` }) as HTMLButtonElement).disabled).toBe(false));
    expect(signOut).not.toHaveBeenCalled();
  });
}
it("retains the account on failed approval and offers a retry without exposing provider errors", async () => {
  const { session, signOut } = authFixture();
  const renew = spyOn(OAuth, "ensureFeatureScopes").mockRejectedValueOnce(new Error("private provider payload")).mockResolvedValue(undefined);
  restores.push(() => renew.mockRestore());
  render(<SocialPermissionRecovery />);
  fireEvent.click(screen.getByRole("button", { name: "Allow Posting Permissions" }));
  await screen.findByRole("alert");
  expect(screen.queryByText(/private provider payload/)).toBeNull();
  expect(signOut).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Allow Posting Permissions" }));
  await waitFor(() => expect(renew).toHaveBeenCalledTimes(2));
  expect(renew.mock.calls[1]).toEqual([session, "posting"]);
});
