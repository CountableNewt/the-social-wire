"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { euroskyTopicOfPostRecord, socialTopicHref } from "@/lib/euroskyTopics/topicTag";

const TOPIC_CHIP_CLASSES =
  "inline-flex max-w-full min-w-0 items-center rounded-2xl border social-attribution-chip px-2 py-0.5 text-xs font-semibold leading-snug [--action-hue:195] [--action-light-fill:0.955_0.045] [--action-dark-fill:0.32_0.08]";

/**
 * Displays `› [Topic]` inline after a root post's author using a teal
 * attribution capsule. Replies ignore topic tags.
 */
export function SocialPostTopicBadge({
  record,
  disabled = false,
}: {
  record: { tags?: unknown; reply?: unknown } | null | undefined;
  disabled?: boolean;
}) {
  const topic = euroskyTopicOfPostRecord(record);
  if (!topic) return null;

  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1">
      <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      {disabled ? (
        <span className={TOPIC_CHIP_CLASSES}>
          <span className="truncate">{topic.display}</span>
        </span>
      ) : (
        <Link
          href={socialTopicHref(topic.display)}
          aria-label={`Topic: ${topic.display}`}
          onClick={event => event.stopPropagation()}
          className={`${TOPIC_CHIP_CLASSES} hover:underline focus-visible:outline-2 focus-visible:outline-ring`}
        >
          <span className="truncate">{topic.display}</span>
        </Link>
      )}
    </span>
  );
}
