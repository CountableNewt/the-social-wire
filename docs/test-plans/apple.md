# Apple (iOS) test plan

**Package:** `apps/apple`  
Xcode **Cmd+U** runs Swift Testing suites (`import Testing`, `@Test`, `#expect`) — not XCTest.  
**CI:** `apple` on the GitHub-hosted macOS 26 runner, with Xcode code coverage enabled.

## Commands

```bash
cd apps/apple
xcodegen generate   # if project.yml changed

# From Xcode: Product → Test (Cmd+U)
# Or CLI:
xcodebuild test \
  -project "The Social Wire.xcodeproj" \
  -scheme SocialWire \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro,OS=latest' \
  -enableCodeCoverage YES
```

Use scheme **SocialWire-TestFlight** for TestFlight builds; **SocialWire** for App Store.

## Test layout

```
apps/apple/SocialWireTests/
  OAuthTests.swift
  BootstrapStreamNDJSONTests.swift
  SocialWireUtilityTests.swift
  PublicationSubscriptionMatchTests.swift
  ReaderCacheCoordinatorTests.swift
  SocialWireGatewayClientTests.swift
  ATProtoOAuthServiceTests.swift
  PDSRecordServiceTests.swift
  PublicationServiceTests.swift
  LatrGatewayClientTests.swift
  ReaderParityUtilityTests.swift
  SavedLinkPublicationResolverTests.swift
```

## API environment

| Build | Gateway |
|-------|---------|
| Debug | `https://api.testing.thesocialwire.app` |
| Release | `https://api.thesocialwire.app` |
| Beta / SocialWire-TestFlight | `project.yml` sets `SOCIALWIRE_TESTING_API`; uses the testing host |

Both public API hosts are stable Vercel AppView custom domains. Do not substitute a generated deployment URL without also registering its reversed-host callback scheme and publishing matching client metadata.

## Manual OAuth checklist

- [ ] `client_id` matches hosted `ios-client-metadata.json` for active API host
- [ ] Debug/Beta metadata stays on `api.testing.thesocialwire.app`; Release metadata stays on `api.thesocialwire.app`
- [ ] URL scheme matches reversed FQDN (e.g. `app.thesocialwire.api:/oauth/callback`)
- [ ] Sign in completes; Keychain holds refresh token
- [ ] Gateway sync preferences load after auth
- [ ] Gateway requests retry one dedicated PDS-session nonce challenge without signing the user out
- [ ] Bootstrap, AppView lists, and flat entry detail load through the active gateway host

## Components / views

SwiftUI views are not unit-tested. Verify compact pager, sidebar, and reader chrome manually on iPhone and iPad simulators.

## Web parity matrix

Functional parity with `apps/web` (native SwiftUI chrome; not pixel-matched layouts). Status reflects the iOS Web Parity implementation.

| Area | Web reference | iOS owner | Parity status |
|------|---------------|-----------|---------------|
| Initial load | `bootstrapStreamClient.ts` | `SocialWireAppModel`, `BootstrapStreamModels.swift` | Done — NDJSON bootstrap stream, cache-first sidebar |
| Sidebar tabs | `AppSidebar.tsx` | `ReaderSidebarColumn`, `PublicationsPaneView` | Done — Subscribed / Following, folders, expand keys |
| Add publication | `AddPublicationDialog.tsx` | `AddPublicationView` | Done — Gateway resolve + subscribe |
| Entry list / pagination | `useEntries.ts` | `SocialWireAppModel.loadEntries` | Done — AppView entries + cursor |
| All / Unread filter | `ReadArticleFilterBar.tsx` | `ReaderShellChrome` | Done — deferred mark-read on Unread |
| Unread badges | `effectivePublicationUnreadCount` | `EffectiveUnreadCount`, `SocialWireAppModel.displayUnreadCount` | Done — server baseline reconciled with cached rows and local read state |
| Mark all read | `useCachedBulkReadActions.ts` | `SocialWireAppModel.markRead(for:)` | Done — scoped `.alert` confirmation |
| Read-state sync | `useCrossClientReadSync.ts` | `syncCrossClientReadState` | Done — foreground AppView unread/feed refresh |
| L@tr bookmarks list | `useLatrSaved.ts` | `LatrGatewayClient`, `SocialWireAppModel` | Done — cursor-exhaustive `link.latr.bookmarks.listBookmarks` through Gateway |
| L@tr save mutation | `useLatrSaved.ts` | `LatrGatewayClient`, `SocialWireAppModel` | Done — generic HTTPS/AT-URI subjects through `link.latr.bookmarks.saveBookmark` |
| L@tr archive/delete | `useLatrSaved.ts` | `LatrGatewayClient`, `SocialWireAppModel` | Done — optimistic UI plus `setState`/`deleteBookmark` by bookmark URI |
| L@tr legacy migration | `useLatrSaved.ts` | `LatrGatewayClient`, `SocialWireAppModel` | Done — retry-safe cursor exhaustion before first authenticated list; conflicts remain retryable |
| Saved / Archive UI | `SavedLinksBrowser.tsx` | `SavedLinksListContent`, `SavedLinkDetailView` | Done — publication chip, embed URL, optimistic mutations |
| Article presentation | `entryArticlePresentation.ts` | `ArticlePresentationResolver`, `EntryDetailView` | Done — HTML vs web preview with per-entry lock |
| Feed social actions | `EntrySocialToolbar.tsx` | `ArticleToolbar`, `SavedLinkToolbar` | Done — Reply/Like/Repost/Quote on feed and saved Bluesky subjects |
| Read-later settings | `/saved/settings` | `SettingsView` | Done — no provider selector; web redirects to `/saved`, iOS settings cover feed display/account |
| L@tr credentials | Vercel Go AppView `/api/latr-gateway` (`LATR_GATEWAY_*`) | Vercel Go AppView `/xrpc/link.latr.bookmarks.*` (`LATR_IOS_PROXY_*`) | Done — secrets server-side only |

### L@tr save transport

iOS must **not** ship L@tr API credentials. All six bookmark NSIDs go to `SocialWireAPIEnvironment.baseURL` under `/xrpc/`. The client sends:

- `Authorization` + gateway-bound `DPoP` (Social Wire Gateway `htu`)
- `X-ATProto-Session-DPoP` (`com.atproto.server.getSession` at the viewer PDS)
- `X-Latr-Gateway-DPoP` (external L@tr Gateway `htu`; forwarded as outbound `DPoP`)
- `X-ATProto-Upstream-DPoP` (PDS write-through)

The **Social Wire Gateway** injects L@tr credentials from **`LATR_IOS_PROXY_URL`**, **`LATR_IOS_PROXY_CLIENT_ID`**, **`LATR_IOS_PROXY_API_KEY`**, or **`LATR_IOS_PROXY_CLIENT_CREDENTIAL`** in the matching Vercel AppView project/target. These are separate from the **web** proxy variables (`LATR_GATEWAY_*`) on the same AppView target. The proxy selects credentials by route, so each platform must have its own configured credentials. List/get use GET, save/delete/migration use POST, and archive/unarchive uses PATCH. Migration carries its PDS proof pool in the body; the other methods forward upstream proof headers.

## Related

- [apps/apple/README.md](../../apps/apple/README.md)
- [docs/wiki/Apple-client.md](../wiki/Apple-client.md)
- [docs/test-plans/web.md](./web.md)
