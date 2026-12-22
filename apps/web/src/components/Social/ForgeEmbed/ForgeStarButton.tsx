"use client";

import type { ReactNode } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { Star } from "lucide-react";
import { useAuth, useOptionalAuth } from "@/hooks/useAuth";
import { useForegroundFeaturePermissions } from "@/hooks/useForegroundFeaturePermissions";
import type { ForgeEmbedMetadata, ForgeRepoEmbed } from "@/lib/forgeEmbed/forgeEmbedTypes";
import { authorizeForgeStar } from "@/lib/forgeEmbed/forgeStarConsent";
import { forgeStarTarget, listForgeStars, updateForgeStar, type ViewerStar } from "@/lib/forgeEmbed/forgeStars";
import { toast } from "@/lib/toast";

const pill = "inline-flex min-h-7 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-semibold tabular-nums text-foreground";
type Target = NonNullable<ReturnType<typeof forgeStarTarget>>;

export function ForgeStarButton({ data, trailing }: { data: ForgeRepoEmbed; trailing?: ReactNode }) {
  const auth = useOptionalAuth();
  const oauth = auth?.getOAuthSession();
  const target = forgeStarTarget(data);
  if (!target || !oauth || oauth.did !== auth?.session?.did) {
    if (data.stars === undefined && !trailing) return null;
    return <div className="flex items-center gap-1.5">
      {data.stars !== undefined ? <span className={pill}>
        <Star aria-hidden="true" className="size-3.5 text-amber-500" />{data.stars}
      </span> : null}
      {trailing}
    </div>;
  }
  return <ViewerStarButton key={JSON.stringify([oauth.did, auth.oauthSessionReloadSeq, target.collection, target.id])}
    target={target} oauth={oauth} count={data.stars} trailing={trailing} />;
}

function ViewerStarButton({ target, oauth, count, trailing }: { target: Target; oauth: OAuthSession; count?: number; trailing?: ReactNode }) {
  const { getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const permissions = useForegroundFeaturePermissions();
  const client = useQueryClient();
  const queryKey = ["forgeStars", oauth.did, oauthSessionReloadSeq, target.collection];
  const mutationKey = [...queryKey, target.id];
  const busy = useIsMutating({ mutationKey }) > 0;
  const stars = useQuery({
    queryKey, queryFn: ({ signal }) => listForgeStars(oauth, target.collection, signal),
    staleTime: 60_000, retry: false, refetchOnWindowFocus: false,
  });
  const matching = stars.data?.filter(star => star.id === target.id) ?? [];
  const starred = matching.length > 0;
  const change = useMutation({
    mutationKey, retry: false,
    mutationFn: async () => {
      const action = starred ? "delete" : "create";
      await permissions("posting", [`repo:${target.collection}?action=${action}`], oauth);
      if (!await authorizeForgeStar(oauth, target.collection, action)) return;
      if (getOAuthSession() !== oauth) throw new Error("Your account changed.");
      const created = await updateForgeStar(oauth, target, matching);
      if (getOAuthSession() !== oauth) return;
      await client.cancelQueries({ queryKey });
      client.setQueryData<ViewerStar[]>(queryKey, rows => created
        ? [...(rows ?? []), created] : rows?.filter(row => row.id !== target.id));
      client.setQueriesData<ForgeEmbedMetadata>({ queryKey: ["socialForgeEmbed"] }, data =>
        data?.kind === "repo" && data.stars !== undefined && forgeStarTarget(data)?.id === target.id
          ? { ...data, stars: Math.max(0, data.stars + (created ? 1 : -1)) } : data);
    },
    // A lost response or partially removed duplicate can leave the PDS ahead.
    onError: () => client.invalidateQueries({ queryKey }),
  });
  const toastId = `star-${target.id}`;
  const label = stars.isError ? "Retry Loading Stars" : starred ? "Unstar Repository" : "Star Repository";
  return <div className="flex flex-col items-end gap-1">
    <div className="flex items-center gap-1.5">
      <button type="button" title={label} aria-label={label} aria-pressed={starred}
        disabled={busy || stars.isFetching} aria-busy={busy || stars.isFetching}
        className={pill + " hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"}
        onClick={() => {
          if (stars.isError) void stars.refetch();
          else if (stars.data && !client.isMutating({ mutationKey })) {
            toast.close(toastId);
            change.mutate(undefined, { onError: () => { toast.error("Couldn’t Update Star", { id: toastId, description: "Try again." }); } });
          }
        }}>
        <Star aria-hidden="true" className="size-3.5 text-amber-500" fill={starred ? "currentColor" : "none"} />
        {count ?? (starred ? "Starred" : "Star")}
      </button>
      {trailing}
    </div>
    {stars.isError ? <span role="alert" className="text-right text-xs text-destructive">Stars unavailable. Try again.</span> : null}
  </div>;
}
