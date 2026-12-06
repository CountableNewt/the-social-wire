import { cidForLex } from "@atproto/lex-cbor";
import { lexParse } from "@atproto/lex-json";
import { Agent, AppBskyFeedPost, RichText } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { createAuthenticatedAppViewAgent } from "./blueskySocialClient";
import { compilePostText, resolvePostText } from "./composePostText";
import { postEditEligibility, retainedPostFacets } from "./blueskyPostEditing";

type PostTarget = { session: OAuthSession; uri: string; assertCurrentAccount?: () => void };
function target(args: PostTarget) {
  args.assertCurrentAccount?.();
  const match = /^at:\/\/(did:[^/?#]+)\/app\.bsky\.feed\.post\/([^/?#]+)$/.exec(args.uri);
  if (!match || match[1] !== args.session.did) throw new Error("You can only change your own posts.");
  return { repo: args.session.did, collection: "app.bsky.feed.post", rkey: match[2]! };
}

export async function getBlueskyPostForEdit(args: PostTarget) {
  const reference = target(args);
  const response = await new Agent(args.session).com.atproto.repo.getRecord(reference);
  target(args);
  const result = AppBskyFeedPost.validateRecord(response.data.value);
  if (!result.success || !response.data.cid || response.data.uri !== args.uri) throw new Error("Unable to load the original post.");
  return { uri: response.data.uri, cid: response.data.cid, record: result.value };
}

export async function deleteBlueskyPost(args: PostTarget & { expectedCid?: string }) {
  const reference = target(args);
  await new Agent(args.session).com.atproto.repo.deleteRecord({ ...reference, ...(args.expectedCid ? { swapRecord: args.expectedCid } : {}) });
}

/** Read the commit first so every subsequent record change invalidates this save. */
export async function editBlueskyPost(args: PostTarget & { expectedCid: string; text: string; accountCreatedAt?: string }) {
  const reference = target(args);
  const agent = new Agent(args.session);
  const commit = await agent.com.atproto.sync.getLatestCommit({ did: args.session.did });
  target(args);
  const latest = await getBlueskyPostForEdit(args);
  const profile = await createAuthenticatedAppViewAgent(args.session).getProfile({ actor: args.session.did });
  const accountCreatedAt = profile.data.createdAt;
  target(args);
  if (latest.cid !== args.expectedCid) throw new Error("This post changed. Reload it before editing.");
  if (!postEditEligibility(latest.record, accountCreatedAt)) throw new Error("This post is no longer eligible for editing.");
  if (!args.text.trim()) throw new Error("Enter some text for your post.");
  const rich = new RichText({ text: args.text });
  if (rich.graphemeLength > 300 || rich.length > 3000) throw new Error("Your post exceeds the Bluesky text limit.");
  const resolved = await resolvePostText(args.text, createAuthenticatedAppViewAgent(args.session));
  const explicitLinks = compilePostText(args.text).explicitLinkFacets;
  const retained = retainedPostFacets(latest.record, args.text).filter(facet => !explicitLinks.some(link => link.index.byteStart < facet.index.byteEnd && facet.index.byteStart < link.index.byteEnd));
  const facets = [...retained, ...resolved.facets.filter(facet => !retained.some(existing => existing.index.byteStart < facet.index.byteEnd && facet.index.byteStart < existing.index.byteEnd))].sort((a, b) => a.index.byteStart - b.index.byteStart);
  target(args);
  if (!postEditEligibility(latest.record, accountCreatedAt)) throw new Error("This post is no longer eligible for editing.");
  const record = { ...latest.record, text: args.text, facets, originalText: latest.record.text, updatedAt: new Date().toISOString() };
  const editedCid = (await cidForLex(lexParse(JSON.stringify(record), { strict: true }))).toString();
  target(args);
  if (!postEditEligibility(latest.record, accountCreatedAt)) throw new Error("This post is no longer eligible for editing.");
  await agent.com.atproto.repo.applyWrites({ repo: reference.repo, swapCommit: commit.data.cid, writes: [
    { $type: "com.atproto.repo.applyWrites#delete", collection: reference.collection, rkey: reference.rkey },
    { $type: "com.atproto.repo.applyWrites#create", collection: reference.collection, rkey: reference.rkey, value: record },
  ] });
  return { uri: args.uri, cid: editedCid, record };
}
