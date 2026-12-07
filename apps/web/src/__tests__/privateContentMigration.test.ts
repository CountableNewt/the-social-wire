import { MIGRATION_SPACE_SCOPE } from "@/lib/spaceMigrationOAuthScopes";
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as articles from "@/lib/articles/articleDraftSync";
import * as brands from "@/lib/brandAccounts/brandAccountSessions";
import { personalSpaceClient, PERSONAL_SPACE_SCOPE, SCHEDULE_SPACE_SCOPE } from "@/lib/personalSpaceClient";
import { verifyPrivateContent, hasScheduleRecords, type AccountContentCheck } from "@/lib/privateContentMigration";
import * as scheduling from "@/lib/skej/skejSchedulingClient";

afterEach(() => mock.restore());
const signal = new AbortController().signal;
function account(did: string, page: (url: URL) => unknown = () => ({ records: [] })) {
  const session = { did, getTokenInfo: async () => ({ scope: [PERSONAL_SPACE_SCOPE, SCHEDULE_SPACE_SCOPE, MIGRATION_SPACE_SCOPE].join(" ") }), fetchHandler: async (path: string) => Response.json(page(new URL(path, "https://pds.example"))) } as unknown as OAuthSession;
  const client = personalSpaceClient(session);
  spyOn(client, "ensure").mockResolvedValue("space");
  spyOn(client, "listRecords").mockResolvedValue({ records: [] });
  return session;
}
test("verifies each linked actor once and isolates a failed migration", async () => {
  const owner = account("did:plc:owner"), delegate = account("did:plc:delegate");
  spyOn(brands, "restoreBrandAccount").mockResolvedValue(delegate);
  spyOn(articles, "migrateAndVerifyArticleDrafts").mockImplementation(async ({ viewerDid }) => {
    if (viewerDid === owner.did) throw new Error("Attachment missing");
    return { drafts: 2 };
  });
  const migrate = spyOn(scheduling, "migratePrivateSchedules").mockResolvedValue({ posts: 1, articles: 2 });
  const results = new Map<string, AccountContentCheck>();
  await verifyPrivateContent(owner, [owner.did, delegate.did, delegate.did], signal, () => {}, row => results.set(row.did, row));
  expect(migrate.mock.calls.map(([actor]) => actor.session.did)).toEqual([owner.did, delegate.did]);
  expect(results.get(owner.did)?.drafts.verified).toBe(false);
  expect(results.get(delegate.did)?.drafts.verified).toBe(true);
  expect(results.get(delegate.did)?.schedules.verified).toBe(true);
});
test("excluded calendar holds do not block migration with an empty scheduler queue", async () => {
  const owner = account("did:plc:owner", url => ({ records: url.searchParams.get("collection") === "community.lexicon.calendar.event"
    ? [{ value: { uris: [{ uri: "at://did:plc:delegate/at.skej.schedule/key" }] } }] : [] }));
  spyOn(articles, "migrateAndVerifyArticleDrafts").mockResolvedValue({ drafts: 0 });
  spyOn(scheduling, "migratePrivateSchedules").mockRejectedValue(new scheduling.SkejSchedulingError("No jobs", "SchedulingNotConnectedNoJobs", 409));
  const results: AccountContentCheck[] = [];
  await verifyPrivateContent(owner, [], signal, () => {}, row => results.push(row));
  expect(results.at(-1)?.schedules.verified).toBe(true);
});
test("a repeated PDS cursor leaves cleanup unverified", async () => {
  const owner = account("did:plc:owner", () => ({ records: [], cursor: "again" }));
  await expect(hasScheduleRecords(owner, "public", signal)).rejects.toThrow("incomplete migration inventory");
});
