"use client";

import { useEffect, useState } from "react";
import { Globe, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useOptionalAuth } from "@/hooks/useAuth";
import { useSelectedAppView } from "@/hooks/useSelectedAppView";
import {
  appViewAuthorizedForScopes,
  BLACKSKY_APPVIEW,
  BLUESKY_APPVIEW,
  parseCustomAppViewInput,
  setSelectedAppView,
  type AppViewConfig,
} from "@/lib/appViewSelection";

function reloadApp() {
  window.location.reload();
}

export function SocialAppViewSwitcher({
  compact = false,
  onSelect,
  reload = reloadApp,
}: {
  compact?: boolean;
  onSelect?: () => void;
  /** Runs after the AppView changes; agents, scopes, and caches are rebuilt from a fresh load. */
  reload?: () => void;
}) {
  const appView = useSelectedAppView();
  const auth = useOptionalAuth();
  const [customOpen, setCustomOpen] = useState(false);
  const [endpointInput, setEndpointInput] = useState("");
  const [publicUrlInput, setPublicUrlInput] = useState("");
  const [labelInput, setLabelInput] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [reauthorizing, setReauthorizing] = useState(false);
  const [reauthError, setReauthError] = useState<string | null>(null);

  const sessionDid = auth?.session?.did;
  const reloadSeq = auth?.oauthSessionReloadSeq ?? 0;

  useEffect(() => {
    let active = true;
    const checkScope = async () => {
      if (!auth || !sessionDid || appView.id === "bluesky") {
        if (active) setNeedsReauth(false);
        return;
      }
      const oauth = auth.getOAuthSession();
      if (!oauth) {
        if (active) setNeedsReauth(false);
        return;
      }
      try {
        const info = await oauth.getTokenInfo();
        if (!active) return;
        setNeedsReauth(!appViewAuthorizedForScopes(info.scope, appView.appViewDid));
      } catch {
        if (active) setNeedsReauth(false);
      }
    };
    void checkScope();
    return () => { active = false; };
  }, [auth, sessionDid, reloadSeq, appView.id, appView.appViewDid]);

  const selectAppView = (next: AppViewConfig) => {
    const changed = next.appViewDid !== appView.appViewDid || next.publicAppView !== appView.publicAppView;
    setSelectedAppView(next);
    onSelect?.();
    if (changed) reload();
  };

  const applyPreset = (preset: AppViewConfig) => {
    setReauthError(null);
    selectAppView(preset);
  };

  const openCustomDialog = () => {
    // Reset form state on open per Dialog conventions.
    setEndpointInput(appView.id === "custom" ? appView.appViewDid : "");
    setPublicUrlInput(appView.id === "custom" ? appView.publicAppView : "");
    setLabelInput(appView.id === "custom" ? appView.label : "");
    setFormError(null);
    setCustomOpen(true);
  };

  const submitCustom = () => {
    try {
      const parsed = parseCustomAppViewInput({
        appViewDid: endpointInput,
        publicAppView: publicUrlInput || undefined,
        label: labelInput || undefined,
      });
      setReauthError(null);
      setCustomOpen(false);
      selectAppView(parsed);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Enter a valid AppView URL or DID.");
    }
  };

  const handleReauthorize = async () => {
    if (!auth || !sessionDid) return;
    setReauthorizing(true);
    setReauthError(null);
    try {
      await auth.signIn(sessionDid);
    } catch (error) {
      setReauthError(error instanceof Error ? error.message : "Could not start re-authorization.");
      setReauthorizing(false);
    }
  };

  return <section
    id={compact ? undefined : "appview"}
    aria-label="AppView Switcher"
    className={compact ? "flex flex-col gap-2" : "rounded-xl border p-4"}
  >
    <div className={compact ? "flex flex-col gap-2" : "mx-auto flex max-w-2xl flex-col gap-3"}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Globe aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <h3 className={compact ? "text-xs font-semibold text-muted-foreground" : "text-sm font-bold"}>AppView</h3>
        </div>
        <span className="truncate text-xs text-muted-foreground" title={appView.appViewDid}>
          {appView.label}
        </span>
      </div>

      {!compact ? (
        <p className="text-sm text-muted-foreground">
          Choose which ATProto AppView serves your Social feeds, profiles, and search.
        </p>
      ) : null}

      <div role="group" aria-label="Choose AppView" className="flex flex-wrap gap-1.5">
        <Button
          type="button"
          size="sm"
          variant={appView.id === "bluesky" ? "default" : "outline"}
          aria-pressed={appView.id === "bluesky"}
          onClick={() => applyPreset(BLUESKY_APPVIEW)}
        >
          Bluesky
        </Button>
        <Button
          type="button"
          size="sm"
          variant={appView.id === "blacksky" ? "default" : "outline"}
          aria-pressed={appView.id === "blacksky"}
          onClick={() => applyPreset(BLACKSKY_APPVIEW)}
        >
          Blacksky
        </Button>
        <Button
          type="button"
          size="sm"
          variant={appView.id === "custom" ? "default" : "outline"}
          aria-pressed={appView.id === "custom"}
          className="max-w-full"
          onClick={openCustomDialog}
        >
          <SlidersHorizontal aria-hidden="true" className="size-3.5" />
          <span className="min-w-0 truncate">{appView.id === "custom" ? appView.label : "Custom"}</span>
        </Button>
      </div>

      {!compact ? (
        <p className="break-all text-xs text-muted-foreground">
          Active Service: <span className="font-mono text-foreground">{appView.appViewDid}</span> ({appView.publicAppView})
        </p>
      ) : null}

      {needsReauth ? (
        <div role="status" className="flex flex-col gap-2 rounded-lg border bg-muted/50 p-2.5 text-xs">
          <p className="text-muted-foreground">
            Your current sign-in only authorizes Bluesky&apos;s AppView. Re-authorize to load authenticated feeds from {appView.label}.
          </p>
          {reauthError ? <p role="alert" className="text-destructive">{reauthError}</p> : null}
          <div className="flex flex-wrap gap-1.5">
            <Button type="button" size="sm" disabled={reauthorizing} onClick={() => { void handleReauthorize(); }}>
              {reauthorizing ? "Redirecting…" : "Re-Authorize"}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => applyPreset(BLUESKY_APPVIEW)}>
              Use Bluesky
            </Button>
          </div>
        </div>
      ) : null}
    </div>

    <Dialog open={customOpen} onOpenChange={setCustomOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Custom AppView</DialogTitle>
          <DialogDescription>
            Enter an ATProto AppView domain, HTTPS origin, or service DID.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            submitCustom();
          }}
        >
          <div className="flex flex-col gap-1 text-sm">
            <label htmlFor="custom-appview-endpoint" className="font-medium">
              AppView Domain, URL, or DID
            </label>
            <input
              id="custom-appview-endpoint"
              type="text"
              value={endpointInput}
              onChange={(event) => {
                setEndpointInput(event.target.value);
                setFormError(null);
              }}
              placeholder="api.blacksky.community or did:web:api.example.com"
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              autoFocus
            />
          </div>
          <div className="flex flex-col gap-1 text-sm">
            <label htmlFor="custom-appview-public-url" className="font-medium">
              Public AppView URL (Optional)
            </label>
            <input
              id="custom-appview-public-url"
              type="url"
              value={publicUrlInput}
              onChange={(event) => {
                setPublicUrlInput(event.target.value);
                setFormError(null);
              }}
              placeholder="https://api.example.com"
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            />
          </div>
          <div className="flex flex-col gap-1 text-sm">
            <label htmlFor="custom-appview-label" className="font-medium">
              Display Label (Optional)
            </label>
            <input
              id="custom-appview-label"
              type="text"
              value={labelInput}
              onChange={(event) => setLabelInput(event.target.value)}
              placeholder="My AppView"
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            />
          </div>
          {formError ? <p role="alert" className="text-sm text-destructive">{formError}</p> : null}
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
            <Button type="submit">Use AppView</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>;
}
