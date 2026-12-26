"use client";

import { useLayoutEffect, useRef } from "react";
import { editorFacetRanges } from "@/lib/editorFacetRanges";

// Textareas do not expose text nodes to the CSS Highlight API. Mirror the
// glyphs only, leaving the native control in charge of input and selection.
function paintInput(input: HTMLTextAreaElement) {
  const mirror = document.createElement("div");
  mirror.setAttribute("aria-hidden", "true");
  mirror.className = "editor-facet-mirror";
  input.after(mirror);
  const draw = () => {
    const text = input.value;
    const ranges = editorFacetRanges(text);
    input.toggleAttribute("data-facet-ink", ranges.length > 0);
    mirror.replaceChildren();
    if (!ranges.length) return;
    const style = getComputedStyle(input);
    Object.assign(mirror.style, {
      left: input.offsetLeft + input.clientLeft + "px", top: input.offsetTop + input.clientTop + "px",
      width: input.clientWidth + "px", height: input.clientHeight + "px", padding: style.padding,
      font: style.font, lineHeight: style.lineHeight, letterSpacing: style.letterSpacing,
      tabSize: style.tabSize, textAlign: style.textAlign, direction: style.direction,
    });
    let cursor = 0;
    for (const [start, end] of ranges) {
      const span = document.createElement("span");
      span.className = "text-primary";
      span.textContent = text.slice(start, end);
      mirror.append(text.slice(cursor, start), span);
      cursor = end;
    }
    mirror.append(text.slice(cursor) + (text.endsWith("\n") ? "\n" : ""));
    scroll();
  };
  const scroll = () => { mirror.scrollTop = input.scrollTop; mirror.scrollLeft = input.scrollLeft; };
  const resize = new ResizeObserver(draw);
  resize.observe(input);
  input.addEventListener("scroll", scroll);
  draw();
  return () => {
    resize.disconnect();
    input.removeEventListener("scroll", scroll);
    input.removeAttribute("data-facet-ink");
    mirror.remove();
  };
}

export function useEditorFacets(markdown: string, mode: string) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const container = root.current;
    if (!container || mode === "viewer" || typeof ResizeObserver === "undefined") return;
    let clearInput: (() => void) | undefined;
    const highlights = typeof Highlight === "function" ? new Highlight() : undefined;
    const update = () => {
      clearInput?.();
      const input = container.querySelector("textarea");
      clearInput = input && !input.closest('[data-block-kind="code"]') ? paintInput(input) : undefined;
      if (!highlights) return;
      highlights.clear();
      for (const block of container.querySelectorAll('[data-block-content="preview"]')) {
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (node.parentElement?.closest("code, pre, a")) continue;
          for (const [start, end] of editorFacetRanges(node.textContent ?? "")) {
            const range = new Range();
            range.setStart(node, start);
            range.setEnd(node, end);
            highlights.add(range);
          }
        }
      }
    };
    const name = "editor-facets";
    const shared = highlights && (CSS.highlights.get(name) ?? new Highlight());
    if (shared) CSS.highlights.set(name, shared);
    const refresh = () => {
      highlights?.forEach(range => shared?.delete(range));
      update();
      highlights?.forEach(range => shared?.add(range));
    };
    refresh();
    // The block editor swaps previews and inputs independently of source changes.
    const observer = new MutationObserver(records => {
      if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(node =>
        node instanceof Element && (node.matches("[data-block-content], textarea") || node.querySelector("textarea"))))) refresh();
    });
    observer.observe(container, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      clearInput?.();
      highlights?.forEach(range => shared?.delete(range));
      if (shared?.size === 0) CSS.highlights.delete(name);
    };
  }, [markdown, mode]);
  return root;
}
