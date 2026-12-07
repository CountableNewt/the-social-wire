import { MIGRATION_SPACE_COLLECTIONS } from "@/lib/spaceMigrationOAuthScopes";
import { isIsolatedAtprotoNetwork } from "@/lib/atprotoNetwork";
import { SpacePermission } from "@atproto/oauth-scopes";
import { isValidDid, isValidNsid } from "@atproto/syntax";
import personalSpace from "../../../../../packages/lexicons/app/thesocialwire/personal.json";
import { PERSONAL_SPACE_TYPE, SCHEDULE_SPACE_COLLECTIONS } from "@/lib/personalSpaceClient";

/** Providers may expand default collections and resolve self to the actor DID at issuance. */
export function hasDelegatedSpaceGrant(scope: string, did: string): boolean {
  if (!isValidDid(did)) return false;
  const collections = personalSpace.defs.main.collections;
  if (!collections.every(isValidNsid)) return false;
  const grants = scope.split(/\s+/).map(token => SpacePermission.fromString(token))
    .flatMap(grant => grant?.spaceType === PERSONAL_SPACE_TYPE ? [grant.withResolvedAuthority(did)] : [])
    .filter(grant => grant.authority === did);
  const explicitCollections = new Set([...SCHEDULE_SPACE_COLLECTIONS, ...(isIsolatedAtprotoNetwork() ? [] : MIGRATION_SPACE_COLLECTIONS)]);
  const target = { authority: did, skey: "self", spaceType: PERSONAL_SPACE_TYPE } as const;
  const permits = (op: Parameters<SpacePermission["matches"]>[0]) => grants.some(grant => grant.matches(op));
  if (!permits({ ...target, manage: "create" }) || !permits({ ...target, action: "read" })) return false;
  return collections.every(collection => (["create", "update", "delete"] as const).every(action =>
    grants.some(grant => {
      // An unexpanded default grant cannot prove access beyond the provider’s published schema.
      return (explicitCollections.has(collection) ? grant : grant.withDefaultCollections(collections)).matches({ ...target, collection, action });
    })));
}
