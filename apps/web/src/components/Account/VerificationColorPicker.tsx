import { Pipette } from "lucide-react";
import { accentLabel, accentSwatches } from "@/lib/accentSwatches";
import { ACCENT_COLOR_PREFERENCES } from "@/lib/appearance";
import { Button } from "@/components/ui/button";

export function VerificationColorPicker({ name, color, disabled, onColor }: {
  name: string;
  color?: string;
  disabled: boolean;
  onColor: (color?: string) => void;
}) {
  const custom = color?.startsWith("#");
  return <fieldset disabled={disabled} className="min-w-0 basis-full">
    <legend className="mb-2 text-xs font-medium">{name === "Bluesky" ? "Bluesky Badge Color" : "Badge Color"}</legend>
    <div className="flex flex-wrap items-center gap-2">
      {ACCENT_COLOR_PREFERENCES.map(accent => {
        const value = accentSwatches[accent];
        const selected = color === value;
        return <button key={accent} type="button" title={accentLabel(accent)}
          aria-label={`${accentLabel(accent)} Badge Color: ${name}`} aria-pressed={selected}
          className="size-7 rounded-full border aria-pressed:ring-2 aria-pressed:ring-current aria-pressed:ring-offset-2 aria-pressed:ring-offset-background focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring disabled:opacity-50"
          style={{ backgroundColor: value, color: value }} onClick={() => onColor(value)} />;
      })}
      <label className="relative grid size-7 place-items-center rounded-full border focus-within:ring-2" title="Custom Color"
        style={{ backgroundColor: custom ? color : undefined }}>
        <Pipette aria-hidden="true" className="size-4 rounded-full bg-background text-foreground" />
        <input type="color" className="absolute inset-0 size-full cursor-pointer opacity-0"
          aria-label={`Badge Color: ${name}`} value={custom ? color : "#000000"}
          onChange={event => onColor(event.currentTarget.value)} />
      </label>
      {color && <Button type="button" variant="ghost" size="sm" aria-label={`Reset Badge Color: ${name}`} onClick={() => onColor()}>Reset</Button>}
    </div>
  </fieldset>;
}
