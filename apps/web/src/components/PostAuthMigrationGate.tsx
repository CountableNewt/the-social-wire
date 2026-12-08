"use client";

import type { OAuthSession } from "@atproto/oauth-client-browser";
import { LoaderCircle } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { isWorkspacePath } from "@/components/WorkspaceBoundary";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { rememberOAuthReturnPath } from "@/lib/oauthScopeRecovery";
import { loadPDSReadStateSync } from "@/lib/pdsReadStateRuntime";
import { getSkejEnvironment } from "@/lib/skej/skejEnvironment";
import type { SpaceReadStatePhase } from "@/lib/spaceReadStateSync";

const historyStage: Record<SpaceReadStatePhase, string> = {
  checking: "Checking read history…",
  reading: "Reading your saved history…",
  migrating: "Moving read history to your personal Space…",
  confirming: "Verifying your read history…",
};

// Completion lasts for this OAuth handle and auth revision only. A new sign-in
// or page reload verifies the PDS again before opening the workspace.
const verifiedSessions = new WeakMap<OAuthSession, number>();

function WorkspaceLoading() {
  return <main className="grid min-h-[calc(100svh-var(--environment-banner-height,0px))] place-items-center" aria-busy="true" aria-label="Loading workspace">
    <LoaderCircle className="size-5 text-muted-foreground motion-safe:animate-spin" aria-hidden="true" />
  </main>;
}

function MigrationScreen({ progress, error, retry, connectUrl }: { progress?: string; error?: string; retry?: () => void; connectUrl?: string }) {
  return <main className="flex min-h-[calc(100svh-var(--environment-banner-height,0px))] items-center justify-center p-6">
    <section className="w-full max-w-sm space-y-4" aria-labelledby="migration-title">
      <h1 id="migration-title" className="text-xl font-semibold">{error ? (progress ? "Account Setup Paused" : "Couldn’t Open Your Workspace") : "Moving Data to Your Personal Space"}</h1>
      {error ? <>
        {progress && <p className="text-sm font-medium">Paused while {progress.replace(/…$/, "").toLowerCase()}.</p>}
        <p role="alert" className="text-sm text-muted-foreground">{error}</p>
        <div className="flex items-center gap-4">
          {connectUrl && <a href={connectUrl} target="_blank" rel="noopener noreferrer" className="text-sm underline">Connect Scheduling</a>}
          {retry && <Button type="button" onClick={retry}>Retry</Button>}
          <a href="/login" onClick={rememberOAuthReturnPath} className="text-sm underline">Sign In Again</a>
        </div>
      </> : <>
        <progress aria-label={progress} className="block h-2 w-full accent-primary" />
        <p role="status" className="text-sm text-muted-foreground">{progress}</p>
      </>}
    </section>
  </main>;
}

