import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { nativeOAuthMetadata } from "./vercel-config";

const template = JSON.parse(readFileSync(new URL("../apps/web/public/ios-client-metadata.json", import.meta.url), "utf8"));
const [publicDirectory] = process.argv.slice(2);
if (!publicDirectory) throw new Error("Provide the Web public output directory.");

for (const { host, path } of nativeOAuthMetadata) {
  const origin = `https://${host}`;
  const metadata = {
    ...template,
    client_id: `${origin}/ios-client-metadata.json`,
    client_uri: origin,
    redirect_uris: [`${host.split(".").reverse().join(".")}:/oauth/callback`],
  };
  const output = join(publicDirectory, path);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(metadata, null, 2) + "\n");
}
