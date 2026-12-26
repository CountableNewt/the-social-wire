import type { CSSProperties } from "react";
import { Check, Star } from "lucide-react";

const CORNER_CUT = "10px";
const PERFORATION_CUT = "7px";
const STUB_WIDTH = 78;

const cut = (at: string, radius: string) =>
  `radial-gradient(circle ${radius} at ${at}, transparent ${radius}, #000 calc(${radius} + 0.5px))`;

const ticketMask = [
  cut("0 0", CORNER_CUT),
  cut("100% 0", CORNER_CUT),
  cut("0 100%", CORNER_CUT),
  cut("100% 100%", CORNER_CUT),
  cut(`${STUB_WIDTH + 1}px 0`, PERFORATION_CUT),
  cut(`${STUB_WIDTH + 1}px 100%`, PERFORATION_CUT),
].join(", ");

const ticketStyle: CSSProperties = {
  maskImage: ticketMask,
  WebkitMaskImage: ticketMask,
  maskComposite: "intersect",
  WebkitMaskComposite: "source-in",
  backgroundImage:
    "linear-gradient(120deg, oklch(0.42 0.22 308) 0%, oklch(0.54 0.24 315) 55%, oklch(0.64 0.20 328) 100%)",
};

export function LandingEventTicketCard() {
  return (
    <div
      aria-hidden="true"
      className="my-auto"
      style={{
        filter:
          "drop-shadow(0 8px 14px color-mix(in oklab, var(--primary) 30%, transparent))",
      }}
    >
      <div className="relative flex text-white" style={ticketStyle}>
        <div
          className="flex flex-none flex-col items-center justify-center gap-1.5 bg-black/15 py-3"
          style={{ width: STUB_WIDTH }}
        >
          <div className="w-[52px] overflow-hidden rounded-[10px] bg-white text-center text-zinc-900 shadow-md">
            <div
              className="py-[2px] text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-white"
              style={{ backgroundColor: "oklch(0.45 0.23 312)" }}
            >
              Dec
            </div>
            <div className="pt-0.5 text-xl font-extrabold leading-tight">28</div>
            <div className="pb-1 text-[8.5px] font-bold uppercase tracking-[0.08em] text-zinc-500">
              Mon
            </div>
          </div>
          <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold">
            7:00 PM
          </span>
        </div>

        <div className="w-0 self-stretch border-l-2 border-dashed border-white/50" />

        <div className="flex min-w-0 flex-1 flex-col gap-1.5 px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.08em]">
            <span
              className="inline-flex flex-none items-center rounded-full bg-white px-2 py-0.5"
              style={{ color: "oklch(0.45 0.23 312)" }}
            >
              Upcoming
            </span>
            <span className="truncate opacity-95">Streamplace</span>
          </div>
          <p className="line-clamp-1 text-sm font-bold leading-snug">
            Design &amp; Coffee Live
          </p>
          <p className="truncate text-xs opacity-90">
            Bluesky &middot; 8 people you follow going
          </p>
          <div className="mt-1 flex gap-1.5">
            <span
              className="flex flex-1 items-center justify-center gap-1 rounded-full bg-white py-1.5 text-xs font-semibold shadow-sm"
              style={{ color: "oklch(0.45 0.23 312)" }}
            >
              <Check className="size-3.5" strokeWidth={2.75} />
              Going
            </span>
            <span className="flex flex-1 items-center justify-center gap-1 rounded-full bg-black/15 py-1.5 text-xs font-semibold text-white ring-1 ring-inset ring-white/70">
              <Star className="size-3.5" />
              Interested
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
