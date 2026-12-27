import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { LandingEventTicketCard } from "@/components/Landing/LandingEventTicketCard";
import { LandingForgeFolioCard } from "@/components/Landing/LandingForgeFolioCard";
import { LandingMultiColumnCard } from "@/components/Landing/LandingMultiColumnCard";
import { LandingPublicationFolioCard } from "@/components/Landing/LandingPublicationFolioCard";
import { LandingReaderPreviewCard } from "@/components/Landing/LandingReaderPreviewCard";
import { floatingGlassClasses } from "@/components/shared/floatingChromeStyles";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const surfaceCards: ReadonlyArray<{
  title: string;
  kicker: string;
  description: string;
  preview: ReactNode;
  wide?: boolean;
}> = [
  {
    title: "Publications & Read Later",
    kicker: "Leaflet · pckt · Offprint · RSS · L@tr Link",
    description:
      "Read publications together in folders and lists, track unread counts, and save links to read or archive later.",
    preview: <LandingReaderPreviewCard />,
  },
  {
    title: "Themed Publication Cards",
    kicker: "Leaflet · pckt · Offprint",
    description:
      "Articles carry each publication’s own colors, clean excerpts, and quick save controls right inside your timeline.",
    preview: <LandingPublicationFolioCard />,
  },
  {
    title: "Social, Events & Live Streams",
    kicker: "Bluesky · Streamplace",
    description:
      "Follow conversations, messages, and notifications alongside interactive event tickets and live broadcasts.",
    preview: <LandingEventTicketCard />,
  },
  {
    title: "Rich Tangled Embeds",
    kicker: "Tangled",
    description:
      "See Tangled repositories, branches, language breakdowns, and recent commits natively inside your social timeline.",
    preview: <LandingForgeFolioCard />,
  },
  {
    title: "Multi-Column & Saved Layouts",
    kicker: "Saved Layouts",
    description:
      "Arrange publications, social feeds, read-later queues, and writing tools side by side, then save layouts to switch setups in a click.",
    preview: <LandingMultiColumnCard />,
    wide: true,
  },
];

export default function Home() {
  return (
    <main className="landing-surface min-h-[calc(100svh-var(--environment-banner-height,0px))] bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 pb-16 pt-3 sm:px-6 lg:px-8">
        <header
          className={cn(
            floatingGlassClasses,
            "sticky top-3 z-20 flex items-center justify-between gap-3 px-4 py-3 sm:px-5",
          )}
        >
          <Link href="/" className="flex min-w-0 items-center gap-2.5">
            <Image
              unoptimized
              src="/icons/social-wire-icon-light-192.png"
              alt=""
              width={32}
              height={32}
              priority
              className="size-8 shrink-0 rounded-lg dark:hidden"
            />
            <Image
              unoptimized
              src="/icons/social-wire-icon-dark-192.png"
              alt=""
              width={32}
              height={32}
              priority
              className="hidden size-8 shrink-0 rounded-lg dark:block"
            />
            <span className="truncate text-[15px] font-bold tracking-[-0.02em] text-foreground">
              The Social Wire
            </span>
          </Link>
          <Link
            href="/login"
            className={buttonVariants({
              variant: "default",
              size: "sm",
            })}
          >
            Sign In
          </Link>
        </header>

        <section className="flex flex-col items-start justify-between gap-6 pt-4 sm:flex-row sm:items-end sm:pt-8">
          <div className="max-w-2xl">
            <h1 className="text-balance text-4xl font-extrabold leading-[1.06] tracking-[-0.035em] text-foreground sm:text-5xl">
              One calm app for everything you follow{" "}
              <span className="text-[var(--purple-foreground)]">
                across the Atmosphere.
              </span>
            </h1>
            <p className="mt-4 max-w-xl text-base leading-7 text-muted-foreground sm:text-lg">
              Read publications from Leaflet, pckt, Offprint, and RSS alongside
              Bluesky, Tangled, L@tr Link, and Streamplace — all in one clean
              workspace.
            </p>
          </div>

          <div className="shrink-0">
            <Link
              href="/login"
              className={buttonVariants({
                variant: "default",
                size: "lg",
                className: "h-11 px-5",
              })}
            >
              Sign In
              <ArrowRight data-icon="inline-end" />
            </Link>
          </div>
        </section>

        <section
          aria-label="What You Can Do"
          className="grid gap-4 md:grid-cols-2"
        >
          {surfaceCards.map((card) => (
            <article
              key={card.title}
              className={cn(
                "flex flex-col justify-between gap-4 rounded-3xl border border-border/80 bg-muted/55 p-4 shadow-[var(--soft-elevation)] sm:p-5",
                card.wide && "md:col-span-2",
              )}
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-base font-bold tracking-[-0.015em] text-foreground">
                    {card.title}
                  </h2>
                  <span className="text-xs font-semibold text-[var(--purple-foreground)]">
                    {card.kicker}
                  </span>
                </div>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {card.description}
                </p>
              </div>
              {card.preview}
            </article>
          ))}
        </section>

        <section>
          <div className="composer-folio flex flex-col gap-4 rounded-3xl p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <div className="min-w-0 max-w-2xl">
              <h2 className="text-lg font-bold tracking-[-0.02em] text-foreground sm:text-xl">
                Your library travels with you across the Atmosphere.
              </h2>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                Subscriptions, folders, reading lists, and saved links stay
                synced across Web, iPhone, iPad, and Mac.
              </p>
            </div>
            <Link
              href="/login"
              className={buttonVariants({
                variant: "default",
                size: "default",
                className: "shrink-0 self-start sm:self-center",
              })}
            >
              Sign In
              <ArrowRight data-icon="inline-end" />
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
