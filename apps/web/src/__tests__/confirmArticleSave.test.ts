import { expect, it } from "bun:test";
import { confirmArticleSave } from "@/lib/confirmArticleSave";
import type { MergedLatrSave } from "@/lib/pdsClient";

const subject = "https://example.test/article";

it("finishes before a delayed write response when the bookmark is already active", async () => {
  const write = new Promise<void>(() => {});
  await confirmArticleSave(write, {
    getBySubject: async () => ({ subjectUri: subject, state: "unread" } as MergedLatrSave),
  }, subject, 0);
});

it("preserves the write error for archived or unrelated results", async () => {
  for (const row of [{ subjectUri: subject, state: "archived" }, { subjectUri: "other", state: "unread" }]) {
    await expect(confirmArticleSave(Promise.reject(new Error("denied")), {
      getBySubject: async () => row as MergedLatrSave,
    }, subject)).rejects.toThrow("denied");
  }
});
