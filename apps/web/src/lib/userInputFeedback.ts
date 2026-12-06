export const USER_INPUT_BOARD_URL =
  "https://userinput.app/s/did:plc:qy5pluw2bsuq2x6albsgkvx3/3mrzw42so4j2h?lang=en";
export const USER_INPUT_BOARD_API_URL =
  "https://userinput.app/api/board/did:plc:qy5pluw2bsuq2x6albsgkvx3/3mrzw42so4j2h";
export const USER_INPUT_BOARD_URI =
  "at://did:plc:qy5pluw2bsuq2x6albsgkvx3/app.userinput.space/3mrzw42so4j2h";

export const USER_INPUT_DISCUSSION_COLLECTION = "app.userinput.discussion";
export const USER_INPUT_UPVOTE_COLLECTION = "app.userinput.upvote";

export const USER_INPUT_OAUTH_SCOPE = "repo:app.userinput.discussion?action=create";
export const USER_INPUT_UPVOTE_OAUTH_SCOPE = "repo:app.userinput.upvote?action=create&action=update";
export const USER_INPUT_BLOB_OAUTH_SCOPE = "blob:image/*";
export const MAX_USER_INPUT_PHOTOS = 4;

export interface UserInputTag {
  label: string;
  value: string;
}

export interface UserInputStrongRef {
  uri: string;
  cid: string;
}

export interface UserInputBoardReference extends UserInputStrongRef {
  tags: UserInputTag[];
}

interface UserInputBoardResponse {
  board?: {
    uri?: unknown;
    cid?: unknown;
    value?: {
      tags?: unknown;
    };
  };
}

type UserInputFetch = (input: string, init?: RequestInit) => Promise<Response>;

export async function fetchUserInputBoardReference(
  fetcher: UserInputFetch = fetch
): Promise<UserInputBoardReference> {
  const response = await fetcher(USER_INPUT_BOARD_API_URL, {
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(
      "The feedback board is unavailable right now. Try again shortly."
    );
  }

  const payload = (await response.json()) as UserInputBoardResponse;
  const uri = payload.board?.uri;
  const cid = payload.board?.cid;
  if (uri !== USER_INPUT_BOARD_URI || typeof cid !== "string" || !cid) {
    throw new Error("The feedback board returned an invalid response.");
  }

  const rawTags = payload.board?.value?.tags;
  const tags = Array.isArray(rawTags)
    ? rawTags.flatMap((tag) => {
        if (!tag || typeof tag !== "object") return [];
        const label = "label" in tag ? tag.label : undefined;
        const value = "value" in tag ? tag.value : undefined;
        return typeof label === "string" && typeof value === "string"
          ? [{ label, value }]
          : [];
      })
    : [];

  return { uri, cid, tags };
}

export function userInputDiscussionUrl(uri: string): string | null {
  const match = /^at:\/\/([^/]+)\/app\.userinput\.discussion\/([^/]+)$/.exec(
    uri
  );
  if (!match) return null;
  return `https://userinput.app/d/${encodeURIComponent(match[1])}/${encodeURIComponent(match[2])}?lang=en`;
}
