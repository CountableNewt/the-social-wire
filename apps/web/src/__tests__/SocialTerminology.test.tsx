import { afterEach, expect, it, spyOn } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as Auth from "@/hooks/useAuth";
import { SocialTerminologyProvider, useSocialTerminology } from "@/hooks/useSocialTerminology";
import { SocialTerminologySettings } from "@/components/Account/SocialTerminologySettings";
import { SocialRelationshipBadge } from "@/components/Social/SocialRelationshipBadge";
import { socialTerminology, socialTerms } from "@/lib/socialTerminology";

const first = "did:plc:terms1";
const second = "did:plc:terms2";
const key = (did: string) => `the-social-wire.social-terminology.v1:${did}`;
afterEach(() => {
  cleanup();
  for (const did of [first, second]) window.localStorage.removeItem(key(did));
});

function Preview() {
  const terms = useSocialTerminology();
  return <p>{terms.post} {terms.follower} {terms.mutual}</p>;
}

function App() {
  return <SocialTerminologyProvider>
    <SocialTerminologySettings />
    <Preview />
    <SocialRelationshipBadge actor={{ did: "did:plc:author", viewer: { following: "out", followedBy: "in" } }} viewerDid={first} />
  </SocialTerminologyProvider>;
}

it("updates independent labels and the badge immediately, persisting by viewer", () => {
  let did = first;
  const auth = spyOn(Auth, "useAuth").mockImplementation(() => ({ session: { did } }) as ReturnType<typeof Auth.useAuth>);
  try {
    window.localStorage.setItem(key(first), "{");
    const view = render(<App />);
    expect(screen.getByText("Post Follower Mutual")).toBeTruthy();
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio.closest("label")?.classList.contains("relative")).toBe(true);
    }
    const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
    choose("Poasts");
    choose("oomfs");
    choose("moots");
    expect(screen.getByText("Poast oomf moot")).toBeTruthy();
    expect(screen.getByText("moots", { selector: "span" })).toBeTruthy();
    choose("Skeets");
    expect(screen.getByText("1 Skeet · 2 oomfs · 3 moots")).toBeTruthy();
    did = second;
    view.rerender(<App />);
    expect(screen.getByText("Post Follower Mutual")).toBeTruthy();
    view.unmount();
    did = first;
    render(<App />);
    expect(screen.getByText("Skeet oomf moot")).toBeTruthy();
  } finally { auth.mockRestore(); }
});

it("validates each choice separately and preserves casing", () => {
  expect(socialTerms(socialTerminology({ post: "Poast", follower: "Oomf", mutual: "moot" }))).toEqual({
    post: "Poast", posts: "Poasts", follower: "Follower", followers: "Followers", mutual: "moot", mutuals: "moots",
  });
});
