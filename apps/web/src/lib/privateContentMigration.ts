import { hasRecords } from "./accountSpaceMigrationRepository";
import { hasDelegatedSpaceGrant } from "@/lib/brandAccounts/delegatedSpaceGrant";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { migrateAndVerifyArticleDrafts } from "@/lib/articles/articleDraftSync";
import { personalSpaceClient, PersonalSpaceRequestError } from "@/lib/personalSpaceClient";
import { migratePrivateSchedules, SkejSchedulingError } from "@/lib/skej/skejSchedulingClient";
import { restoreBrandAccount } from "@/lib/brandAccounts/brandAccountSessions";

export type ContentCheck = { message: string; verified: boolean; reconnectScheduling?: boolean };
export type AccountContentCheck = { did: string; drafts: ContentCheck; schedules: ContentCheck };

const scheduled = "at.skej.schedule";

export function hasScheduleRecords(session: OAuthSession, location: "public" | "private", signal: AbortSignal, collection = scheduled) {
  return hasRecords(session, collection, location, signal);
}

function failed(error: unknown): ContentCheck {
  if (error instanceof SkejSchedulingError) {
    return { verified: false, message: `Scheduling verification stopped (${error.code}, HTTP ${error.status}). Retry after resolving the scheduling issue in Content Calendar.` };
  }
  if (error instanceof PersonalSpaceRequestError && [401, 403].includes(error.status)) {
    return { verified: false, message: "Sign in again with access to this account’s personal Space, then retry." };
  }
  return { verified: false, message: error instanceof Error ? error.message : "The check could not finish. Retry verification." };
}

export async function verifyPrivateContent(owner: OAuthSession, accounts: string[], signal: AbortSignal,
  assertLinked: (did: string) => void, report: (row: AccountContentCheck) => void) {
  for (const did of new Set([owner.did, ...accounts])) {
    signal.throwIfAborted();
    const guard = () => { signal.throwIfAborted(); assertLinked(did); };
    const pending = { verified: false, message: "Waiting to verify…" };
    const row = { did, drafts: pending, schedules: pending };
    const emit = () => { guard(); report({ ...row }); };
    let session: OAuthSession;
    try {
      guard();
      session = did === owner.did ? owner : await restoreBrandAccount(owner.did, did);
      guard();
      if (session.did !== did) throw new Error("The account changed. Retry verification.");
      if (did !== owner.did) {
        const { scope } = await session.getTokenInfo(false);
        guard();
        if (!hasDelegatedSpaceGrant(scope, did)) throw new Error("Reauthorize this account in Delegated Accounts to approve Space access for drafts and schedules.");
      }
      if (!await personalSpaceClient(session).ensure()) throw new Error("This PDS does not support personal Spaces. Migration is pending.");
    } catch (error) {
      row.drafts = row.schedules = failed(error);
      emit();
      continue;
    }
    try {
      row.drafts = { verified: false, message: "Checking article drafts and attachments…" };
      emit();
      const { drafts } = await migrateAndVerifyArticleDrafts({ session, viewerDid: did, signal, assertCurrentActor: guard });
      row.drafts = { verified: true, message: `${drafts} article ${drafts === 1 ? "draft" : "drafts"} verified in your Space.` };
    } catch (error) { row.drafts = failed(error); }
    row.schedules = { verified: false, message: "Checking schedules and public copies…" };
    emit();
    try {
      let counts;
      try {
        counts = await migratePrivateSchedules({ session, assertCurrentActor: guard }, signal);
      } catch (error) {
        if (!(error instanceof SkejSchedulingError) || (error.status !== 409 || error.code !== "SchedulingNotConnectedNoJobs")) throw error;
        guard();
        if (await hasScheduleRecords(session, "private", signal)
          || await hasScheduleRecords(session, "private", signal, "app.thesocialwire.scheduleRevision")) {
          throw new SkejSchedulingError("Reconnect scheduling to verify this account’s schedules.", "AccountNeedsReauth", 409);
        }
        counts = { posts: 0, articles: 0 };
      }
      guard();
      if (await hasScheduleRecords(session, "public", signal)) throw new SkejSchedulingError("Connect scheduling and retry to verify the remaining public records.", "AccountNeedsReauth", 409);
      row.schedules = { verified: true, message: `Private schedules: ${counts.posts} posts, ${counts.articles} articles. No public schedule records remain.` };
    } catch (error) {
      row.schedules = error instanceof SkejSchedulingError && error.code.replace(/_/g, "").toLowerCase() === "accountneedsreauth"
        ? { verified: false, reconnectScheduling: true, message: "Connect scheduling for this account, then retry." } : failed(error);
    }
    emit();
  }
}
