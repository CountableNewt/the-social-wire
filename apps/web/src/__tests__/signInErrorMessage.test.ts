import { expect, test } from "bun:test";
import { OAuthClient } from "@atproto/oauth-client-browser";
import { signInErrorMessage } from "@/lib/signInErrorMessage";

const clientId = "https://thesocialwire.app/oauth-client-metadata.json";
const unavailable = /^Sign-in is temporarily unavailable/;

// Drive the real SDK so an upgrade that rewords these errors fails here.
async function metadataError(response: Response): Promise<unknown> {
  try {
    await OAuthClient.fetchMetadata({ clientId, fetch: async () => response });
  } catch (error) { return error; }
  throw new Error("Expected metadata loading to fail");
}

test("explains an outage when client metadata cannot be loaded", async () => {
  expect(signInErrorMessage(await metadataError(new Response("down", { status: 500 })), "fallback")).toMatch(unavailable);
  expect(signInErrorMessage(await metadataError(new Response("<html>", { headers: { "content-type": "text/html" } })), "fallback")).toMatch(unavailable);
  expect(signInErrorMessage(new Error("OAuth client load timed out after 1ms"), "fallback")).toMatch(unavailable);
});

test("keeps handle errors and uses the fallback for unknown failures", () => {
  expect(signInErrorMessage(new Error("Failed to resolve identity: nobody.example"), "fallback")).toBe("Failed to resolve identity: nobody.example");
  expect(signInErrorMessage("nope", "fallback")).toBe("fallback");
});
