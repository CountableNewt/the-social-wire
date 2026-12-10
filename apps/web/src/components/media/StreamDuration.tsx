"use client";
import { useEffect, useState } from "react";

export function StreamDuration({ startedAt }: { startedAt: string }) {
  const [now, setNow] = useState<number>();
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);
  const elapsed = now === undefined ? NaN : Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  if (!Number.isFinite(elapsed)) return null;
  const minutes = Math.floor(elapsed / 60);
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  const duration = minutes >= 60
    ? `${Math.floor(minutes / 60)}:${twoDigits(minutes % 60)}:${twoDigits(elapsed % 60)}`
    : `${minutes}:${twoDigits(elapsed % 60)}`;
  return <time dateTime={`PT${elapsed}S`} className="font-mono text-xs tabular-nums">{duration}</time>;
}
