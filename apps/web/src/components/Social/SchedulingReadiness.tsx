"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";

export function SchedulingReadiness({ connected, pending, failed, connectUrl, retry, purpose = "publishing" }: { connected?: boolean; pending: boolean; failed: boolean; connectUrl: string; retry: () => void; purpose?: "publishing" | "calendar" }) {
  const terms = useSocialTerminology();
  const calendar = purpose === "calendar";
  if (pending) return <p role="status" className="text-xs text-muted-foreground">{calendar ? "Checking Calendar Connection…" : "Checking Scheduling…"}</p>;
  if (failed) return <p role="alert" className="text-sm text-destructive">{calendar ? "Calendar Connection Could Not Be Loaded." : "Scheduling Could Not Be Loaded."} <button type="button" className="underline" onClick={retry}>Retry</button></p>;
  if (!connected) return <p className="text-sm text-muted-foreground">{calendar ? "Connect This Account to Add Calendar Holds." : "Connect This Account to Publish While This App Is Closed."} <a href={connectUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">{calendar ? "Connect Calendar" : "Connect Scheduling"}</a><button type="button" onClick={retry} className="ml-2 text-primary underline">Check Connection</button></p>;
  return <p className="text-xs text-muted-foreground">{calendar ? "Calendar Holds Will Stay in Sync." : `Skej Will Publish This ${terms.post} Even When This App Is Closed.`}</p>;
}
