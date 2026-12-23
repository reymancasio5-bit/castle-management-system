import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSeed } from "../../lib/seed";
import { defaultOptions, planImport } from "../boards/import-plan";
import { structureSheet } from "../boards/import-structure";
import { simulateReply } from "../operations/assistant-logic";
import { prompts } from "../operations/metrics";
import { MemberOptions } from "./member-options";

for (const accessStatus of ["deactivated", "removed"] as const) {
  test(`${accessStatus} employees stay identifiable on saved assignments but cannot be newly selected`, () => {
    const { employees } = createSeed();
    const [first, second, former] = employees;
    delete first.accessStatus;
    second.accessStatus = "active";
    former.accessStatus = accessStatus;
    const select = (currentId?: string) => renderToStaticMarkup(createElement("select", { defaultValue: currentId },
      createElement(MemberOptions, { people: employees, currentId })));
    const fresh = select();
    assert.ok(fresh.includes(first.name));
    assert.ok(fresh.includes(second.name));
    assert.ok(!fresh.includes(former.name));
    const saved = select(former.id);
    const option = saved.match(/<option[^>]*>[^<]+<\/option>/g)?.find(item => item.includes(former.name));
    assert.ok(option);
    assert.match(option, /disabled/);
    assert.match(option, /selected/);
    assert.match(option, /inactive/);
  });

  test(`${accessStatus} employees remain plain names in imports and cannot receive assistant assignments`, () => {
    const workspace = createSeed();
    const manager = workspace.employees.find(p => p.role === "Manager")!;
    const former = workspace.employees.find(p => p.name === "Joey")!;
    former.accessStatus = accessStatus;
    const sheet = structureSheet([{ name: "Audit", rows: [
      ["Task", "Person", "Members", "Reviewers"], ["Audit", former.email, former.name, former.id],
    ] }], 0);
    const {command} = planImport(sheet, defaultOptions(sheet, "Audit.csv"));
    assert.equal(command.type, "importBoard");
    assert.deepEqual(command.columns.map(column => column.type), ["text", "email", "text", "text"]);
    assert.deepEqual(Object.values(command.rows[0].cells), ["Audit", former.email, former.name, former.id]);
    assert.equal(simulateReply(prompts[2], workspace, manager, manager.role).proposal, undefined);
  });
}
