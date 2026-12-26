import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { JSDOM } from "jsdom"

const styles = readFileSync(new URL("../app/accentGlow.css", import.meta.url), "utf8")
const document = new JSDOM().window.document

test("accent surface selectors distinguish active controls from neutral ones", () => {
  const selector = styles.match(/@layer utilities\s*\{\s*([^{}]+)\{/u)?.[1]
  if (!selector) throw new Error("Missing accent surface selectors")
  const button = document.createElement("button")
  for (const utility of ["bg-primary/10", "bg-primary/70", "ring-primary/60", "bg-[var(--purple-surface)]"]) {
    button.className = utility
    expect(button.matches(selector)).toBe(true)
  }
  button.className = "bg-accent text-primary-foreground data-active:bg-[var(--purple-surface)]"
  expect(button.matches(selector)).toBe(false)
  button.setAttribute("data-active", "")
  expect(button.matches(selector)).toBe(true)
})
