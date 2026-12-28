import { cn } from "@/lib/utils";

const FOUR_POINT_STAR = "M12 1L14.1 9.9L23 12L14.1 14.1L12 23L9.9 14.1L1 12L9.9 9.9L12 1Z";

export function SocialShinyHeaderSparkles() {
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 items-center gap-0.5">
      <svg className="shiny-twinkle-a" width="13" height="13" viewBox="0 0 24 24" fill="none">
        <path d={FOUR_POINT_STAR} fill="#38bdf8" />
      </svg>
      <svg className="shiny-twinkle-b mt-1" width="9" height="9" viewBox="0 0 24 24" fill="none">
        <path d={FOUR_POINT_STAR} fill="#fbbf24" />
      </svg>
      <svg className="shiny-twinkle-c -mt-0.5" width="9" height="9" viewBox="0 0 24 24" fill="none">
        <path d={FOUR_POINT_STAR} fill="#c084fc" />
      </svg>
    </span>
  );
}

export function SocialShinyCornerSparkles({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" data-shiny-corner-sparkles="" className={cn("pointer-events-none inline-flex shrink-0 items-center gap-0.5", className)}>
      <svg className="shiny-twinkle-b" width="10" height="10" viewBox="0 0 24 24" fill="none">
        <path d={FOUR_POINT_STAR} fill="#38bdf8" />
      </svg>
      <svg className="shiny-twinkle-c mt-1" width="8" height="8" viewBox="0 0 24 24" fill="none">
        <path d={FOUR_POINT_STAR} fill="#fbbf24" />
      </svg>
    </span>
  );
}
