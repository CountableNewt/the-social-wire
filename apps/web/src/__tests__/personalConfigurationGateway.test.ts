import { afterEach, expect, spyOn, test } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Configuration from "@/lib/personalConfigurationRepository";
import * as Upstream from "@/lib/latrGatewayUpstreamDpop";
import * as Attestation from "@/lib/pdsSessionAttestation";
import { gatewayFetch } from "@/lib/socialWireGatewayClient";

const restores: (() => void)[] = [];
afterEach(() => restores.splice(0).reverse().forEach(restore => restore()));

test("private reader, bulk and list routes carry configuration credentials while recovery stays independent", async () => {
  const prepare = spyOn(Configuration,"preparePersonalConfiguration").mockResolvedValue("private-delegation");
  const proof = spyOn(Attestation,"createPdsSessionAttestationProof").mockResolvedValue("session-proof");
  const upstream=spyOn(Upstream,"createUpstreamDpopProof").mockResolvedValue("route-proof");
  restores.push(() => prepare.mockRestore(),() => proof.mockRestore(),() => upstream.mockRestore());
  let seen: Headers | undefined;
  const oauth = { did:"did:plc:viewer", fetchHandler:async (_url: unknown,init?: RequestInit) => { seen=new Headers(init?.headers);return Response.json({}); } } as unknown as OAuthSession;
  for (const path of ["/v1/appview/bootstrap-stream","/v1/lists","/xrpc/app.thesocialwire.publication.getSidebar","/xrpc/app.thesocialwire.appview.getReadAgeOptions","/xrpc/app.thesocialwire.appview.prepareReadState","/xrpc/app.thesocialwire.appview.markReadBefore","/xrpc/app.thesocialwire.appview.markAllRead"]) {
    await gatewayFetch(oauth,path);
    expect(seen?.get("X-ATProto-Space-Delegation")).toBe("private-delegation");
  }
  prepare.mockClear();
  for (const name of ["getReadStateStatus","exportReadState","beginSpaceReadState","confirmSpaceReadState","confirmReadState"]) {
    await gatewayFetch(oauth,`/xrpc/app.thesocialwire.appview.${name}`);
    expect(seen?.has("X-ATProto-Space-Delegation")).toBe(false);
  }
  expect(prepare).not.toHaveBeenCalled();
});
