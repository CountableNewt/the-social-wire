"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import type { ModeratedAccountList as ListKind } from "@/lib/socialAccountModerationClient";
import { ModeratedAccountList } from "./ModeratedAccountList";

const LISTS: { kind: ListKind; label: string }[] = [
  { kind: "muted", label: "Muted Accounts" },
  { kind: "blocked", label: "Blocked Accounts" },
];

export function ModeratedAccountsSection() {
  const { session } = useAuth();
  const [open, setOpen] = useState<ListKind>();
  return <section id="moderated-accounts" aria-labelledby="moderated-accounts-heading" className="border-t p-4 md:p-6">
    <div className="mx-auto flex max-w-2xl flex-col gap-3">
      <h2 id="moderated-accounts-heading" className="text-sm font-bold">Muted &amp; Blocked Accounts</h2>
      <p className="text-sm text-muted-foreground">Shared with Bluesky. Mutes are private. Blocks are public.</p>
      <div className="flex flex-wrap gap-2">
        {LISTS.map(({ kind, label }) => <Button key={kind} variant={open === kind ? "selected" : "outline"} disabled={!session} aria-expanded={open === kind} onClick={() => setOpen(open === kind ? undefined : kind)}>{label}</Button>)}
      </div>
      {session && open ? <ModeratedAccountList key={`${session.did}:${open}`} kind={open} /> : null}
    </div>
  </section>;
}
