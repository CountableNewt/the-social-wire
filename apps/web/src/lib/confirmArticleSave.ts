import type { LatrBookmarksClient } from "./latrBookmarks";

// A gateway response can lag behind the bookmark write. Only a read from
// the same viewer's gateway can confirm it independently of the optimistic row.
export async function confirmArticleSave(
  write: Promise<void>,
  bookmarks: Pick<LatrBookmarksClient, "getBySubject">,
  subject: string,
  delayMs = 2000,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), delayMs);
  });
  const confirmed = async () => {
    const row = await bookmarks.getBySubject(subject).catch(() => undefined);
    return row?.subjectUri === subject && row.state !== "archived";
  };
  const written = write.then(() => true);
  try {
    if (await Promise.race([written, slow])) return;
    if (await Promise.race([written, confirmed()])) return;
    await written;
  } catch (error) {
    if (!(await confirmed())) throw error;
  } finally {
    clearTimeout(timer);
  }
}
