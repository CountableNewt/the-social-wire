"use client";
import { RefreshCw } from "lucide-react";
import {
  useSidebarBootstrap,
  useSidebarProjection,
} from "@/contexts/PublicationSidebarContext";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import {
  useStandardReaderList,
  useStandardReaderLists,
} from "@/hooks/useStandardReaderLists";
import { FeedHeader } from "@/components/FeedHeader/FeedHeader";
import { Button } from "@/components/ui/button";
export function ReadListHeader({ uri }: { uri: string }) {
  return uri.startsWith("skyreader:") ? (
    <SkyreaderListHeader uri={uri} />
  ) : (
    <StandardListHeader uri={uri} />
  );
}

function SkyreaderListHeader({ uri }: { uri: string }) {
  const { viewerDid, refresh } = useSidebarBootstrap();
  const { publicationSidebarProjection } = useSidebarProjection();
  const client = useQueryClient();
  const root = publicationSidebarProjection?.skyreaderLists?.find(
    (list) => list.id === `skyreader:${viewerDid}`,
  );
  const group =
    root?.id === uri
      ? root
      : root?.categories?.find((category) => category.id === uri);
  return (
    <FeedHeader title={group?.title ?? "Skyreader"}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Refresh List"
        disabled={refresh.isPending}
        onClick={() =>
          refresh.mutate(undefined, {
            onSuccess: () => {
              void client.invalidateQueries({
                queryKey: ["aggregateEntries", viewerDid, "list", uri],
              });
            },
          })
        }
      >
        <RefreshCw aria-hidden="true" className="size-3.5" />
      </Button>
    </FeedHeader>
  );
}

function StandardListHeader({ uri }: { uri: string }) {
  const list = useStandardReaderList(uri);
  const lists = useStandardReaderLists();
  const { session } = useAuth();
  const client = useQueryClient();
  return (
    <FeedHeader title={list.data?.name ?? "List"}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Refresh List"
        disabled={lists.refreshing}
        onClick={() => {
          void lists
            .refresh()
            .then(() =>
              Promise.all([
                list.refetch(),
                client.invalidateQueries({
                  queryKey: [
                    "aggregateEntries",
                    session?.did ?? "",
                    "list",
                    uri,
                  ],
                }),
              ]),
            )
            .catch(() => undefined);
        }}
      >
        <RefreshCw aria-hidden="true" className="size-3.5" />
      </Button>
    </FeedHeader>
  );
}
