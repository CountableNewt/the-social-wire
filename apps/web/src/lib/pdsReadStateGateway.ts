import type { OAuthSession } from "@atproto/oauth-client-browser";
import { PDSRequestError, ReadStateError, type Boundary, type CalendarSelection, type MigrationExportPage,
  type ReadStateMigrationGateway, type ReadStateStatus, type Reference } from "@samclemente/social-wire-read-state";
import { READ_STATE_RESTORING_MESSAGE, READ_STATE_SCOPE_CONFLICT_MESSAGE } from "@/lib/pdsReadStateMessages";
import { gatewayFetch } from "@/lib/socialWireGatewayClient";
import { socialWireXrpc } from "@/lib/socialWireXrpc";
import type { GatewayBulkSelectionScope } from "@/lib/publicationProjectionClient";

export type PreparedReadState = { state?: "unread"; actedAt: string; legacyRevision: number; manifestCid?: string; calendar?: CalendarSelection; previewSubjectUris?: string[] }
  & ({ selection: "exact"; subjectUris: string[]; boundaries?: never }
    | { selection: "boundaries"; boundaries: Boundary[]; subjectUris?: never });
export class PDSReadStateGateway implements ReadStateMigrationGateway {
  constructor(private readonly oauth: OAuthSession, private readonly assertCurrent: () => void) {}
  private async request<T>(method: "getReadStateStatus" | "exportReadState" | "prepareReadState" | "confirmReadState" | "beginSpaceReadState" | "confirmSpaceReadState", body?: unknown): Promise<T> {
    this.assertCurrent();
    const response = await gatewayFetch(this.oauth, socialWireXrpc[method],
      body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    this.assertCurrent();
    if (!response.ok) {
      const failure = await response.json().catch(() => null) as { error?: string; message?: string } | null;
      if (response.status === 409 && failure?.error === "ReadStateMigrationScopeConflict")
        throw new ReadStateError("migration_scope_conflict", READ_STATE_SCOPE_CONFLICT_MESSAGE);
      if (response.status === 503 && failure?.error === "ReadStateNotReady")
        throw new ReadStateError("projection_not_ready", READ_STATE_RESTORING_MESSAGE);
      if (response.status === 409 && method === "exportReadState") {
        // Older AppViews used the generic XRPC error name for these three export outcomes.
        const legacy = failure?.error === "InternalServerError" ? failure.message : undefined;
        if (failure?.error === "ReadStateAlreadyMigrated" || failure?.error === "ReadStateRevisionChanged"
          || legacy === "Read-state migration could not be confirmed: alreadyMigrated"
          || legacy === "Read-state migration could not be confirmed: revisionChanged")
          throw new ReadStateError("stale_migration_export");
        if (failure?.error === "ReadStateLegacyScopeUnavailable" || legacy === "Read-state migration could not be confirmed: legacyScopeUnavailable")
          throw new ReadStateError("legacy_scope_unavailable");
      }
      if (response.status === 409) throw new ReadStateError("conflict");
      if (response.status === 401 || response.status === 403) throw new ReadStateError("reauthorize");
      throw new PDSRequestError(response.status, response.headers.get("retry-after") ?? undefined,
        response.headers.get("ratelimit-reset") ?? undefined, method);
    }
    return await response.json() as T;
  }
  beginSpace(delegationToken: string): Promise<ReadStateStatus> { return this.request("beginSpaceReadState", { delegationToken }); }
  confirmSpace(delegationToken: string, importLegacyEntryMarks = false): Promise<ReadStateStatus> {
    return this.request("confirmSpaceReadState", { delegationToken, ...(importLegacyEntryMarks && { importLegacyEntryMarks }) });
  }
  status(): Promise<ReadStateStatus> { return this.request("getReadStateStatus"); }
  exportPage(cursor?: string, expectedLegacyRevision?: number): Promise<MigrationExportPage> {
    return this.request("exportReadState", { cursor, expectedLegacyRevision, limit: 500 });
  }
  confirm(reference: Reference, expectedLegacyRevision?: number): Promise<ReadStateStatus> {
    return this.request("confirmReadState", { manifestCid: reference.cid, expectedLegacyRevision });
  }
  async prepare(scope: GatewayBulkSelectionScope, calendar?: { before: string; timeZone: string; referenceDate: string },
    previewSubjectUris?: string[], state: "read" | "unread" = "read"): Promise<PreparedReadState> {
    const prepared = await this.request<PreparedReadState>("prepareReadState", {
      scope, ...calendar, ...(state === "unread" ? { state } : {}),
      ...(previewSubjectUris?.length ? { previewSubjectUris: previewSubjectUris.slice(0, 1000) } : {}),
    });
    // Older AppViews can ignore the unread request and prepare a read-only selection.
    if ((prepared.state ?? "read") !== state) throw new ReadStateError("invalid_record");
    return prepared;
  }
}
