import test from "node:test";
import assert from "node:assert/strict";
import { parseCsv } from "./csv";

test("CSV keeps quoted commas, escaped quotes, embedded newlines, BOMs and empty cells",() => {
  const csv = parseCsv('\uFEFFTask,Assignee,Description\r\n"Check ""fees"", Q2",,"First\r\nSecond"\r\n');
  assert.deepEqual(csv.headers,["Task","Assignee","Description"]);
  assert.deepEqual(csv.rows,[['Check "fees", Q2',"","First\nSecond"]]);
  assert.throws(() => parseCsv('Name,Person\n"Unclosed,Joey'),/quoted/);
  assert.throws(() => parseCsv('Name,Person\nMissing'),/columns/);
});
