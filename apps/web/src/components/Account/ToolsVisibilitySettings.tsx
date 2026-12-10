import { useId } from "react";
import { Switch } from "@/components/ui/switch";
import type { useFeedDisplayPreferences } from "@/hooks/useFeedDisplayPreferences";
import { availableSidebarTools } from "@/lib/sidebarTools";

type Props = Pick<ReturnType<typeof useFeedDisplayPreferences>,
  "preferences" | "isPending" | "setToolsSectionVisible" | "setToolVisible"
>;

export function ToolsVisibilitySettings({ preferences, isPending, setToolsSectionVisible, setToolVisible }: Props) {
  const id = useId();
  return <fieldset className="mt-4 border-t pt-4">
    <legend className="sr-only">Tools</legend>
    <div className="flex min-h-12 items-center justify-between gap-3">
      <label htmlFor={id} className="text-sm font-medium">Show Tools Section</label>
      <Switch id={id} checked={preferences.showToolsSection} disabled={isPending} onCheckedChange={visible => setToolsSectionVisible(visible)} />
    </div>
    <div className="ml-1 flex flex-col border-l pl-4">
      {availableSidebarTools().map(tool => <div key={tool.id} className="flex min-h-11 items-center justify-between gap-3">
        <label htmlFor={id + tool.id} className="text-sm"><span className="sr-only">Show</span>{" "}{tool.title}</label>
        <Switch id={id + tool.id} checked={!preferences.hiddenTools.includes(tool.id)}
          disabled={isPending || !preferences.showToolsSection} onCheckedChange={visible => setToolVisible(tool.id, visible)} />
      </div>)}
    </div>
  </fieldset>;
}
