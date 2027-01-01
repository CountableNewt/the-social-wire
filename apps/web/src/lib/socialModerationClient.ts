import { LABELS, AppBskyLabelerDefs, interpretLabelValueDefinitions, type AppBskyActorDefs, type InterpretedLabelValueDefinition, type LabelPreference, type ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { createSocialPreferencesAgent, createAuthenticatedAppViewAgent, socialErrorMessage } from "@/lib/blueskySocialClient";
import { isTerminalOAuthSessionError } from "@/lib/auth";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";

export type SocialLabeler = {
  did: string;
  profile: AppBskyActorDefs.ProfileView | AppBskyActorDefs.ProfileViewDetailed;
  definitions: InterpretedLabelValueDefinition[];
  unavailable?: boolean;
};

export function localizedSocialLabel(definition: InterpretedLabelValueDefinition, languages: readonly string[] = ["en"]) {
  const locale = languages.map(language => definition.locales.find(item => item.lang.toLowerCase() === language.toLowerCase()) ?? definition.locales.find(item => item.lang.toLowerCase() === language.split("-")[0].toLowerCase())).find(Boolean)
    ?? definition.locales.find(item => item.lang === "en") ?? definition.locales[0];
  return { name: locale?.name || definition.identifier, description: locale?.description || "" };
}

export async function getSocialLabeler(session: OAuthSession, actor: string, signal?: AbortSignal): Promise<SocialLabeler> {
  const value = actor.trim().replace(/^@/, "");
  if (!value || /[\s/?#]/.test(value)) throw new Error("Enter a labeler handle or DID.");
  const agent = createAuthenticatedAppViewAgent(session);
  const preferences = await createSocialPreferencesAgent(session).getPreferences();
  signal?.throwIfAborted();
  agent.configureLabelers(preferences.moderationPrefs.labelers.map(labeler => labeler.did));
  const profile = await agent.app.bsky.actor.getProfile({ actor: value }, { signal });
  signal?.throwIfAborted();
  const services = await agent.app.bsky.labeler.getServices({ dids: [profile.data.did], detailed: true }, { signal });
  signal?.throwIfAborted();
  const service = services.data.views.filter(AppBskyLabelerDefs.isLabelerViewDetailed).find(view => view.creator.did === profile.data.did);
  if (!service) throw new Error("This account does not publish a labeler service.");
  return { did: profile.data.did, profile: profile.data, definitions: interpretLabelValueDefinitions(service) };
}

function isLabelerAuthenticationError(error: unknown, depth = 0): boolean {
  if (socialErrorMessage(error) === SCOPE_RECOVERY_MESSAGE || isTerminalOAuthSessionError(error)) return true;
  if (!error || typeof error !== "object") return false;
  if ("status" in error && (error.status === 401 || error.status === 403)) return true;
  // XRPC wraps errors from the OAuth fetch handler, including permission recovery.
  return depth < 4 && "cause" in error && isLabelerAuthenticationError(error.cause, depth + 1);
}

export async function getSocialModerationSettings(session: OAuthSession, signal?: AbortSignal) {
  const agent = createAuthenticatedAppViewAgent(session);
  const preferences = await createSocialPreferencesAgent(session).getPreferences();
  signal?.throwIfAborted();
  const mandatory = agent.appLabelers;
  const subscribed = preferences.moderationPrefs.labelers.map(item => item.did);
  agent.configureLabelers(subscribed);
  const dids = [...new Set([...mandatory, ...subscribed])];
  // Settings must remain usable even when the strict feed catalog cannot load.
  // Keep unavailable subscriptions intact until the viewer explicitly removes them.
  const labelers: (SocialLabeler & { mandatory: boolean; subscribed: boolean })[] = await Promise.all(dids.map(async did => {
    const membership = { mandatory: mandatory.includes(did), subscribed: subscribed.includes(did) };
    try {
      const response = await agent.app.bsky.labeler.getServices({ dids: [did], detailed: true }, { signal });
      signal?.throwIfAborted();
      const service = response.data.views.filter(AppBskyLabelerDefs.isLabelerViewDetailed).find(view => view.creator.did === did);
      if (service) return { did, profile: service.creator, definitions: interpretLabelValueDefinitions(service), unavailable: false, ...membership };
    } catch (error) {
      signal?.throwIfAborted();
      if (isLabelerAuthenticationError(error)) throw error;
    }
    return { did, profile: { did, handle: did }, definitions: [], unavailable: true, ...membership };
  }));
  signal?.throwIfAborted();
  // This partial snapshot is for preference controls only, never feed rendering.
  const moderation: ModerationOpts = { userDid: session.did, prefs: preferences.moderationPrefs,
    labelDefs: Object.fromEntries(labelers.filter(labeler => !labeler.unavailable).map(labeler => [labeler.did, labeler.definitions])) };
  return { moderation, labelers };
}

export function socialLabelOptions(definition: InterpretedLabelValueDefinition) {
  const warning = definition.blurs === "content" || definition.blurs === "media" || definition.severity === "alert";
  const middle = warning ? "Warn" : definition.severity === "inform" ? "Show Badge" : undefined;
  return { ignore: "Off", warn: middle, hide: "Hide" } as const;
}

export function socialLabelVisibility(definition: InterpretedLabelValueDefinition, moderation: ModerationOpts): { visibility: LabelPreference; disabled: boolean } {
  const adultDisabled = definition.flags.includes("adult") && !moderation.prefs.adultContentEnabled;
  const override = moderation.prefs.labelers.find(item => item.did === definition.definedBy)?.labels[definition.identifier];
  const preference = adultDisabled ? "hide" : !definition.configurable ? definition.defaultSetting : override ?? moderation.prefs.labels[definition.identifier] ?? definition.defaultSetting;
  // A stored warn has no effect for filter-only labels.
  return {
    visibility: preference === "warn" && !socialLabelOptions(definition).warn ? "ignore" : preference,
    disabled: adultDisabled || !definition.configurable,
  };
}

export const BUILTIN_SOCIAL_LABELS = { porn: "Adult Content", sexual: "Sexually Suggestive", nudity: "Non-Sexual Nudity", "graphic-media": "Graphic Media" } as const;

export type SocialLabelerChange = { type: "adult"; enabled: boolean } | { type: "builtin"; label: keyof typeof BUILTIN_SOCIAL_LABELS; visibility: LabelPreference } | { type: "subscribe"; did: string } | { type: "unsubscribe"; did: string } | { type: "label"; did: string; label: string; visibility: LabelPreference };

export async function changeSocialLabeler(session: OAuthSession, change: SocialLabelerChange) {
  const agent = createSocialPreferencesAgent(session);
  if (change.type === "adult") {
    await agent.setAdultContentEnabled(change.enabled);
  } else if (change.type === "builtin") {
    const preferences = await agent.getPreferences();
    const definition = LABELS[change.label];
    if (!Object.hasOwn(BUILTIN_SOCIAL_LABELS,change.label) || !["ignore","warn","hide"].includes(change.visibility) || !definition || socialLabelVisibility(definition,{userDid:session.did,prefs:preferences.moderationPrefs}).disabled) throw new Error("This content preference cannot be changed.");
    await agent.setContentLabelPref(change.label,change.visibility);
  } else if (change.type === "unsubscribe") {
    if (agent.appLabelers.includes(change.did)) throw new Error("This labeler is required by The Social Wire.");
    await agent.removeLabeler(change.did);
  } else {
    const service = await getSocialLabeler(session, change.did);
    if (service.did !== change.did) throw new Error("The labeler account changed. Try again.");
    if (change.type === "subscribe") await agent.addLabeler(change.did);
    else {
      const preferences = await agent.getPreferences();
      const definition = service.definitions.find(item => item.identifier === change.label);
      if (!definition) throw new Error("This label is no longer available.");
      if (!agent.appLabelers.includes(change.did) && !preferences.moderationPrefs.labelers.some(item => item.did === change.did)) throw new Error("Subscribe to this labeler before changing its labels.");
      if (!["ignore", "warn", "hide"].includes(change.visibility) || !socialLabelOptions(definition)[change.visibility]) throw new Error("Choose an available label setting.");
      if (socialLabelVisibility(definition, { userDid: session.did, prefs: preferences.moderationPrefs }).disabled) throw new Error("This label’s visibility cannot be changed.");
      await agent.setContentLabelPref(change.label, change.visibility, change.did);
    }
  }
}
