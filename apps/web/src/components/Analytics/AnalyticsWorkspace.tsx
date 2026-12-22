"use client";


import { RefreshCw } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useCreatorAnalytics } from "@/hooks/useCreatorAnalytics";
import { Button } from "@/components/ui/button";
import { toast } from "@/lib/toast";
import { AnalyticsAccountSelection } from "./AnalyticsAccountSelection";
import { BlueskyAnalytics } from "./BlueskyAnalytics";
import { AnalyticsAccountIdentity } from "./AnalyticsAccountIdentity";
import { PublicationAnalytics } from "./PublicationAnalytics";

export function AnalyticsWorkspace() {
  const { session } = useAuth();
  return session ? <AnalyticsAccountSelection key={session.did} ownerDid={session.did} /> : <p className="p-6">Log In to View Analytics.</p>;
}

export function AnalyticsAccountDetails({ accountDid, days, personal = false }: { accountDid: string; days: number; personal?: boolean }) {
  const { blueskyQuery, publicationQuery, refresh, collect } = useCreatorAnalytics(days, accountDid);
  const refreshToast = `analytics-refresh-${accountDid}`;
  const refreshAnalytics = () => {
    toast.close(refreshToast);
    void collect({ onError: error => toast.error("Analytics Could Not Be Refreshed", { id: refreshToast, description: error.message || "Please try again." }) }).catch(() => {});
  };
  return <div className="space-y-4">
    <div className="flex min-w-0 items-center justify-between gap-3"><AnalyticsAccountIdentity did={accountDid} personal={personal} presentation="header" /><Button className="shrink-0" size="sm" variant="outline" disabled={refresh.isPending || blueskyQuery.isFetching || publicationQuery.isFetching} onClick={refreshAnalytics}><RefreshCw className={`size-4 ${refresh.isPending ? "animate-spin" : ""}`} />{refresh.isPending ? "Refreshing…" : "Refresh"}</Button></div>
    <BlueskyAnalytics data={blueskyQuery.data} isPending={blueskyQuery.isPending} error={blueskyQuery.error} retry={() => { void blueskyQuery.refetch(); }} />
    <PublicationAnalytics data={publicationQuery.data} isPending={publicationQuery.isPending} error={publicationQuery.error} retry={() => { void publicationQuery.refetch(); }} />
  </div>;
}
