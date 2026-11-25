# OAuth Scope Rollout

Publish compatibility metadata in Development before shipping clients that request the revised permissions. Verify the hosted Web and native metadata, reader login, an existing session, and feature-specific consent in Chrome. Promote the same metadata to Production and verify it there before distributing the new iOS build.

## Metadata Compatibility

The native declaration must retain the exact 93 tokens requested by supported installed builds and include every token in the current 91-token feature catalog. The resulting declaration has 142 tokens. Publish their deduplicated union; the union is a declaration ceiling, not the authorization request sent by new clients. Preserve the native client ID, redirect URI, application type, DPoP requirement and refresh-token grant. Keep public static metadata and Go-served metadata identical. Test both the frozen installed-client request and the new request as subsets of the hosted declaration.

Web metadata also retains the previous connection token and five historical main-client scheduling RPCs, allowing existing Web sessions to carry their grants through an upgrade. These are absent from initial and feature-default requests; scheduling continues to use its separate OAuth client.

Do not remove compatibility grants after an arbitrary release cycle. Retire them only when supported older builds have rolled off and active clients can normalize carried legacy grants without losing supported feature access. Upgrades currently preserve the user's existing grant in addition to the selected feature; verify those requests before trimming metadata. Historical grants are never added to a new reader session by default.

## Reader First And Feature Consent

Start new sessions with reader permissions. Preserve existing authorized sessions and their granted permissions. Reading token information or refreshing an access token does not add permissions: the installed ATProto SDK refresh request sends the existing refresh token without a new scope request. Additional permissions require an explicit authorization flow initiated by the person using that feature.

Before the relevant action, explain the feature and request the union of the existing granted scopes and the feature's required scopes. Keep unrelated features usable. Background discovery, bootstrap, polling, focus refresh and prefetch must never open consent. Avoid requesting a whole feature bundle for an unrelated operation when an action needs fewer permissions. Never replay a write automatically after a permission failure.

Before redirecting, record the original viewer DID and a safe same-origin return path in validated flow state. Declining, cancelling or receiving an authorization error must preserve the original session. A callback for a different DID must not replace the original account or merge its data. Accept a replacement session only after validated OAuth state/PKCE/issuer checks, matching DID and verification of the permissions actually granted. Keep delegated-account linking as a separate intent.

Missing permission must produce a feature-specific recovery action; it must not log out the reader or trigger a broad sign-in request. Broad logout is not a scope migration mechanism.

## Acceptance

Verify reader-only login, existing broad-session restore, explicit feature upgrade, decline/error recovery, different-DID rejection, reload/callback recovery, and delegated-account linking. Check each entry point, including direct URLs and actions outside the feature's main page. Test Semble delete with an actual delete permission, not only create/update. Confirm the client checks the token's granted scope rather than assuming that metadata publication granted access.

Record hosted Development acceptance before Production. Record the supported installed iOS request and new request against both hosted native metadata endpoints before releasing the new build. Keep rollback metadata broad enough for every supported client; rollback must not revoke working sessions.
