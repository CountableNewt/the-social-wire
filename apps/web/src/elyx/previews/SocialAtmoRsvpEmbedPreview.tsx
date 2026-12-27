import { AtmoRsvpTicket } from "../../components/Social/AtmoRsvpTicket";
import type { AtmoRsvpEmbedMetadata } from "../../lib/atmoRsvpEmbedClient";
import { PreviewFrame } from "../PreviewFrame";

const start = Date.UTC(2027, 2, 12, 18);
const minute = 60_000;
const clock = { upcoming: start - 1440 * minute, live: start + 35 * minute, ended: start + 120 * minute };

export function SocialAtmoRsvpEmbedPreview({
  scenario = "upcoming", response = "going", accent = "indigo",
  title = "Open Social Night: Building for the Open Web", width = 440, signedOut = false,
}: {
  scenario?: "upcoming" | "live" | "ended";
  response?: "going" | "interested" | "none";
  accent?: "indigo" | "pink" | "teal" | "rose" | "orange";
  title?: string; width?: number; signedOut?: boolean;
}) {
  const data: AtmoRsvpEmbedMetadata = {
    eventUri: "at://did:web:example.org/community.lexicon.calendar.event/open-night",
    eventCid: "preview", name: title, accentColor: accent, mode: "hybrid",
    startsAt: new Date(start).toISOString(), endsAt: new Date(start + 90 * minute).toISOString(),
    watchUrl: "https://live.example.org/open-night",
    viewer: signedOut || response === "none" ? undefined : { status: response, rkey: "preview" },
    followedAttendees: signedOut ? [] : ["Ari", "Jo", "Finn"].map(displayName => ({
      did: `did:web:${displayName.toLowerCase()}.example.org`, displayName, status: "going",
    })),
  };
  return <PreviewFrame width={width}>
    <AtmoRsvpTicket data={data} href="https://example.org/open-night" now={clock[scenario]} disabled={signedOut} />
  </PreviewFrame>;
}
