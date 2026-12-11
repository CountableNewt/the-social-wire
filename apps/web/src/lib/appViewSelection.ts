import { isAtprotoOauthScope, ScopePermissions } from "@atproto/oauth-scopes";

export type AppViewPresetId = "bluesky" | "blacksky" | "custom";

export type AppViewConfig = {
  id: AppViewPresetId;
  label: string;
  appViewDid: string;
  publicAppView: string;
};

export const BLUESKY_APPVIEW: AppViewConfig = {
  id: "bluesky",
  label: "Bluesky",
  appViewDid: "did:web:api.bsky.app",
  publicAppView: "https://public.api.bsky.app",
};

export const BLACKSKY_APPVIEW: AppViewConfig = {
  id: "blacksky",
  label: "Blacksky",
  appViewDid: "did:web:api.blacksky.community",
  publicAppView: "https://api.blacksky.community",
};

export const APPVIEW_PRESETS: readonly AppViewConfig[] = [
  BLUESKY_APPVIEW,
  BLACKSKY_APPVIEW,
];

export const APPVIEW_STORAGE_KEY = "the-social-wire.appview.v1";
export const APPVIEW_CHANGED_EVENT = "the-social-wire.appview-changed";

const DID_PATTERN = /^did:(plc:[a-z2-7]{24}|web:[^\s/?#\\]+)$/;

function parseHttpsOrigin(raw: string): string {
  const trimmed = raw.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = new URL(withScheme);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("AppView URL must be an HTTPS origin without a path or query.");
  }
  return url.origin;
}

function originFromDidWeb(did: string): string {
  const hostAndPath = did.slice("did:web:".length);
  if (!hostAndPath || hostAndPath.includes(":")) {
    throw new Error("Custom did:web AppViews must use a bare hostname or specify a public HTTPS URL.");
  }
  const host = decodeURIComponent(hostAndPath);
  return parseHttpsOrigin(`https://${host}`);
}

function matchPreset(appViewDid: string, publicAppView: string): AppViewConfig | undefined {
  return APPVIEW_PRESETS.find(
    preset => preset.appViewDid === appViewDid && preset.publicAppView === publicAppView,
  );
}

function labelForCustom(appViewDid: string, publicAppView: string, explicitLabel?: string): string {
  const trimmed = explicitLabel?.trim();
  if (trimmed) return trimmed;
  try {
    return new URL(publicAppView).hostname;
  } catch {
    return appViewDid;
  }
}

/**
 * Parses a preset or user-entered AppView configuration.
 * Accepts a domain/URL (e.g. `api.blacksky.community` or `https://api.blacksky.community`),
 * a `did:web:...` DID, or an explicit DID + HTTPS public AppView URL pair.
 */
export function parseCustomAppViewInput(input: string | { appViewDid?: string; publicAppView?: string; label?: string }): AppViewConfig {
  const rawDid = typeof input === "string" ? input.trim() : input.appViewDid?.trim() ?? "";
  const rawUrl = typeof input === "string" ? "" : input.publicAppView?.trim() ?? "";
  const explicitLabel = typeof input === "string" ? undefined : input.label;

  let appViewDid: string;
  let publicAppView: string;

  if (rawDid.startsWith("did:")) {
    if (!DID_PATTERN.test(rawDid)) {
      throw new Error("Enter a valid did:web or did:plc AppView DID.");
    }
    appViewDid = rawDid;
    if (rawUrl) {
      publicAppView = parseHttpsOrigin(rawUrl);
    } else if (rawDid === BLUESKY_APPVIEW.appViewDid) {
      publicAppView = BLUESKY_APPVIEW.publicAppView;
    } else if (rawDid === BLACKSKY_APPVIEW.appViewDid) {
      publicAppView = BLACKSKY_APPVIEW.publicAppView;
    } else if (rawDid.startsWith("did:web:")) {
      publicAppView = originFromDidWeb(rawDid);
    } else {
      throw new Error("A did:plc AppView also requires a public HTTPS URL.");
    }
  } else {
    const candidateUrl = rawUrl || rawDid;
    if (!candidateUrl) {
      throw new Error("Enter an AppView domain, HTTPS URL, or DID.");
    }
    publicAppView = parseHttpsOrigin(candidateUrl);
    const host = new URL(publicAppView).host;
    if (publicAppView === BLUESKY_APPVIEW.publicAppView) {
      appViewDid = BLUESKY_APPVIEW.appViewDid;
    } else if (publicAppView === BLACKSKY_APPVIEW.publicAppView) {
      appViewDid = BLACKSKY_APPVIEW.appViewDid;
    } else {
      appViewDid = `did:web:${encodeURIComponent(host)}`;
    }
  }

  const preset = matchPreset(appViewDid, publicAppView);
  if (preset) return preset;
  return {
    id: "custom",
    label: labelForCustom(appViewDid, publicAppView, explicitLabel),
    appViewDid,
    publicAppView,
  };
}

let cachedRaw: string | null | undefined;
let cachedConfig: AppViewConfig = BLUESKY_APPVIEW;

export function getSelectedAppView(): AppViewConfig {
  if (typeof window === "undefined") return BLUESKY_APPVIEW;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(APPVIEW_STORAGE_KEY);
  } catch {
    return BLUESKY_APPVIEW;
  }
  if (raw === cachedRaw) return cachedConfig;
  cachedRaw = raw;
  if (!raw) {
    cachedConfig = BLUESKY_APPVIEW;
    return cachedConfig;
  }
  try {
    const parsed = JSON.parse(raw) as { appViewDid?: string; publicAppView?: string; label?: string };
    cachedConfig = parseCustomAppViewInput(parsed);
  } catch {
    cachedConfig = BLUESKY_APPVIEW;
  }
  return cachedConfig;
}

export function setSelectedAppView(config: AppViewConfig): AppViewConfig {
  const normalized = parseCustomAppViewInput(config);
  if (typeof window !== "undefined") {
    try {
      if (normalized.id === "bluesky") {
        window.localStorage.removeItem(APPVIEW_STORAGE_KEY);
        cachedRaw = null;
      } else {
        const serialized = JSON.stringify({
          id: normalized.id,
          label: normalized.label,
          appViewDid: normalized.appViewDid,
          publicAppView: normalized.publicAppView,
        });
        window.localStorage.setItem(APPVIEW_STORAGE_KEY, serialized);
        cachedRaw = serialized;
      }
      cachedConfig = normalized;
    } catch {
      cachedConfig = normalized;
    }
    window.dispatchEvent(new window.Event(APPVIEW_CHANGED_EVENT));
  }
  return normalized;
}

export function resetSelectedAppView(): void {
  setSelectedAppView(BLUESKY_APPVIEW);
}

export function subscribeAppViewChange(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === APPVIEW_STORAGE_KEY) listener();
  };
  window.addEventListener(APPVIEW_CHANGED_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(APPVIEW_CHANGED_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Returns whether an OAuth token scope string authorizes proxied AppView reads to this AppView DID. */
export function appViewAuthorizedForScopes(grantedScope: string | undefined, appViewDid: string): boolean {
  if (!grantedScope?.trim()) return false;
  const tokens = grantedScope.split(/\s+/).filter(isAtprotoOauthScope);
  const permissions = new ScopePermissions(tokens);
  const aud = `${appViewDid}#bsky_appview`;
  return permissions.allowsRpc({ lxm: "app.bsky.feed.getTimeline", aud })
    && permissions.allowsRpc({ lxm: "app.bsky.actor.getProfile", aud });
}
