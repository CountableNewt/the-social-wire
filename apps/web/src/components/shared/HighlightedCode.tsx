import { memo, type ReactNode } from "react";
import { Prism } from "prism-react-renderer";

const aliases = new Map(Object.entries({
  "c++": "cpp", cc: "cpp", cxx: "cpp", h: "c", "objective-c": "objectivec",
  mjs: "js", cjs: "js", mts: "ts", cts: "ts", rs: "rust", jsonc: "json",
  svelte: "markup", vue: "markup", golang: "go",
}));

// Render text nodes directly so even CRLFs, trailing blanks and literal HTML survive.
function renderToken(token: string | Prism.Token, index: number): ReactNode {
  if (typeof token === "string") return token;
  const content = Array.isArray(token.content) ? token.content : [token.content];
  const classes = ["token", token.type, token.alias].flat().filter(Boolean).join(" ");
  return <span key={index} className={classes}>{content.map(renderToken)}</span>;
}

function highlight(source: string, language?: string, filename?: string) {
  // Avoid blocking the feed or allocating thousands of spans for huge pastes.
  if (source.length > 32_768) return source;
  const extension = filename?.split(".").pop()?.toLowerCase();
  const hint = extension === "tsx" || extension === "jsx" ? extension : language?.trim().toLowerCase() || extension;
  if (!hint) return source;
  const name = aliases.get(hint) ?? hint;
  if (!Object.hasOwn(Prism.languages, name)) return source;
  const grammar = Prism.languages[name];
  if (!grammar || typeof grammar !== "object") return source;
  try {
    return Prism.tokenize(source, grammar).map(renderToken);
  } catch {
    // Deeply nested input can exceed the grammar's recursion limit.
    return source;
  }
}

export const HighlightedCode = memo(function HighlightedCode({ source, language, filename }: {
  source: string;
  language?: string;
  filename?: string;
}) {
  return <code className="typeset-block-editor text-foreground">{highlight(source, language, filename)}</code>;
});
