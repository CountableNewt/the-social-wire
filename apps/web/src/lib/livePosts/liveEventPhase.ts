export function liveEventPhase(event: { startsAt?: string; endsAt?: string; endedAt?: string }, now = Date.now()): "current" | "upcoming" | "past" {
  if (event.endedAt) return "past";
  const start = event.startsAt ? Date.parse(event.startsAt) : undefined, end = event.endsAt ? Date.parse(event.endsAt) : undefined;
  if (end !== undefined && Number.isFinite(end) && end <= now) return "past";
  if (start !== undefined && Number.isFinite(start) && start > now) return "upcoming";
  if (start !== undefined && Number.isFinite(start) && end === undefined) return "past";
  return "current";
}
