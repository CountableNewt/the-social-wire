import { postEditHistory } from "@/lib/blueskyPostEditing";

export function SocialPostEditHistory({ record }: { record: unknown }) {
  const history = postEditHistory(record);
  if (!history) return null;
  return <details className="text-xs text-muted-foreground" onClick={event => event.stopPropagation()}>
    <summary className="w-fit cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-ring">Edited · View Original Text</summary>
    <p className="mt-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{history.originalText}</p>
  </details>;
}
