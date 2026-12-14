import type { useFeedDisplayPreferences } from "@/hooks/useFeedDisplayPreferences";
import { availableSidebarTools } from "@/lib/sidebarTools";
import { FeedDisplayGroup } from "./FeedDisplayGroup";

type Props = Pick<ReturnType<typeof useFeedDisplayPreferences>,
  "preferences" | "isPending" | "setToolsSectionVisible" | "setToolVisible"
>;

export function ToolsVisibilitySettings({ preferences, isPending, setToolsSectionVisible, setToolVisible }: Props) {
  return <FeedDisplayGroup label="Tools" visible={preferences.showToolsSection}
    disabled={isPending} onChange={setToolsSectionVisible}
    rows={availableSidebarTools().map(tool => ({
      label: tool.title,
      visible: !preferences.hiddenTools.includes(tool.id),
      onChange: visible => setToolVisible(tool.id, visible),
    }))} />;
}
