import assert from "node:assert/strict";
import test from "node:test";
import { createSeed } from "../../lib/seed";
import { dailyAssignments, registerOrder, workloadByMember } from "./register-data";

test("daily counts follow local creation dates and page over gaps without losing work", () => {
  const { tasks } = createSeed(new Date(2026, 11, 31, 23, 45));
  const old = { ...tasks[0], createdAt: new Date(2026, 4, 7, 9).toISOString() };
  const first = { ...tasks[1], createdAt: new Date(2026, 11, 25, 0, 15).toISOString() };
  const records = [...tasks, old, first];
  const latest = dailyAssignments(records, 0);
  assert.equal(latest.days.length, 7);
  assert.equal(latest.days[0].date, "2026-12-25");
  assert.equal(latest.days[0].total, 1);
  assert.equal(latest.days[6].date, "2026-12-31");
  assert.equal(latest.days[6].total, 3);
  assert.equal(latest.days[6].people?.get("e4"), 1);
  assert.equal(latest.hasEarlier, true);
  const previous = dailyAssignments(records, 1);
  assert.equal(previous.days[6].date, "2026-05-07");
  assert.equal(previous.hasEarlier, false);
  assert.equal(dailyAssignments([first], 1).index, 0);
});

test("open tasks come first, and a submission counts as open until approved", () => {
  const { tasks } = createSeed();
  const done = { ...tasks[0], status: "Done" as const };
  const review = { ...tasks[0], status: "In Review" as const };
  const records = [done, review, tasks[1]].sort(registerOrder);
  assert.equal(records.at(-1)?.status, "Done");
  assert.deepEqual(workloadByMember(records).get("e3"), { total: 2, done: 1 });
});
