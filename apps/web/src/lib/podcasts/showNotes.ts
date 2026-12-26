import { decodeHtmlEntities } from "@/lib/decodeHtmlEntities";
import { sanitizeHTMLWithLinks } from "@/lib/sanitize";

// Text-only feeds can carry HTML entities through multiple XML escapes.
// Decode spaces alone before the article sanitizer escapes plain text.
function normalizeNoteSpaces(value: string): string {
  return value.replace(/\u00a0|&(?:amp;)*(?:nbsp|#0*160|#x0*a0);/gi, " ");
}

export function formatPodcastNotes(description: string, duration?: number): string {
  return linkPodcastTimecodes(sanitizeHTMLWithLinks(normalizeNoteSpaces(description)), duration);
}

export function podcastNotesExcerpt(description: string): string {
  const text = normalizeNoteSpaces(description).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<[^>]*>/g, " ");
  try { return decodeHtmlEntities(text).replace(/\s+/g, " ").trim(); }
  catch { return text.replace(/\s+/g, " ").trim(); }
}

export function parsePodcastTimecode(text: string, duration?: number): number | null {
  const match = /^(?:(\d{1,3}):)?(\d{1,4}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const hours = match[1] === undefined ? 0 : Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (seconds >= 60 || (match[1] !== undefined && minutes >= 60)) return null;
  const total = hours * 3600 + minutes * 60 + seconds;
  return duration !== undefined && Number.isFinite(duration) && duration > 0 && total > duration ? null : total;
}

function anchorTimecode(anchor: HTMLAnchorElement, duration?: number): number | null {
  const labelTime = parsePodcastTimecode(anchor.textContent ?? "", duration);
  if (labelTime === null) return null;
  const href = anchor.getAttribute("href") ?? "";
  if (href.startsWith("#") && parsePodcastTimecode(href.slice(1), duration) === labelTime) return labelTime;
  try {
    const url = new URL(href, "https://podcast.invalid/");
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const fragment = url.hash.slice(1).replace(/^t=/, "");
    const candidate = url.searchParams.get("t") ?? url.searchParams.get("start") ?? url.searchParams.get("time") ?? fragment;
    const time = /^\d+(?:s)?$/.test(candidate) ? Number(candidate.replace(/s$/, "")) : parsePodcastTimecode(candidate, duration);
    return time === labelTime ? labelTime : null;
  } catch { return null; }
}

/** Keep a single timecode inline. Group consecutive timestamp lines without
 * flattening links, emphasis, or the other paragraphs around the list. */
function groupTimestampLines(paragraph: HTMLParagraphElement) {
  if (!paragraph.querySelector("br") || !paragraph.querySelector("button[data-podcast-timecode]")) return;
  const lines: ChildNode[][] = [[]];
  for (const node of paragraph.childNodes) {
    if (node.nodeName === "BR") lines.push([]);
    else lines[lines.length - 1].push(node);
  }
  const starts = lines.map(line => line.find(node => node.textContent?.trim()));
  const timed = starts.map(node => node?.nodeName === "BUTTON");
  if (!timed.some((value, index) => value && timed[index + 1])) return;

  const output = document.createDocumentFragment();
  let block: HTMLElement | undefined;
  lines.forEach((line, index) => {
    const grouped = timed[index] && (timed[index - 1] || timed[index + 1]);
    const tag = grouped ? "ol" : "p";
    if (block?.localName !== tag) {
      block = document.createElement(tag);
      if (grouped) block.dataset.podcastTimestamps = "";
      output.append(block);
    } else if (!grouped) block.append(document.createElement("br"));

    if (grouped) {
      const row = document.createElement("li");
      const button = starts[index]!;
      const label = document.createElement("span");
      label.append(...line.slice(line.indexOf(button) + 1));
      row.append(button, label);
      block.append(row);
    } else block.append(...line);
  });
  paragraph.replaceWith(output);
}

/** Transforms already-sanitized notes. Only text nodes and recognized time links are replaced. */
export function linkPodcastTimecodes(safeHTML: string, duration?: number): string {
  if (typeof document === "undefined") return safeHTML;
  const container = document.createElement("div");
  container.innerHTML = safeHTML;
  const makeButton = (label: string, time: number) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.dataset.podcastTimecode = String(time);
    button.setAttribute("aria-label", `Seek to ${label}`);
    button.className = "cursor-pointer rounded-md bg-primary/10 px-1.5 font-medium text-primary tabular-nums hover:bg-primary/20 focus-visible:outline-2 focus-visible:outline-ring";
    return button;
  };
  container.querySelectorAll("a").forEach(anchor => {
    const time = anchorTimecode(anchor, duration);
    if (time !== null) anchor.replaceWith(makeButton(anchor.textContent ?? "", time));
  });
  const walker = document.createTreeWalker(container, 4);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!node.parentElement?.closest("a, button, script, style, code, pre")) nodes.push(node);
  }
  for (const node of nodes) {
    const fragment = document.createDocumentFragment();
    let offset = 0;
    const pattern = /(?<![\w:./-])(?:\d{1,3}:)?\d{1,4}:\d{2}(?![\w:./-])/g;
    for (const match of node.data.matchAll(pattern)) {
      const time = parsePodcastTimecode(match[0], duration);
      if (time === null) continue;
      fragment.append(document.createTextNode(node.data.slice(offset, match.index)), makeButton(match[0], time));
      offset = match.index + match[0].length;
    }
    if (offset) { fragment.append(document.createTextNode(node.data.slice(offset))); node.replaceWith(fragment); }
  }
  container.querySelectorAll("p").forEach(groupTimestampLines);
  return container.innerHTML;
}
