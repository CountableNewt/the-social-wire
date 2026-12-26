"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useModeratedAccounts } from "@/hooks/useModeratedAccounts";
import { useSocialModerationActions } from "@/hooks/useSocialModerationActions";
import { socialErrorMessage } from "@/lib/blueskySocialClient";
import type { ModeratedAccountList as ListKind } from "@/lib/socialAccountModerationClient";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";

export function ModeratedAccountList({ kind }: { kind: ListKind }) {
  const query = useModeratedAccounts(kind);
  const { run } = useSocialModerationActions();
  const [pending, setPending] = useState<string>();
  const muted = kind === "muted";
  // Reversing a choice patches the loaded row, so it leaves the list immediately.
  const accounts = [...new Map((query.data?.pages.flatMap(page => page.accounts) ?? []).map(account => [account.did, account])).values()]
    .filter(({ viewer }) => muted ? viewer?.muted : viewer?.blocking);
  async function reverse(did: string, blockingUri?: string) {
    setPending(did);
    await run(muted ? { kind: "unmuteAccount", did } : { kind: "unblockAccount", did, blockingUri });
    setPending(undefined);
  }
  if (query.isPending) return <p role="status" className="text-sm">Loading Accounts…</p>;
  if (query.isError && !query.data) {
    const message = socialErrorMessage(query.error);
    return <div role="alert" className="flex flex-col items-start gap-2 text-sm">
      <p>{message === SCOPE_RECOVERY_MESSAGE ? message : "These accounts could not be loaded. Please retry."}</p>
      <Button variant="outline" onClick={() => { void query.refetch(); }}>Retry</Button>
    </div>;
  }
  return <div className="flex flex-col gap-2">
    {accounts.length ? <ul aria-label={muted ? "Muted Accounts" : "Blocked Accounts"} className="divide-y rounded-xl border">
      {accounts.map(account => <li key={account.did} className="flex items-center gap-3 p-3">
        <div className="min-w-0 flex-1 text-sm">
          {account.displayName?.trim() ? <p className="truncate font-medium">{account.displayName}</p> : null}
          <p className="truncate text-muted-foreground">@{account.handle}</p>
        </div>
        <Button size="sm" variant="outline" disabled={!!pending} aria-label={`${muted ? "Unmute" : "Unblock"} @${account.handle}`} onClick={() => { void reverse(account.did, account.viewer?.blocking); }}>{muted ? "Unmute" : "Unblock"}</Button>
      </li>)}
    </ul> : !query.hasNextPage ? <p className="text-sm text-muted-foreground">{muted ? "No Muted Accounts" : "No Blocked Accounts"}</p> : null}
    {query.isFetchNextPageError ? <p role="alert" className="text-sm text-destructive">More accounts could not be loaded. Please retry.</p> : null}
    {query.hasNextPage ? <Button className="self-start" variant="outline" disabled={query.isFetchingNextPage} onClick={() => { void query.fetchNextPage(); }}>{query.isFetchingNextPage ? "Loading…" : "Load More"}</Button> : null}
  </div>;
}
