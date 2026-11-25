import * as Auth from "@/hooks/useAuth";
import * as OAuth from "@/lib/auth";
import { READER_OAUTH_SCOPES } from "@/lib/progressiveOAuthScopes";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import {
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

let oauthScope: string;
const listRecommendations = mock(async () => [] as Array<{
  uri: string;
  cid: string;
  value: {
    $type: "site.standard.graph.recommend";
    document: string;
    createdAt: string;
  };
}>);
const createRecommendation = mock(async () => ({
  uri: "at://did:plc:viewer/site.standard.graph.recommend/3abc",
  cid: "cid-created",
}));
const deleteRecommendation = mock(async () => undefined);

mock.module("@/hooks/usePDSClient", () => ({
  usePDSClient: () => ({
    listStandardSiteRecommendations: listRecommendations,
    createStandardSiteRecommendation: createRecommendation,
    deleteStandardSiteRecommendation: deleteRecommendation,
  }),
}));

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

describe("useStandardSiteRecommendation", () => {
  let restoreAuth: (() => void) | undefined;
  afterEach(() => { restoreAuth?.(); });
  beforeEach(() => {
    oauthScope = "atproto repo:site.standard.graph.recommend?action=create&action=delete";
    const oauth = { did: "did:plc:viewer", getTokenInfo: async () => ({ scope: oauthScope }) } as unknown as OAuthSession;
    const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did: oauth.did }, getOAuthSession: () => oauth } as unknown as ReturnType<typeof Auth.useAuth>);
    restoreAuth = () => auth.mockRestore();
    listRecommendations.mockClear();
    createRecommendation.mockClear();
    deleteRecommendation.mockClear();
    listRecommendations.mockResolvedValue([]);
  });

  it("asks for permission only after Recommend and never writes using the reader-only grant", async () => {
    oauthScope = READER_OAUTH_SCOPES;
    const approve = spyOn(OAuth, "ensureFeatureScopes").mockResolvedValue(undefined);
    try {
      const { useStandardSiteRecommendation } = await import("@/hooks/useStandardSiteRecommendation");
      const { result } = renderHook(() => useStandardSiteRecommendation("at://did:plc:author/site.standard.document/article"), { wrapper });
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(approve).not.toHaveBeenCalled();
      await act(async () => { await expect(result.current.toggleMutation.mutateAsync()).rejects.toThrow(); });
      expect(approve).toHaveBeenCalledWith(expect.objectContaining({ did: "did:plc:viewer" }), "posting");
      expect(createRecommendation).not.toHaveBeenCalled();
    } finally { approve.mockRestore(); }
  });

  it("creates a recommendation for a standard.site document", async () => {
    const { useStandardSiteRecommendation } = await import(
      "@/hooks/useStandardSiteRecommendation"
    );
    const document =
      "at://did:plc:author/site.standard.document/recommendable";
    const { result } = renderHook(
      () => useStandardSiteRecommendation(document),
      { wrapper }
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => result.current.toggleMutation.mutateAsync());
    await waitFor(() =>
      expect(listRecommendations.mock.calls.length).toBeGreaterThanOrEqual(2)
    );

    expect(createRecommendation).toHaveBeenCalledWith(document);
    expect(deleteRecommendation).not.toHaveBeenCalled();
  });

  it("deletes an existing recommendation", async () => {
    const { useStandardSiteRecommendation } = await import(
      "@/hooks/useStandardSiteRecommendation"
    );
    const document =
      "at://did:plc:author/site.standard.document/recommended";
    const recommendationUri =
      "at://did:plc:viewer/site.standard.graph.recommend/3existing";
    listRecommendations.mockResolvedValue([
      {
        uri: recommendationUri,
        cid: "cid-existing",
        value: {
          $type: "site.standard.graph.recommend",
          document,
          createdAt: "2026-07-29T00:00:00.000Z",
        },
      },
    ]);

    const { result } = renderHook(
      () => useStandardSiteRecommendation(document),
      { wrapper }
    );

    await waitFor(() => expect(result.current.recommended).toBe(true));
    await act(async () => result.current.toggleMutation.mutateAsync());
    await waitFor(() =>
      expect(listRecommendations.mock.calls.length).toBeGreaterThanOrEqual(2)
    );

    expect(deleteRecommendation).toHaveBeenCalledWith(recommendationUri);
    expect(createRecommendation).not.toHaveBeenCalled();
  });

  it("does not query or expose Recommend for other collections", async () => {
    const { useStandardSiteRecommendation } = await import(
      "@/hooks/useStandardSiteRecommendation"
    );
    const { result } = renderHook(
      () =>
        useStandardSiteRecommendation(
          "at://did:plc:author/app.bsky.feed.post/not-applicable"
        ),
      { wrapper }
    );

    expect(result.current.applicable).toBe(false);
    expect(listRecommendations).not.toHaveBeenCalled();
  });
});
