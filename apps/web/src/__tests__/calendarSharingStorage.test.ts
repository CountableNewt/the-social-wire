import { afterEach, expect, test } from "bun:test";
import { readCalendarSharing, writeCalendarSharing } from "@/lib/skej/calendarSharingStorage";
const owner = "did:plc:owner", brand = "did:plc:brand", uri = `at://${brand}/at.skej.schedule/one`;
afterEach(() => window.localStorage.clear());
test("pending calendar holds survive reload and stay isolated by operator and target", () => {
 expect(writeCalendarSharing(owner, brand, owner, { [uri]: { status: "failed" } })).toBe(true);
 expect(readCalendarSharing(owner, brand, owner).states).toEqual({ [uri]: { status: "failed" } });
 expect(readCalendarSharing("did:plc:other", brand, owner).states).toEqual({}); expect(readCalendarSharing(owner, owner, brand).states).toEqual({});
 expect(readCalendarSharing(owner, brand, "did:plc:third").states).toEqual({});
 expect(writeCalendarSharing(owner, brand, "did:plc:third", { [uri]: { status: "pending" } })).toBe(true);
 expect(writeCalendarSharing(owner, brand, owner, { [uri]: { status: "shared" } })).toBe(true);
 expect(readCalendarSharing(owner, brand, "did:plc:third").states).toEqual({ [uri]: { status: "pending" } });
 expect(readCalendarSharing(owner, brand, owner).states).toEqual({});
});
test("invalid persisted sharing references cannot become backfill targets", () => {
 window.localStorage.setItem(`the-social-wire.calendar-sharing.v1:${encodeURIComponent(owner)}:${encodeURIComponent(brand)}:${encodeURIComponent(owner)}`, JSON.stringify({ "https://evil.test": { status: "pending" }, [uri]: { status: "invented" } }));
 expect(readCalendarSharing(owner, brand, owner).states).toEqual({});
});
