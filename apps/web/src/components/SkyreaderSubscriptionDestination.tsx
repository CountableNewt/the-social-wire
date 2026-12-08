import { useId } from "react";
import type { SkyreaderDestination } from "@/lib/skyreaderSubscriptionScope";

export function SkyreaderSubscriptionDestination({ value, onChange }: {
  value: SkyreaderDestination;
  onChange: (value: SkyreaderDestination) => void;
}) {
  const group = useId();
  return (
    <fieldset className="space-y-1.5 text-sm">
      <legend className="font-medium">RSS Subscription Visibility</legend>
      <div className="flex flex-wrap gap-4">
        {(["private", "public"] as const).map(destination => (
          <label key={destination} className="inline-flex items-center gap-1.5">
            <input name={group} type="radio" checked={value === destination} onChange={() => onChange(destination)} />
            {destination === "private" ? "Private" : "Public"}
          </label>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {value === "private" ? "Save in your private Skyreader feed list." : "Anyone can see this subscription on your public AT Protocol repository."}
      </p>
    </fieldset>
  );
}
