export function SocialPhotoPositions({ index, total, onSelect }: {
  index: number;
  total: number;
  onSelect: (index: number) => void;
}) {
  return <div className="flex min-w-0 flex-wrap items-center justify-center" role="group" aria-label="Choose Photo">
    {Array.from({ length: total }, (_, position) => <button
      key={position} type="button" aria-label={`Show Photo ${position + 1}`} aria-pressed={index === position}
      className="flex h-6 items-center justify-center rounded-full px-1 focus-visible:outline-2 focus-visible:outline-ring"
      onClick={event => { event.stopPropagation(); onSelect(position); }}>
      <span aria-hidden="true" className={`h-1 rounded-full ${position === index ? "w-4 bg-foreground" : "w-2 bg-muted-foreground/50"}`} />
    </button>)}
  </div>;
}
