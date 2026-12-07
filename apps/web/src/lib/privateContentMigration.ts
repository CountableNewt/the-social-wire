import { hasDelegatedSpaceGrant } from "@/lib/brandAccounts/delegatedSpaceGrant";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { migrateAndVerifyArticleDrafts } from "@/lib/articles/articleDraftSync";
import { personalSpaceClient, PersonalSpaceRequestError } from "@/lib/personalSpaceClient";
import { migratePrivateSchedules, SkejSchedulingError } from "@/lib/skej/skejSchedulingClient";
import { restoreBrandAccount } from "@/lib/brandAccounts/brandAccountSessions";

export type ContentCheck = { message: string; verified: boolean };
export type AccountContentCheck = { did: string; drafts: ContentCheck; schedules: ContentCheck };

const scheduled = "at.skej.schedule";

export async function hasScheduleRecords(session: OAuthSession, location: "public" | "private", signal: AbortSignal, collection = scheduled) {
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    let page: { records: unknown[]; cursor?: string };
    if (location === "private") {
      page = await personalSpaceClient(session).listRecords(collection, cursor);
    } else {
      const query = new URLSearchParams({ repo: session.did, collection, limit: collection === scheduled ? "1" : "100" });
      if (cursor) query.set("cursor", cursor);
      const response = await session.fetchHandler("/xrpc/com.atproto.repo.listRecords?" + query, { signal, cache: "no-store" });
      if (!response.ok) throw new Error(`The public schedule inventory returned HTTP ${response.status}.`);
      page = await response.json();
    }
    if (!Array.isArray(page?.records) || (page.cursor !== undefined && (typeof page.cursor !== "string" || !page.cursor || cursors.has(page.cursor)))) {
      throw new Error("The PDS returned an incomplete schedule inventory.");
    }
    if (collection === "community.lexicon.calendar.event") {
      for (const item of page.records) {
        if (!item || typeof item !== "object" || !("value" in item) || !item.value || typeof item.value !== "object") throw new Error("The PDS returned an invalid calendar record.");
        if ("uris" in item.value) {
          if (!Array.isArray(item.value.uris)) throw new Error("The PDS returned invalid calendar links.");
          if (item.value.uris.some(link => typeof link?.uri === "string" && /^at:\/\/[^/]+\/at\.skej\.schedule\/[^/]+$/.test(link.uri))) return true;
        }
      }
    } else if (page.records.length) return true;
    cursor = page.cursor;
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return false;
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
        const calendar = "community.lexicon.calendar.event";
        if (await hasScheduleRecords(session, "private", signal)
          || await hasScheduleRecords(session, "private", signal, "app.thesocialwire.scheduleRevision")
          || await hasScheduleRecords(session, "private", signal, calendar)
          || await hasScheduleRecords(session, "public", signal, calendar)) {
          throw new Error("Reconnect scheduling in Content Calendar to verify this account’s schedules and calendar entries.");
        }
        counts = { posts: 0, articles: 0 };
      }
      guard();
      if (await hasScheduleRecords(session, "public", signal)) throw new Error("Public schedule records remain on the PDS. Connect scheduling in Content Calendar and retry verification.");
      row.schedules = { verified: true, message: `Private schedules: ${counts.posts} posts, ${counts.articles} articles. No public schedule records remain.` };
    } catch (error) {
      row.schedules = error instanceof SkejSchedulingError && error.code.replace(/_/g, "").toLowerCase() === "accountneedsreauth"
        ? { verified: false, message: "Reconnect this account to scheduling in Content Calendar, then retry." } : failed(error);
    }
    emit();
  }
}
