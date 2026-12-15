import { test } from "node:test";
import assert from "node:assert/strict";
import { createSeed } from "../../lib/seed";
import { boardRows, type BoardColumn } from "./types";
import { displayCustom, packList, readAttachments, readList, readTimer, safeLink } from "./column-values";

const workspace = createSeed();
const people = workspace.employees;
const { tasks, projects } = boardRows(workspace, people[0]);
const row = tasks[0];
const columns = workspace.boards.tasks.columns;
const base = { row, rows: tasks, related: projects, people, viewerId: people[0].id, columns };
const field = (type: string): BoardColumn => ({id: "custom", name: "Custom", type, width: 150});

test("multi-value columns resolve visible employee names and preserve embedded punctuation", () => {
  assert.equal(displayCustom({...base, column: field("people"), value:packList(["e2","e3","missing"])}), "Reyman Casio, Joey");
  const values = ["Smith, Jo", "A/B", "🚩"];
  assert.deepEqual(readList(packList(values)), values);
  assert.equal(packList([]), "");
  assert.equal(displayCustom({...base,column:field("vote"),value:packList(["e1","e2"])}), "2");
});

test("mirror follows linked rows and never resolves outside the related collection", () => {
  const cell = {...base, column: field("mirror"), value: packList(["project", "person"])};
  assert.equal(displayCustom(cell), "Reyman Casio");
  assert.equal(displayCustom({...cell, related: []}), "");
  const link = { ...field("connect"), id: "linked" };
  const changed = { ...row, values: { ...row.values, linked: packList(["p2"]) } };
  assert.equal(displayCustom({...cell, columns:[...columns, link], row:changed, value:packList(["linked","name"])}), "Listing Onboarding");
});

test("formula and completion results respond to row changes", () => {
  const checkbox = { ...field("checkbox"), id: "check", name: "Ready" };
  const data = { ...base, columns:[...columns, checkbox], value:"" };
  const changed = { ...row, values:{...row.values, check:"true", effort:"2.5"} };
  assert.equal(displayCustom({...data, column:field("progress")}), "0%");
  assert.equal(displayCustom({...data, column:field("progress"), row:changed}), "50%");
  assert.equal(displayCustom({...data, column:{...field("formula"),formula:"{Hours} * 10 + {Ready}"}, row:changed}), "26");
});

test("timer totals include active intervals and link displays accept only web addresses", () => {
  assert.equal(readTimer("1000/2500", 4500).text, "00:00:03");
  assert.equal(readTimer("3700000", 10000).text, "01:01:40");
  assert.equal(safeLink("javascript:alert(1)"), undefined);
  assert.equal(safeLink("https://example.com"), "https://example.com/");
  assert.deepEqual(readAttachments("not a file"), []);
});
