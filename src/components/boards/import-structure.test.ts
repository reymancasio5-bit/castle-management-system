import assert from "node:assert/strict";
import test from "node:test";
import { structureSheet } from "./import-structure";

const table = (rows: string[][], headerIndex?: number) => structureSheet([{ name: "Sheet", rows }], 0, headerIndex);

test("Monday sections keep group names distinct from fields and realign changed headings", () => {
  const sheet = table([
    ["项目跟进"], [], ["第一组"],
    ["Task", "分组", "工期", "Item ID (auto generated)"],
    ["房源甲", "A", "2027-01-01", "123456789012345"],
    ["", "", "2027-01-01 to 2027-01-09"], [],
    ["第二组"], ["Item ID (auto generated)", "Task", "新字段", "分组"],
    ["500", "房源乙", "你好", "B"],
  ]);
  assert.equal(sheet.source, "Monday");
  assert.equal(sheet.title, "项目跟进");
  assert.equal(sheet.headerIndex, 3);
  assert.equal(sheet.groupIndex, 5);
  assert.equal(sheet.skippedSummaries, 1);
  assert.deepEqual(sheet.rowNumbers, [5, 10]);
  assert.deepEqual(sheet.headers, ["Task", "分组", "工期", "Item ID (auto generated)", "新字段", "Board group"]);
  assert.deepEqual(sheet.rows, [
    ["房源甲", "A", "2027-01-01", "123456789012345", "", "第一组"],
    ["房源乙", "B", "", "500", "你好", "第二组"],
  ]);
});

test("Plaky groups and subitems follow the headers and IDs even when names repeat", () => {
  const sheet = table([
    ["Title", "Item Parent Id", "Group", "Item/Subitem Id", "Custom"],
    ["房间", "", "Now", "01", "a"],
    ["房间", "", "Later", "1", "b"],
    ["Child", "01", "", "3", "c"],
  ]);
  assert.equal(sheet.source, "Plaky");
  assert.equal(sheet.groupIndex, 2);
  assert.equal(sheet.headers.at(-1), "Parent item");
  assert.deepEqual(sheet.rows[2], ["Child", "01", "Now", "3", "c", "房间"]);
  assert.deepEqual([...sheet.parents], [[2,0]]);
  assert.deepEqual(sheet.rowNumbers, [2, 3, 4]);
});

test("importing the board matches companion updates by ID and replies by post ID only on that item", () => {
  const sheets = [
    { name: "Work", rows: [
      ["Project", "Item ID (auto generated)"],
      ["Alpha", "01"], ["Alpha", "1"], ["Other", "2"], ["Duplicate", "2"],
    ] },
    { name: "Posts", rows: [
      ["Work", "Updates"],
      ["Parent Post ID", "User", "Item ID", "Item Name", "Update Content", "Content Type", "Content Type", "Post ID", "Created At"],
      ["10", "Staff", "1", "Alpha", "谢谢", "", "Reply", "11", "2025-01-02"],
      ["", "Admin", "01", "Alpha", "原文", "Update", "", "20", "2025-01-01"],
      ["", "Staff", "1", "Alpha", "Hello", "Update", "", "10", "2025-01-01"],
      ["", "Staff", "2", "Duplicate", "Ambiguous"],
      ["", "Staff", "500", "Other", "Unknown"],
    ] },
  ];
  const sheet = structureSheet(sheets, 0);
  assert.equal(sheet.unmatchedUpdates, 2);
  assert.match(sheet.updates[0][0].body, /Admin.*2025-01-01\n原文/);
  assert.match(sheet.updates[1][0].body, /Hello/);
  assert.match(sheet.updates[1][1].body, /谢谢/);
  assert.equal(sheet.updates[1][1].parentIndex, 0);
  assert.deepEqual(sheet.updates.slice(2), [[], []]);
  const posts = structureSheet(sheets, 1);
  assert.equal(posts.headerIndex, 1);
  assert.equal(posts.rows.length, 5);
  assert.equal(posts.headers[6], "Content Type (2)");
  assert.equal(posts.updates.flat().length, 0);
});

test("manual headers, ragged records and duplicate labels preserve every value and original row number", () => {
  const sheet = table([
    ["Preamble", "Field"], [],
    ["编号", "", "Name", "Name"],
    ["001", "保留", "楼上", "楼下", "extra"], [], ["002"],
    ["003", "", "", ""],
  ], 2);
  assert.equal(sheet.groupIndex, -1);
  assert.deepEqual(sheet.headers, ["编号", "Column 2", "Name", "Name (2)", "Column 5"]);
  assert.deepEqual(sheet.rows[0], ["001", "保留", "楼上", "楼下", "extra"]);
  assert.deepEqual(sheet.rows[2], ["003", "", "", "", ""]);
  assert.deepEqual(sheet.rowNumbers, [4, 6, 7]);
});

