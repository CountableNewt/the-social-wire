"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import type { useSkejScheduling } from "@/hooks/useSkejScheduling";
import { SchedulingReadiness } from "./SchedulingReadiness";

export function OperatorSchedulingReadiness({ scheduler }: { scheduler: ReturnType<typeof useSkejScheduling> }) {
  const terms = useSocialTerminology();
  return <div className="space-y-2 rounded-xl border p-3">
    <p className="text-sm font-medium">Personal Calendar Connection</p>
    <p className="text-xs text-muted-foreground">Connect your personal account so delegated scheduled {terms.posts} also appear in your calendar. The delegated account publishes the {terms.post} once.</p>
    <SchedulingReadiness purpose="calendar" connected={scheduler.operatorReadiness?.data?.connected} pending={scheduler.operatorReadiness?.isPending ?? false} failed={scheduler.operatorReadiness?.isError ?? false} connectUrl={scheduler.operatorConnectUrl} retry={() => { void scheduler.operatorReadiness.refetch(); }} />
  </div>;
}
