import { afterEach, expect, it, spyOn } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import * as Spaces from "@/lib/personalSpaceClient";
import { PersonalSpaceCleanupNotice } from "@/components/Account/PersonalSpaceCleanupNotice";

const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });
it("reports verified private copy and pending public cleanup without offering feature consent", () => {
  const oauth = { did: "did:plc:cleanup-test" } as unknown as OAuthSession;
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did: oauth.did }, getOAuthSession: () => oauth } as ReturnType<typeof Auth.useAuth>);
  const client = spyOn(Spaces, "personalSpaceClient").mockReturnValue({ pendingCleanupCollections: new Set(["app.thesocialwire.preferences"]) } as ReturnType<typeof Spaces.personalSpaceClient>);
  restores.push(() => auth.mockRestore(), () => client.mockRestore());
  render(<PersonalSpaceCleanupNotice />);
  expect(screen.getByRole("status").textContent).toContain("Space copy is verified");
  expect(screen.getByRole("status").textContent).toContain("public copy is pending");
  expect(screen.queryByRole("button")).toBeNull();
});
