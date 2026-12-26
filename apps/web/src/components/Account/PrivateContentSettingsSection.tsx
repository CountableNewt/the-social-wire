"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePrivateContentMigration } from "@/contexts/PrivateContentMigrationContext";

export function PrivateContentSettingsSection() {
  const terms = useSocialTerminology();
  const migration = usePrivateContentMigration();
  if (!migration) return null;
  const { report, verify } = migration;
  return <section className="rounded-2xl border bg-card p-4" id="private-content">
    <h2 className="text-sm font-bold">Draft and Schedule Storage</h2>
    <p className="mt-2 text-sm text-muted-foreground">{terms.post} drafts use Bluesky’s draft service. Article drafts and schedules use each publishing account’s personal Space.</p>
    <Button className="mt-3 h-auto min-h-8 max-w-full whitespace-normal" variant="outline" disabled={report.running} aria-busy={report.running} onClick={verify}>
      {report.running && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
      {report.running ? "Verifying Storage…" : "Verify Drafts and Schedules"}
    </Button>
    <div aria-live="polite" className="space-y-3 text-sm">
      {report.rows.map(row => <div key={row.did} className="mt-3">
        <p className="break-all font-medium">{row.did === migration.viewer ? "Personal Account" : row.did}</p>
        <p>{row.drafts.message}</p><p>{row.schedules.message}</p>
      </div>)}
      {report.error && <p role="alert">{report.error}</p>}
      {report.checkedAt && <p className="text-muted-foreground">{report.rows.length > 0 && report.rows.every(row => row.drafts.verified && row.schedules.verified) ? "All accounts verified." : "Verification incomplete."} Last checked {new Date(report.checkedAt).toLocaleString()}.</p>}
    </div>
  </section>;
}
