"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { handleCallback, consumeOAuthCallbackDestination, OAUTH_CALLBACK_TIMEOUT_MS } from "@/lib/auth";
import { readProgressiveOAuthIntent, permissionCallbackErrorPath, clearProgressiveOAuthIntent } from "@/lib/progressiveOAuthIntent";
import { BRAND_ACCOUNTS_PATH, cancelBrandLinkIntent, readBrandLinkIntent, saveBrandLinkCallbackError } from "@/lib/brandAccounts/brandAccountStorage";
import { consumeOAuthReturnPath } from "@/lib/oauthScopeRecovery";

const WATCHDOG_MS = OAUTH_CALLBACK_TIMEOUT_MS + 15_000;

function safeCallbackErrorReason(err: unknown): string {
  if (err instanceof Error) {
    const cause = "cause" in err && err.cause instanceof Error && err.cause.message ? ` (${err.cause.message})` : "";
    return `${err.name}: ${err.message}${cause}`.slice(0, 240);
  }
  return "OAuth callback failed.";
}

export default function CallbackPage() {
  const handled = useRef(false);
  const flowFinished = useRef(false);
  const [slowHint, setSlowHint] = useState(false);

  useLayoutEffect(() => {
    // Strict Mode double-invoke guard
    if (handled.current) return;
    handled.current = true;

    handleCallback()
      .then(() => {
        flowFinished.current = true;
        window.location.replace(consumeOAuthCallbackDestination() ?? consumeOAuthReturnPath());
      })
      .catch((err) => {
        flowFinished.current = true;
        const reason = safeCallbackErrorReason(err);
        console.error("OAuth callback failed:", reason);
        const destination = consumeOAuthCallbackDestination();
        if (destination === BRAND_ACCOUNTS_PATH) {
          saveBrandLinkCallbackError(reason);
          window.location.replace(`${BRAND_ACCOUNTS_PATH}?error=callback_failed`);
        } else if (destination) window.location.replace(permissionCallbackErrorPath(destination));
        else window.location.replace("/login?error=callback_failed");
      });
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setSlowHint(true), 5_000);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (flowFinished.current) return;
      const intent=readProgressiveOAuthIntent();
      if(intent) {
        clearProgressiveOAuthIntent();
        window.location.replace(permissionCallbackErrorPath(intent.returnPath));
      } else if (readBrandLinkIntent()) {
        cancelBrandLinkIntent();
        saveBrandLinkCallbackError("Delegated account callback timed out.");
        window.location.replace(`${BRAND_ACCOUNTS_PATH}?error=callback_failed`);
      } else window.location.replace("/login?error=callback_watchdog");
    }, WATCHDOG_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="flex min-h-[calc(100svh-var(--environment-banner-height,0px))] items-center justify-center bg-background">
      <div className="text-center space-y-3">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent mx-auto" />
        <p className="text-sm text-muted-foreground">Completing Sign-In…</p>
        {slowHint ? (
          <p className="max-w-md text-xs text-muted-foreground">
            Local OAuth now uses query callback params by default. If this keeps
            spinning, wait for the watchdog to return to login with the callback error.
            HMR WebSocket errors are unrelated.
          </p>
        ) : null}
      </div>
    </div>
  );
}
