"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import {
  accountPreferencesQueryKey,
  useConfiguredReadLaterService,
} from "@/hooks/useReadLaterPreferences";
import { usePDSClient } from "@/hooks/usePDSClient";
import { useSembleCollections } from "@/hooks/useSembleReadLater";
import { ownsPreferenceRecord } from "@/lib/personalSpaceClient";
import { fetchSyncPreferences } from "@/lib/syncPreferencesClient";
import { toast } from "@/lib/toast";

const SAVE_TOAST = "read-later-settings";

export function ReadLaterSettingsSection() {
  const { getOAuthSession } = useAuth();
  const pdsClient = usePDSClient();
  const queryClient = useQueryClient();
  const configured = useConfiguredReadLaterService();
  const collectionsQuery = useSembleCollections();
  const [providerOverride, setProviderOverride] = useState<
    "latr-link" | "semble" | null
  >(null);
  const selectedProvider = providerOverride ?? configured.serviceId;
  const [selectedCollectionOverride, setSelectedCollectionOverride] = useState<
    string | null
  >(null);
  const selectedCollectionUri =
    selectedCollectionOverride ??
    configured.sembleConnection?.collectionUri ??
    "";

  const mutation = useMutation({
    mutationFn: async (input: {
      serviceId: "latr-link" | "semble";
      collectionUri?: string;
    }) => {
      if (!pdsClient) throw new Error("Sign in to change Read Later settings.");
      const oauthSession = getOAuthSession();
      if (!oauthSession)
        throw new Error("Sign in to change Read Later settings.");
      const current = await pdsClient.getPreferences();
      let committed;
      if (input.serviceId === "latr-link") {
        committed = await pdsClient.upsertPreferences(
          { readLaterService: "latr-link" },
          current,
        );
      } else {
        const collection = collectionsQuery.collections.find(
          (candidate) => candidate.uri === input.collectionUri,
        );
        if (!collection)
          throw new Error("Choose one of your Semble collections.");
        committed = await pdsClient.upsertPreferences(
          {
            readLaterService: "semble",
            readLaterConnections: {
              ...current?.value.readLaterConnections,
              semble: {
                collectionUri: collection.uri,
                collectionName: collection.name,
                connectedAt:
                  current?.value.readLaterConnections?.semble?.connectedAt ??
                  new Date().toISOString(),
              },
            },
          },
          current,
        );
      }
      try {
        committed = (
          (await fetchSyncPreferences(
            oauthSession,
            oauthSession.did,
            undefined,
            true,
          )) ?? committed
        );
      } catch {
        // The PDS write is authoritative. Keep the committed value visible even if
        // the Gateway cache cannot be reconciled immediately.
      }
      if (committed && !ownsPreferenceRecord(committed, oauthSession.did)) throw new Error("These preferences belong to another account.");
      return { committed, viewerDid: oauthSession.did };
    },
    onSuccess: ({ committed, viewerDid }) => {
      queryClient.setQueryData(accountPreferencesQueryKey(viewerDid), committed);
      if (getOAuthSession()?.did === viewerDid) {
        setProviderOverride(null);
        setSelectedCollectionOverride(null);
      }
    },
    onError: () => {
      setProviderOverride(null);
      setSelectedCollectionOverride(null);
    },
  });

  const save = (input: Parameters<typeof mutation.mutate>[0]) => {
    toast.close(SAVE_TOAST);
    mutation.mutate(input, {
      onError: (error) => toast.error("Could Not Save Read Later Settings", { id: SAVE_TOAST, description: error.message }),
    });
  };

  return (
    <section className="rounded-2xl border bg-card p-4 shadow-[var(--soft-elevation)]">
      <h2 className="text-sm font-bold">Read Later</h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Keep using L@tr.link, or use one of your Semble collections as the Read
        Later list. Switching providers does not delete either provider&apos;s
        saved data.
      </p>
      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3">
        <Button
          type="button"
          aria-pressed={selectedProvider === "latr-link"}
          variant={selectedProvider === "latr-link" ? "selected" : "outline"}
          disabled={mutation.isPending}
          onClick={() => {
            setProviderOverride("latr-link");
            if (configured.serviceId !== "latr-link")
              save({ serviceId: "latr-link" });
          }}
        >
          Use L@tr.link
        </Button>
        <Button
          type="button"
          aria-pressed={selectedProvider === "semble"}
          variant={selectedProvider === "semble" ? "selected" : "outline"}
          disabled={mutation.isPending}
          onClick={() => {
            setProviderOverride("semble");
            if (configured.serviceId !== "semble")
              setSelectedCollectionOverride("");
          }}
        >
          Use Semble
        </Button>
      </div>
      {selectedProvider === "semble" ? (
        <label className="mt-4 grid grid-cols-1 gap-1.5 text-sm font-medium">
          Semble Collection
          <span className="relative">
            <select
              value={selectedCollectionUri}
              disabled={collectionsQuery.isLoading || mutation.isPending}
              onChange={(event) => {
                const collectionUri = event.target.value;
                setSelectedCollectionOverride(collectionUri);
                if (collectionUri)
                  save({ serviceId: "semble", collectionUri });
              }}
              className="h-10 w-full min-w-0 truncate appearance-none rounded-md border border-input bg-background pl-3 pr-10 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">Choose A Collection</option>
              {collectionsQuery.collections.map((collection) => (
                <option key={collection.uri} value={collection.uri}>
                  {collection.name} ({collection.cardCount})
                </option>
              ))}
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
          </span>
        </label>
      ) : null}
      {selectedProvider === "semble" && collectionsQuery.isError ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {collectionsQuery.error.message}
        </p>
      ) : null}
      {configured.serviceId === "semble" && configured.sembleConnection ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Read Later currently uses {configured.sembleConnection.collectionName}
          .
        </p>
      ) : null}
    </section>
  );
}
