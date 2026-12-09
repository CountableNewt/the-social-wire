"use client";

import { useContext, useMemo } from "react";
import { postCashtags } from "@/lib/cashtags";
import { SocialFeedViewportBoundary } from "../SocialFeedViewportBoundary";
import { SocialFeedViewportContext } from "../SocialFeedViewportContext";
import { CashtagChartCard } from "./CashtagChartCard";

/** Chart card for a post that mentions cashtags; quotes arrive after the post paints. */
export function SocialPostCashtagCard({ text }: { text: string }) {
  const viewport = useContext(SocialFeedViewportContext);
  const tickers = useMemo(() => postCashtags(text), [text]);
  if (!tickers.length) return null;
  const card = <CashtagChartCard tickers={tickers} />;
  // The card appears after symbol validation, so the boundary owns the height change.
  return viewport ? <SocialFeedViewportBoundary {...viewport}>{card}</SocialFeedViewportBoundary> : card;
}
