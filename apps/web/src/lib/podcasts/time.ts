/** h:mm:ss or m:ss for player labels. */
export function formatPodcastTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600), minutes = Math.floor((whole % 3600) / 60), rest = whole % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}

/** Parses h:mm:ss, m:ss or plain seconds; null when invalid. */
export function parsePodcastTime(text: string): number | null {
  const value = text.trim();
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value);
  const match = /^(?:(\d{1,3}):)?(\d{1,4}):(\d{2}(?:\.\d+)?)$/.exec(value);
  if (!match) return null;
  const seconds = Number(match[3]);
  if (seconds >= 60 || (match[1] !== undefined && Number(match[2]) >= 60)) return null;
  return (match[1] ? Number(match[1]) * 3600 : 0) + Number(match[2]) * 60 + seconds;
}

export function formatEpisodeDate(publishedAt: string): string {
  const date = new Date(publishedAt);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 1990) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}
