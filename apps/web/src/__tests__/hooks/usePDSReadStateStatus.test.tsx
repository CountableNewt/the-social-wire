import { afterEach, expect, spyOn, test } from "bun:test";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { ReadStateError } from "@thesocialwire/read-state";
import * as Auth from "@/hooks/useAuth";
import * as Runtime from "@/lib/pdsReadStateRuntime";
import type { PDSReadStateSync } from "@/lib/pdsReadStateSync";
import { READ_STATE_RESTORING_MESSAGE } from "@/lib/pdsReadStateMessages";
import { usePDSReadStateStatus } from "@/hooks/usePDSReadStateStatus";

const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).forEach(restore => restore()); });

function fixture(bootstrapError: unknown, statusError?: unknown) {
  const oauth = { did: "did:plc:viewer" } as unknown as OAuthSession;
  const getOAuthSession = () => oauth;
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did: oauth.did }, getOAuthSession, oauthSessionReloadSeq: 0 } as ReturnType<typeof Auth.useAuth>);
  const runtime = spyOn(Runtime, "loadPDSReadStateSync").mockResolvedValue({
    retain: () => () => {},
    bootstrap: async () => { throw bootstrapError; },
    status: async () => {
      if (statusError) throw statusError;
      return { authority: "pds", migrationState: "verified", legacyRevision: 0, projectionReady: false };
    },
    snapshot: async () => ({ viewerDid: oauth.did, entries: [] }),
  } as unknown as PDSReadStateSync);
  restores.push(() => auth.mockRestore(), () => runtime.mockRestore());
}

test("bootstrap recovery failures preserve the actionable restoration message", async () => {
  fixture(new ReadStateError("projection_not_ready"));
  const hook = renderHook(usePDSReadStateStatus);
  await waitFor(() => expect(hook.result.current.error).toBe(READ_STATE_RESTORING_MESSAGE));
});

test("denied read-history access asks for sign-in even when status refresh also fails", async () => {
  fixture(new ReadStateError("reauthorize"), new ReadStateError("reauthorize"));
  const hook = renderHook(usePDSReadStateStatus);
  await waitFor(() => expect(hook.result.current.error).toContain("Sign in again"));
  expect(hook.result.current.error).toContain("Pending changes remain");
});

test("unknown bootstrap failures retain the unavailable notice", async () => {
  fixture(new Error("network failed"));
  const hook = renderHook(usePDSReadStateStatus);
  await waitFor(() => expect(hook.result.current.error).toContain("Read history sync is unavailable"));
});