export function PostAuthMigrationGate({ children, publicContent }: { children: ReactNode; publicContent: ReactNode }) {
  const pathname = usePathname();
  const { session, isLoading, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  if (!isWorkspacePath(pathname)) return publicContent;
  if (isLoading) return <WorkspaceLoading />;
  if (!session) return children;
  return <AuthenticatedGate key={session.did} viewer={session.did}
    oauth={getOAuthSession()} revision={oauthSessionReloadSeq}>{children}</AuthenticatedGate>;
}

function AuthenticatedGate({ children, viewer, oauth, revision }: { children: ReactNode; viewer: string; oauth: OAuthSession | null; revision: number }) {
  const { getOAuthSession } = useAuth();
  // Keep a mounted editor intact when the SDK refreshes the same viewer's handle.
  // Changes before admission still retire the in-flight attempt in effect cleanup.
  const [ready, setReady] = useState(() => !!oauth && oauth.did === viewer && verifiedSessions.get(oauth) === revision);
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState<string>();
  const [error, setError] = useState<{ message: string; waitForServer?: boolean; connectUrl?: string }>();
  useEffect(() => {
    if (ready || !oauth || oauth.did !== viewer) return;
    let mounted = true;
    let release: (() => void) | undefined;
    const current = () => mounted && getOAuthSession() === oauth;
    const controller = new AbortController();
    let failures = 0;
    let retryAt: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleRetry = () => {
      clearTimeout(timer);
      if (!current() || retryAt === undefined || document.visibilityState === "hidden" || navigator.onLine === false) return;
      const remaining = retryAt - Date.now();
      if (remaining > 0) {
        timer = setTimeout(scheduleRetry, Math.min(remaining, 2_147_483_647));
      } else {
        retryAt = undefined;
        void run();
      }
    };
    const prepare = async () => {
      const { checkAccountSpaceMigration, migrateAccountSpace } = await import("@/lib/accountSpaceMigration");
      if (!current()) return;
      setProgress(undefined);
      setError(undefined);
      const check = await checkAccountSpaceMigration(oauth, controller.signal);
      if (!current()) return;
      if (check.state === "ready") {
        // The public marker belongs to the account; this browser profile may still have offline drafts.
        const { browserDraftsToImport } = await import("@/lib/articles/articleDraftStorage");
        const ids = await browserDraftsToImport(viewer);
        if (!current()) return;
        if (ids.length) {
          setProgress("Moving browser article drafts…");
          const { importBrowserArticleDrafts } = await import("@/lib/articles/browserArticleDraftImport");
          await importBrowserArticleDrafts({ session: oauth, viewerDid: viewer, signal: controller.signal }, ids, label => {
            if (current()) setProgress(label);
          });
        }
      }
      if (check.state === "pending") {
        setProgress("Preparing your personal Space…");
        await migrateAccountSpace(oauth, check.publicCollections, controller.signal, label => {
          if (current()) setProgress(label);
        }, async () => {
          const runtime = await loadPDSReadStateSync(oauth);
          controller.signal.throwIfAborted();
          release ??= runtime.retain();
          await runtime.prepareWorkspace(phase => { if (current()) setProgress(historyStage[phase]); }, true);
        });
      }
      if (current()) {
        verifiedSessions.set(oauth, revision);
        setReady(true);
      }
    };
    const run = async () => {
      try {
        await prepare();
      } catch (failure) {
        if (!current()) return;
        const messages = await import("@/lib/pdsReadStateMessages").catch(() => undefined);
        if (!current()) return;
        const recovery = messages?.readStateRecoveryDelay(failure, failures++);
        const fallback = failure instanceof Error ? failure.message : "Your account data could not be verified. Retry setup or sign in again.";
        const message = messages?.readStateErrorMessage(failure) ?? fallback;
        let connectUrl: string | undefined;
        if (failure instanceof Error && "reconnectScheduling" in failure && failure.reconnectScheduling === true) {
          const url = new URL(getSkejEnvironment().connectUrl);
          url.searchParams.set("accountDid", viewer);
          connectUrl = url.href;
        }
        setError({ connectUrl, message: recovery ? `${message} Setup will retry automatically.` : message, waitForServer: recovery?.waitForServer });
        if (recovery) {
          retryAt = Date.now() + recovery.delay;
          scheduleRetry();
        }
      }
    };
    void run();
    window.addEventListener("online", scheduleRetry);
    document.addEventListener("visibilitychange", scheduleRetry);
    return () => {
      mounted = false;
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("online", scheduleRetry);
      document.removeEventListener("visibilitychange", scheduleRetry);
      release?.();
    };
  }, [attempt, getOAuthSession, oauth, ready, revision, viewer]);
  if (ready) return children;
  const unavailable = !oauth || oauth.did !== viewer;
  if (!progress && !error && !unavailable) return <WorkspaceLoading />;
  return <MigrationScreen progress={progress} connectUrl={error?.connectUrl} error={unavailable ? "Your sign-in could not be restored. Sign in again to continue." : error?.message}
    retry={unavailable || error?.waitForServer ? undefined : () => { setProgress(undefined); setError(undefined); setAttempt(value => value + 1); }} />;
}
