import { afterEach, expect, spyOn, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { useForgeEmbed } from "@/hooks/useForgeEmbed";

const OWNER_DID = "did:plc:qy5pluw2bsuq2x6albsgkvx3";
const REPO_URI = "at://did:plc:akmh2xiv3o33rhjl6v3iyn6n/org.tangled.repo.manifest/self";

let restore: (() => void) | undefined;
afterEach(() => {
  cleanup();
  restore?.();
  restore = undefined;
});

test("shows the repo card before a slow knot answers, then adds languages", async () => {
  const knot = Promise.withResolvers<Response>();
  const repo = {
    uri: REPO_URI,
    knot: "knot1.tangled.sh",
    defaultBranch: "main",
    value: { declaration: { name: "atdeploy", owner: OWNER_DID } },
  };
  const respond = async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input));
    if (pathname.endsWith("listLanguages")) return knot.promise;
    if (pathname.endsWith("listRepos")) return Response.json({ items: [repo] });
    if (pathname.endsWith("getRepo")) return Response.json(repo);
    if (pathname.endsWith("getProfile")) return Response.json({ did: OWNER_DID, handle: "samclemente.me" });
    return Response.json({ total: 1, items: [] });
  };
  const spy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(respond, { preconnect: globalThis.fetch.preconnect }) as typeof fetch,
  );
  restore = () => spy.mockRestore();

  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => useForgeEmbed(`https://tangled.org/${OWNER_DID}/atdeploy`, true),
    { wrapper },
  );

  await waitFor(() => expect(result.current.data).toMatchObject({ name: "atdeploy", languages: [] }));

  await act(async () => {
    knot.resolve(Response.json({ totalSize: 10, languages: [{ name: "Rust", size: 10 }] }));
  });
  await waitFor(() =>
    expect(result.current.data).toMatchObject({
      name: "atdeploy",
      languages: [{ name: "Rust", percentage: 100 }],
    }),
  );
  client.clear();
});
