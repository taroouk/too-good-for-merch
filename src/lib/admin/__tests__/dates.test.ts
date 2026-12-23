// file: src/lib/admin/__tests__/dates.test.ts
import assert from "node:assert/strict";
import { addDays, adminDay, adminDayStart } from "../dates";
import { runSuite } from "../../../testing/test-harness";

export async function runAll() {
  return runSuite("lib/admin/dates", {
    "a moment after midnight in Cairo belongs to the new day, winter (UTC+2) and summer (UTC+3)"() {
      assert.equal(adminDay(new Date("2026-12-21T22:30:00Z")), "2026-12-22");
      assert.equal(adminDay(new Date("2026-12-21T21:30:00Z")), "2026-12-21");
      assert.equal(adminDay(new Date("2026-07-21T21:30:00Z")), "2026-07-22");
    },
    "every day of the year starts on itself, right after the day before, clock changes included"() {
      for (let day = "2026-01-01"; day < "2027-01-01"; day = addDays(day, 1)) {
        const start = adminDayStart(day);
        assert.equal(adminDay(start), day);
        assert.equal(adminDay(new Date(start.getTime() - 1)), addDays(day, -1), day);
      }
    },
  });
}
