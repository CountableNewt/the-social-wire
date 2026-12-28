import { LABELS, moderateProfile, type AppBskyActorDefs, type AppBskyFeedDefs, type ComAtprotoLabelDefs, type InterpretedLabelValueDefinition } from "@atproto/api";
import { safeSocialFeedAvatarUrl } from "@/lib/blueskySocialClient";
import { socialLabelVisibility } from "@/lib/socialModerationClient";
import type { SocialModerationOpts } from "@/lib/socialModerationTypes";

export const SHINY_POSTS_LABELER_DID = "did:plc:lr5smbne6sydt7gjymthx3ld";
export const SHINY_POST_LABEL_VALUE = "shiny";

export type SocialPostLabel = { key: string; source: string; self: boolean; avatar?: string; displayName?: string; handle?: string; definition: InterpretedLabelValueDefinition };

export function isShinyPostLabel(label: SocialPostLabel): boolean {
  return !label.self && label.source === SHINY_POSTS_LABELER_DID && label.definition.identifier === SHINY_POST_LABEL_VALUE;
}

type LabelSubjectProfile = AppBskyActorDefs.ProfileViewBasic | AppBskyActorDefs.ProfileView | AppBskyActorDefs.ProfileViewDetailed;

function resolveSocialLabels(
  labels: readonly ComAtprotoLabelDefs.Label[],
  subject: LabelSubjectProfile,
  moderation: SocialModerationOpts,
  now: number,
): SocialPostLabel[] {
  const latest = new Map<string, ComAtprotoLabelDefs.Label>();
  for (const label of labels) {
    const key = `${label.src}:${label.uri}:${label.val}`;
    const previous = latest.get(key);
    if (!previous || Date.parse(label.cts) >= Date.parse(previous.cts)) latest.set(key, label);
  }
  const result: SocialPostLabel[] = [];
  for (const [key, label] of latest) {
    if (label.neg || label.val.startsWith("!") || (label.exp && (!Number.isFinite(Date.parse(label.exp)) || Date.parse(label.exp) <= now))) continue;
    const self = label.src === subject.did;
    if (!self && !moderation.prefs.labelers.some(service => service.did === label.src)) continue;
    const definition = moderation.labelDefs?.[label.src]?.find(item => item.identifier === label.val)
      ?? (Object.hasOwn(LABELS, label.val) ? LABELS[label.val as keyof typeof LABELS] : undefined);
    if (!definition || (self && definition.flags.includes("no-self"))) continue;
    if (definition.definedBy && socialLabelVisibility(definition, moderation).visibility !== "warn") continue;
    const profile = self ? subject : moderation.labelerProfiles?.[label.src];
    const authorDecision = self ? moderateProfile(subject, moderation) : undefined;
    const showAuthorName = !authorDecision || (["profileList", "displayName"] as const).every(context => {
      const ui = authorDecision.ui(context);
      return !ui.filter && !ui.blur && !ui.noOverride;
    });
    const avatarUi = authorDecision?.ui("avatar");
    const showAuthorAvatar = showAuthorName && (!avatarUi || (!avatarUi.filter && !avatarUi.blur && !avatarUi.noOverride));
    result.push({
      key, source: label.src, self, definition,
      displayName: showAuthorName ? profile?.displayName?.trim() || undefined : undefined,
      handle: profile?.handle,
      avatar: self ? (showAuthorAvatar ? safeSocialFeedAvatarUrl(subject.avatar) : undefined) : moderation.labelerAvatars?.[label.src],
    });
  }
  return result;
}

/** Display only active labels with definitions from a subscribed service or the SDK. */
export function socialPostLabels(post: AppBskyFeedDefs.PostView, moderation: SocialModerationOpts, now = Date.now()): SocialPostLabel[] {
  return resolveSocialLabels([...(post.labels ?? []), ...(post.author.labels ?? [])], post.author, moderation, now);
}

/** Return the active Shiny Posts! label applied to this post, if subscribed and visible. */
export function shinyPostLabel(post: AppBskyFeedDefs.PostView, moderation: SocialModerationOpts, now = Date.now()): SocialPostLabel | undefined {
  return resolveSocialLabels(post.labels ?? [], post.author, moderation, now).find(isShinyPostLabel);
}

/** Display active profile labels with definitions from a subscribed service or the SDK. */
export function socialProfileLabels(profile: LabelSubjectProfile, moderation: SocialModerationOpts, now = Date.now()): SocialPostLabel[] {
  return resolveSocialLabels(profile.labels ?? [], profile, moderation, now);
}
