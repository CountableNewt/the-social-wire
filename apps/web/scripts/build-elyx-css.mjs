import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/postcss";
import config from "../postcss.config.mjs";

// Use the PostCSS that the existing plugin depends on, even without hoisting.
const requireFromTailwind = createRequire(import.meta.resolve("@tailwindcss/postcss"));
const postcss = requireFromTailwind("postcss");
const webRoot = new URL("../", import.meta.url);
const source = new URL("src/app/globals.css", webRoot);
const outputDir = new URL("src/elyx/dist/", webRoot);
const output = new URL("globals.css", outputDir);

const { css } = await postcss([
  tailwind({ ...config.plugins["@tailwindcss/postcss"], base: fileURLToPath(webRoot), optimize: { minify: false } }),
]).process(await readFile(source, "utf8"), {
  from: fileURLToPath(source),
  to: fileURLToPath(output),
  map: false,
});

await mkdir(outputDir, { recursive: true });
await writeFile(output, css);
