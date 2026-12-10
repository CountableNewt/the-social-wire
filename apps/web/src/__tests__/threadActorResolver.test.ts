import { afterEach, expect, it, mock, spyOn } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as brandSessions from "@/lib/brandAccounts/brandAccountSessions";
import { createThreadActorResolver } from "@/lib/threadActorResolver";

const owner = { did: "did:plc:owner" } as unknown as OAuthSession;
const brand = { did: "did:plc:brand" } as unknown as OAuthSession;
afterEach(() => mock.restore());

it("checks the selected account is still linked before using its session", async () => {
  const links = spyOn(brandSessions, "listBrandAccounts");
  const restore = spyOn(brandSessions, "restoreBrandAccount");
  links.mockReturnValue([brand.did]);
  restore.mockResolvedValue(brand);
  const resolve = createThreadActorResolver(owner.did, () => owner, () => {});
  expect((await resolve(owner.did)).session).toBe(owner);
  expect(restore).not.toHaveBeenCalled();
  const actor = await resolve(brand.did);
  expect(actor.session).toBe(brand);
  links.mockReturnValue([]);
  expect(actor.assertCurrentAccount).toThrow("Account Changed");
  await expect(resolve(brand.did)).rejects.toThrow("Account Changed");
  expect(restore).toHaveBeenCalledTimes(1);
});

it("checks the same owner session still controls the thread", async () => {
  let current = owner;
  const actor = await createThreadActorResolver(owner.did, () => current, () => {})(owner.did);
  current = { did: owner.did } as unknown as OAuthSession;
  expect(actor.assertCurrentAccount).toThrow("Account Changed");
});

it("rejects a mismatched delegated session", async () => {
  spyOn(brandSessions, "listBrandAccounts").mockReturnValue([brand.did]);
  spyOn(brandSessions, "restoreBrandAccount").mockResolvedValue(owner);
  await expect(createThreadActorResolver(owner.did, () => owner, () => {})(brand.did)).rejects.toThrow("Does Not Match");
});
