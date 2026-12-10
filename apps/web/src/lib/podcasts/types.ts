/** `app.thesocialwire.podcast.defs#person` */
export type PodcastPerson = { name: string; role?: string; imageUrl?: string; url?: string };

/** `app.thesocialwire.podcast.defs#show` */
export type PodcastShow = {
  id: string;
  title: string;
  description?: string;
  artworkUrl?: string;
  feedUrl?: string;
  sourceKind: "rss" | "atproto" | "private-rss";
  sourceUri?: string;
  visibility?: "private";
  hosts: PodcastPerson[];
};

export type PodcastChapter = { startSeconds: number; title: string; artworkUrl?: string; url?: string };
export type PodcastTranscriptRef = { url: string; type: string; language?: string };
export type PodcastTranscriptCue = { startSeconds: number; endSeconds?: number; text: string };

/** `app.thesocialwire.podcast.defs#episode` */
export type PodcastEpisode = {
  id: string;
  showId: string;
  title: string;
  description?: string;
  publishedAt: string;
  audioUrl: string;
  audioMimeType?: string;
  durationSeconds?: number;
  artworkUrl?: string;
  showArtworkUrl?: string;
  guid?: string;
  visibility?: "private";
  chapterSourceUrl?: string;
  chapters: PodcastChapter[];
  transcripts: PodcastTranscriptRef[];
};

export type PodcastPage = { show: PodcastShow; episodes: PodcastEpisode[]; shows?: PodcastShow[]; cursor?: string };

export type PodcastDirectoryCandidate = { provider: "podcastindex"; id: string; title: string; description?: string; artworkUrl?: string; feedUrl: string };

/** `app.thesocialwire.podcast.subscription`, stored in the personal Space. */
export type PodcastSubscriptionRecord = {
  $type: "app.thesocialwire.podcast.subscription";
  kind: "public" | "private";
  showId?: string;
  feedUrl: string;
  title: string;
  artworkUrl?: string;
  createdAt: string;
};

/** `app.thesocialwire.podcast.progress`, stored in the personal Space. */
export type PodcastProgressRecord = {
  $type: "app.thesocialwire.podcast.progress";
  episodeId: string;
  showId: string;
  positionMs: number;
  durationMs?: number;
  completed: boolean;
  updatedAt: string;
};

export type PodcastQueueItem = { episodeId: string; showId: string };

/** `app.thesocialwire.podcast.settings/self`, stored in the personal Space. */
export type PodcastSettingsRecord = {
  $type: "app.thesocialwire.podcast.settings";
  playbackRate: number;
  skipSilence: boolean;
  skipForwardSeconds?: number;
  skipBackSeconds?: number;
  queue: PodcastQueueItem[];
  updatedAt: string;
};

/** Subscription plus its Space record key. */
export type PodcastSubscription = PodcastSubscriptionRecord & { rkey: string };

/** `app.thesocialwire.podcast.defs#publicClipView` */
export type PodcastPublicClip = {
  uri: string;
  authorDid: string;
  title: string;
  text?: string;
  showTitle: string;
  episodeTitle: string;
  artworkUrl?: string;
  audioUrl: string;
  audioMimeType: string;
  startMs: number;
  endMs: number;
  postUri?: string;
  createdAt: string;
  transcript: string[];
};
