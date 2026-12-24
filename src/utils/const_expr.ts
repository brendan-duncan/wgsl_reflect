/**
 * Small static evaluator for module-scope constant expressions.
 *
 * Deliberately limited: it resolves expressions built from literals, other
 * module-scope constants, casts, and simple arithmetic, which is enough for
 * things like `@workgroup_size(N * 2)` or a loop bound of `COUNT`. It is not a
 * general const evaluator -- use WgslExec for that.
 */

import * as AST from "../wgsl_ast.js";

/// Evaluate an expression to a number, if it's built only from literals and
/// the given module-scope constants. Returns null if it can't be resolved.
export function constExprValue(
  expr: AST.Expression | null,
  consts: Pick<Map<string, number>, "get">
): number | null {
  if (!expr) {
    return null;
  }
  if (expr instanceof AST.LiteralExpr) {
    return literalValue(expr);
  }
  if (expr instanceof AST.ConstExpr) {
    return consts.get(expr.name) ?? constExprValue(expr.initializer, consts);
  }
  if (expr instanceof AST.VariableExpr) {
    if (expr.postfix) {
      return null;
    }
    return consts.get(expr.name) ?? null;
  }
  if (expr instanceof AST.CreateExpr) {
    // `i32(4)` / `u32(N)` -- a cast around a constant.
    const args = expr.args ?? [];
    const value = args.length === 1 ? constExprValue(args[0], consts) : null;
    if (value === null) return null;
    if (expr.type?.name === "i32") return value | 0;
    if (expr.type?.name === "u32") return value >>> 0;
    return value;
  }
  if (expr instanceof AST.CallExpr) {
    const args = expr.args.map(arg => constExprValue(arg, consts));
    if (args.includes(null)) return null;
    switch (expr.name) {
      case "min": return Math.min(...args);
      case "max": return Math.max(...args);
      case "clamp": return Math.max(args[1], Math.min(args[0], args[2]));
      case "select": return args[2] ? args[1] : args[0];
      case "abs": return Math.abs(args[0]);
    }
  }
  if (expr instanceof AST.UnaryOperator) {
    const v = constExprValue(expr.right, consts);
    if (v === null) {
      return null;
    }
    switch (expr.operator) {
      case "-": return -v;
      case "+": return v;
      case "~": return ~v;
      case "!": return Number(!v);
      default: return null;
    }
  }
  if (expr instanceof AST.BinaryOperator) {
    const a = constExprValue(expr.left, consts);
    const b = constExprValue(expr.right, consts);
    if (a === null || b === null) {
      return null;
    }
    switch (expr.operator) {
      case "+": return a + b;
      case "-": return a - b;
      case "*": return a * b;
      case "/": return b === 0 ? null : Number.isInteger(a) && Number.isInteger(b) ? Math.trunc(a / b) : a / b;
      case "%": return b === 0 ? null : a % b;
      case "<<": return a << b;
      case ">>": return a >= 0 ? a >>> b : a >> b;
      case "&": return a & b;
      case "|": return a | b;
      case "^": return a ^ b;
      case "==": return Number(a === b);
      case "!=": return Number(a !== b);
      case "<": return Number(a < b);
      case "<=": return Number(a <= b);
      case ">": return Number(a > b);
      case ">=": return Number(a >= b);
      default: return null;
    }
  }
  return null;
}

/// The numeric value of a literal expression, or null if it isn't a scalar.
export function literalValue(expr: AST.LiteralExpr): number | null {
  const data = expr.value as unknown as { data?: ArrayLike<number>; value?: number };
  if (data?.data && data.data.length > 0) {
    return Number(data.data[0]);
  }
  if (typeof data?.value === "number") {
    return data.value;
  }
  return null;
}

// Resolve initializer dependencies once in declaration order where possible.
// Both the interpreter and reflection need constants before their first use.
export function orderedConstants(nodes: AST.Node[]): (AST.Const | AST.Override)[] {
  const pending = new Map<string, AST.Const | AST.Override>();
  const ordered: (AST.Const | AST.Override)[] = [];
  for (const n of nodes) {
    if (n instanceof AST.Const || n instanceof AST.Override) pending.set(n.name, n);
  }
  function visit(n: AST.Const | AST.Override) {
    pending.delete(n.name);
    n.value?.search(expr => {
      if (expr instanceof AST.VariableExpr || expr instanceof AST.ConstExpr) {
        const dependency = pending.get(expr.name);
        if (dependency) visit(dependency);
      }
    });
    ordered.push(n);
  }
  for (const n of pending.values()) visit(n);
  return ordered;
}

export function moduleConstants(nodes: AST.Node[], values = new Map<string, number>()) {
  for (const n of orderedConstants(nodes)) {
    const value = constExprValue(n.value, values);
    if (value !== null) values.set(n.name, value);
  }
  return values;
}

export function attributeNumber(attr: AST.Attribute, index: number,
    consts: Pick<Map<string, number>, "get">): number | null {
  const expr = attr.expressions?.[index];
  if (expr) return constExprValue(expr, consts);
  const raw = Array.isArray(attr.value) ? attr.value[index] : index === 0 ? attr.value : null;
  if (raw == null) return null;
  const n = Number(raw.replace(/[iu]$/, ""));
  return Number.isFinite(n) ? n : consts.get(raw) ?? null;
}

// Reflection uses override defaults. Dispatch supplies the pipeline values.
export function workgroupSizeOf(fn: AST.Function, consts: Pick<Map<string, number>, "get">):
    [number, number, number] | null {
  const attr = fn.attributes?.find(a => a.name === "workgroup_size");
  if (!attr) return null;
  const dim = (i: number) => attributeNumber(attr, i, consts) ?? 1;
  return [dim(0), dim(1), dim(2)];
}
