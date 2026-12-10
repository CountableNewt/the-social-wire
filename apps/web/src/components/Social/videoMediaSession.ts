// The most recently played video owns hardware controls until another one plays.
let owner: HTMLVideoElement | undefined;

export function bindVideoMediaSession(
  video: HTMLVideoElement,
  title: string,
  author?: string,
) {
  const session = navigator.mediaSession;
  if (!session) return () => {};
  owner = video;
  if (typeof MediaMetadata !== "undefined")
    session.metadata = new MediaMetadata({ title, artist: author });
  const seek = (seconds: number) => {
    if (Number.isFinite(video.duration))
      video.currentTime = Math.max(0, Math.min(video.duration, seconds));
  };
  const actions: Partial<
    Record<MediaSessionAction, MediaSessionActionHandler>
  > = {
    play: () => {
      void video.play().catch(() => {});
    },
    pause: () => video.pause(),
    seekbackward: (event) => seek(video.currentTime - (event.seekOffset ?? 10)),
    seekforward: (event) => seek(video.currentTime + (event.seekOffset ?? 10)),
    seekto: (event) => {
      if (event.seekTime !== undefined) seek(event.seekTime);
    },
  };
  const supported: MediaSessionAction[] = [];
  for (const action of Object.keys(actions) as MediaSessionAction[]) {
    try {
      session.setActionHandler(action, actions[action]!);
      supported.push(action);
    } catch {
      /* Media Session actions vary by browser. */
    }
  }
  return () => {
    if (owner !== video) return;
    owner = undefined;
    for (const action of supported) session.setActionHandler(action, null);
    session.metadata = null;
  };
}
