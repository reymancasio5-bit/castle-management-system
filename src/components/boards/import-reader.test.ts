import assert from "node:assert/strict";
import test from "node:test";
import { strToU8, zipSync } from "fflate";
import { parseDelimited, readImportFile } from "./import-reader";

test("delimited text retains group rows, spacer rows, quoted delimiters and line breaks", async () => {
  const file = new File(['\uFEFF看板\r\n第一组\r\n标题;状态;说明\r\n"门,锁";完成;"检查 ""钥匙""\r\n地址"\r\n\r\n第二组\r\n标题;状态;说明\r\n空调;;'], "tasks.csv");
  const [sheet] = await readImportFile(file);
  assert.deepEqual(sheet.rows, [
    ["看板"], ["第一组"], ["标题", "状态", "说明"], ["门,锁", "完成", '检查 "钥匙"\n地址'],
    [""], ["第二组"], ["标题", "状态", "说明"], ["空调", "", ""],
  ]);
  assert.throws(() => parseDelimited('Title,Notes\n"abc,def'), /quoted/);
  assert.throws(() => parseDelimited('Title,Notes\n"abc"def,item'), /quotes/);
});

test("CSV decoding supports UTF-16, legacy Chinese encodings, overrides and invalid data", async () => {
  const utf16 = new File([Buffer.from("\uFEFF任务\t团队\n开门\t乙", "utf16le")], "board.csv");
  assert.deepEqual((await readImportFile(utf16))[0].rows[1], ["开门", "乙"]);
  const gbk = new File(["Title,Order\n", new Uint8Array([0xd6,0xd0,0xce,0xc4]), ",001"], "board.csv");
  assert.deepEqual((await readImportFile(gbk))[0].rows[1], ["中文", "001"]);
  await assert.rejects(readImportFile(gbk, "utf-8"), /encoding/);
  const big5 = new File(["Title|Order\n", new Uint8Array([0xa4,0xa4,0xa4,0xe5]), "|0"], "board.csv");
  assert.deepEqual((await readImportFile(big5, "big5"))[0].rows[1], ["中文", "0"]);
  await assert.rejects(readImportFile(new File([new Uint8Array([0x81])], "bad.csv")), /encoding/);
});

// Minimal Open XML workbook built in memory, without storing real board data in fixtures.
function workbook(body: string, styles = '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>') {
  const zip = zipSync({
    "xl/workbook.xml": strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="进度" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/><Relationship Id="rId2" Target="worksheets/sheet2.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>'),
    "xl/styles.xml": strToU8(styles),
    "xl/worksheets/sheet1.xml": strToU8("<worksheet><sheetData>" + body + "</sheetData></worksheet>"),
    "xl/worksheets/sheet2.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>文字</t></is></c></row></sheetData></worksheet>'),
  });
  return new File([new Uint8Array(zip)], "board.xlsx");
}

test("Excel sheets preserve blank positions, Chinese, date-only values and long identifiers", async () => {
  const file = workbook(`
    <row r="1"><c r="A1" t="inlineStr"><is><t>标题</t></is></c></row>
    <row r="3">
      <c r="A3" t="inlineStr"><is><t>清洁</t></is></c>
      <c r="C3" s="1"><v>45292</v></c>
      <c r="D3"><v>999999999999999999</v></c>
      <c r="E3" t="b"><v>0</v></c>
      <c r="F3"><f>1+2</f><v>3</v></c>
    </row>`);
  const sheets = await readImportFile(file);
  assert.deepEqual(sheets.map(s => s.name), ["进度", "Notes"]);
  assert.deepEqual(sheets[0].rows[1], ["", "", "", "", "", ""]);
  assert.deepEqual(sheets[0].rows[2], ["清洁", "", "2024-01-01", "999999999999999999", "false", "3"]);
  assert.deepEqual(sheets[1].rows, [["文字"]]);
});

test("Excel assigns explicit font and solid fill RGBs to the correct sheet and coordinates", async () => {
  const file = workbook(`
    <row r="2"><c r="A2" t="inlineStr" s="1"><is><t>组</t></is></c></row>
    <row r="4"><c r="B4" s="2"><v>1</v></c><c r="AA4" s="3"><v>2</v></c></row>`, `
    <styleSheet>
      <fonts><font><color theme="1"/></font><font><color rgb="ffcc0044"/></font></fonts>
      <fills><fill/><fill><patternFill patternType="solid"><fgColor rgb="22ee55"/></patternFill></fill>
        <fill><patternFill patternType="gray125"><fgColor rgb="111111"/></patternFill></fill></fills>
      <cellStyleXfs><xf fontId="1"/></cellStyleXfs>
      <cellXfs><xf/><xf fontId="1"/><xf fontId="0" fillId="2"/><xf fontId="1" fillId="1"/></cellXfs>
    </styleSheet>`);
  const [board, notes] = await readImportFile(file);
  assert.deepEqual(board.colors?.get("1:0"), {font:"#CC0044"});
  assert.deepEqual(board.colors?.get("3:26"), {font:"#CC0044", fill:"#22EE55"});
  assert.equal(board.colors?.get("3:1"), undefined);
  assert.equal(board.rows[3][1], "1");
  assert.equal(notes.colors, undefined);
});

test("invalid, oversized and extreme sparse files are rejected before import", async () => {
  await assert.rejects(readImportFile(new File(["invalid"], "not.xlsx")), /Excel/);
  await assert.rejects(readImportFile({ name:"huge.csv", size:100000000, arrayBuffer:async () => assert.fail("oversize file was read") }), /MB/);
  await assert.rejects(readImportFile(workbook('<row r="1048576"><c r="XFD1048576"><v>2</v></c></row>')), /large|limit/i);
});
