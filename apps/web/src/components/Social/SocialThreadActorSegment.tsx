"use client";

import type { ComponentProps } from "react";
import { useQuery } from "@tanstack/react-query";
import { useBrandAccountSession } from "@/hooks/useBrandAccounts";
import { getBlueskySocialCatalog } from "@/lib/blueskySocialClient";
import { SocialThreadSegment } from "./SocialThreadSegment";

type Props = ComponentProps<typeof SocialThreadSegment> & { ownerDid: string; actorDid: string };

export function SocialThreadActorSegment({ ownerDid, actorDid, ...props }: Props) {
  if (ownerDid === actorDid) return <SocialThreadSegment {...props} />;
  return <DelegatedSegment {...props} ownerDid={ownerDid} actorDid={actorDid} />;
}

function DelegatedSegment({ ownerDid, actorDid, ...props }: Props) {
  const connection = useBrandAccountSession(ownerDid, actorDid);
  const session = connection.session;
  const catalog = useQuery({
    queryKey: ["brandAccounts", ownerDid, actorDid, connection.generation, "catalog"],
    enabled: session?.did === actorDid,
    queryFn: async ({ signal }) => {
      connection.assertCurrentActor();
      const catalog = await getBlueskySocialCatalog(session!, signal, { includeFeeds: false });
      connection.assertCurrentActor();
      return catalog;
    },
    retry: false,
  });
  const moderation = catalog.data?.moderation;
  const suggestionActor = !catalog.isError && session?.did === actorDid && moderation?.userDid === actorDid
    ? { ownerDid, session, moderation, assertCurrentActor: connection.assertCurrentActor }
    : undefined;
  return <>
    <SocialThreadSegment {...props} session={session} moderation={moderation} suggestionActor={suggestionActor} disabled={props.disabled || !suggestionActor} />
    {connection.error || catalog.isError ? <p role="alert" className="text-sm text-destructive">The Selected Delegated Account Could Not Be Loaded. <button type="button" className="underline" onClick={() => { connection.retry(); void catalog.refetch(); }}>Retry</button></p> : null}
  </>;
}
