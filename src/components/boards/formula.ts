// A tiny arithmetic grammar. Cell contents are resolved as numbers only.
export function calculate(expression: string, lookup: (name: string) => string | undefined): string {
  const input = expression.trim().replace(/^=/, "");
  if (!input) return "";
  if (input.length > 4000) return "#LIMIT!";
  let pos = 0;
  const consume = (s: string) => {
    while (/\s/.test(input.charAt(pos))) ++pos;
    if (!input.startsWith(s, pos)) return false;
    pos += s.length;
    return true;
  };
  function atom(depth: number): number {
    if (depth > 50) throw Error("#LIMIT!");
    if (consume("-")) return -atom(depth + 1);
    if (consume("+")) return atom(depth + 1);
    if (consume("(")) {
      const value = sum(depth + 1);
      if (!consume(")")) throw Error("#ERROR!");
      return value;
    }
    if (consume("{")) {
      const end = input.indexOf("}", pos);
      if (end === -1) throw Error("#ERROR!");
      const text = lookup(input.slice(pos, end).trim());
      if (text === undefined) throw Error("#REF!");
      if (!Number.isFinite(Number(text))) throw Error("#VALUE!");
      pos = end + 1;
      return Number(text);
    }
    const number = input.slice(pos).match(/^(?:\d+(?:\.\d*)?|\.\d+)/)?.[0];
    if (number) {
      pos += number.length;
      return Number(number);
    }
    const name = input.slice(pos).match(/^[a-z]+/i)?.[0];
    if (!name) throw Error("#ERROR!");
    pos += name.length;
    if (!consume("(")) throw Error("#ERROR!");
    const args: number[] = [];
    do { args.push(sum(depth + 1)); } while (consume(","));
    if (!consume(")")) throw Error("#ERROR!");
    switch (name.toUpperCase()) {
      case "SUM": return args.reduce((a, b) => a + b);
      case "AVERAGE": return args.reduce((a, b) => a + b) / args.length;
      case "MIN": return Math.min(...args);
      case "MAX": return Math.max(...args);
      case "ROUND": {
        const digits = args[1] ?? 0;
        if (args.length > 2 || !Number.isInteger(digits) || Math.abs(digits) > 12) throw Error("#VALUE!");
        const scale = 10 ** digits;
        return Math.round(args[0] * scale) / scale;
      }
      default: throw Error("#NAME?");
    }
  }
  function product(depth: number): number {
    let value = atom(depth);
    for (;;) {
      if (consume("*")) value *= atom(depth);
      else if (consume("/")) {
        const divisor = atom(depth);
        if (!divisor) throw Error("#DIV/0!");
        value /= divisor;
      } else return value;
    }
  }
  function sum(depth: number): number {
    let value = product(depth);
    for (;;) {
      if (consume("+")) value += product(depth);
      else if (consume("-")) value -= product(depth);
      else return value;
    }
  }
  try {
    const value = sum(0);
    if (pos !== input.length) return "#ERROR!";
    return Number.isFinite(value) ? String(Number(value.toPrecision(14))) : "#VALUE!";
  } catch (error) {
    return error instanceof Error && error.message.startsWith("#") ? error.message : "#ERROR!";
  }
}
