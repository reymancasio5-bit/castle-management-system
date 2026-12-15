import { test } from "node:test";
import assert from "node:assert/strict";
import { calculate } from "./formula";

test("formulas resolve column values, precedence, negative signs and nested aggregation", () => {
  const values: Record<string, string> = { Hours: "3.5", "Hourly rate": "20", Cost: "100", Units: "4" };
  const evaluate = (expr: string) => calculate(expr, name => values[name]);
  assert.equal(evaluate("=SUM({Hours}*{Hourly rate}, {Cost}) / {Units}"), "42.5");
  assert.equal(evaluate("1+3*-(2+4)"), "-17");
  assert.equal(evaluate("round(average(max(5, 8),min(12,3),5),2)"), "5.33");
  assert.equal(evaluate("{Missing} + 1"), "#REF!");
  assert.equal(evaluate("{Cost}/0"), "#DIV/0!");
});

test("formula parser rejects unknown functions, excessive nesting, and executable expressions", () => {
  assert.equal(calculate("Function(1)", () => ""), "#NAME?");
  assert.equal(calculate("1; alert(1)", () => ""), "#ERROR!");
  assert.equal(calculate("-".repeat(1000) + "1", () => ""), "#LIMIT!");
  assert.equal(calculate("{Mixed}", () => "4 + 5"), "#VALUE!");
});