test("posts are ordered oldest first with reply indexes resolved after sorting", () => {
  const sheet = structureSheet([
    { name: "Board", rows: [["Name", "Item ID"], ["Task", "1"]] },
    { name: "Updates", rows: [
      ["Post ID", "Item ID", "Parent Post ID", "Created At", "Update Content"],
      ["3", "1", "2", "01/December/2025  01:01:36 PM", "Third"],
      ["2", "1", "", "01/December/2025  12:05:36 PM", "Second"],
      ["1", "1", "", "30/November/2025  10:36:36 PM", "First"],
    ] },
  ], 0);
  assert.deepEqual(sheet.updates[0].map(u => u.body.split("\n").at(-1)), ["First", "Second", "Third"]);
  assert.equal(sheet.updates[0][2].parentIndex, 1);
});

test("nested Monday headings retain child details and carry their parent", () => {
  const sheet = table([
    ["Board"], ["Review"], ["Name", "Subitems", "Status", "Item ID"],
    ["House", "", "New", "42"],
    ["", "Subitems", "Inspector", "Item ID"],
    ["", "Room 1", "H", "43"],
    ["", "Room 2", "L", "44"],
    ["Lot", "", "Ready", "45"],
  ]);
  assert.deepEqual(sheet.rows.map(row => row[0]), ["House", "Room 1", "Room 2", "Lot"]);
  assert.equal(sheet.rows[1][sheet.headers.indexOf("Inspector")], "H");
  assert.equal(sheet.rows[2][sheet.headers.indexOf("Parent item")], "House");
  assert.deepEqual([...sheet.parents], [[1,0],[2,0]]);
  assert.equal(sheet.rows[3][sheet.headers.indexOf("Status")], "Ready");
});

test("ambiguous Plaky relationships retain their source columns without guessing a family or group", () => {
  const sheet = table([
    ["Title","Item/Subitem ID","Item Parent ID","Group"],
    ["Duplicate","D","","First"], ["Other","D","","Second"], ["Unclear","C","D"],
    ["Absent","A","missing"], ["Self","B","B"], ["Cycle A","X","Y"], ["Cycle B","Y","X"],
    ["Valid Parent","P","","List"], ["Valid Child","F","P"], ["Grandchild","G","F"],
    ["Duplicate Child","H","P"], ["Another Child","H","P"], ["Different Group","I","P","Other"],
  ]);
  assert.deepEqual([...sheet.parents],[[8,7]]);
  assert.equal(sheet.rows[2][sheet.groupIndex],"");
  assert.equal(sheet.rows[3][2],"missing");
  assert.equal(sheet.rows[8][sheet.groupIndex],"List");
  assert.equal(sheet.rows[12][sheet.groupIndex],"Other");
  assert.equal(sheet.rows[12][sheet.headers.indexOf("Parent item")],"Valid Parent");
  const conflicting = table([
    ["Title","Item/Subitem ID","Item Parent ID","Item Parent ID"],
    ["One","1"],["Two","2"],["Both","3","1","2"],
  ]);
  assert.equal(conflicting.parents.size,0);
});

test("plain single-column and unnamed rows are data, not headers or footers", () => {
  assert.deepEqual(table([[], ["任务"], ["甲"], ["乙"]]).rows, [["甲"], ["乙"]]);
  assert.deepEqual(table([["Task", "Date"], ["A", ""], ["", "2026-02-01"]]).rowNumbers, [2, 3]);
  assert.throws(() => table([[], []]), /empty/i);
  assert.throws(() => table([["heading"]]), /data/i);
});

test("grouped exports can use entirely custom labels with new fields in later sections", () => {
  const sheet = table([
    ["Exhibits"], ["East"], ["Artwork", "Wing"], ["Jade", "L1"],
    ["West"], ["Prize", "Artwork", "Medium"], ["Gold", "Valley", "Oil"],
  ]);
  assert.deepEqual(sheet.headers, ["Artwork", "Wing", "Prize", "Medium", "Board group"]);
  assert.deepEqual(sheet.rows, [["Jade", "L1", "", "", "East"], ["Valley", "", "Gold", "Oil", "West"]]);
});
