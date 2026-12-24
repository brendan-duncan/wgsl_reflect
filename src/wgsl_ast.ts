import { float16ToFloat32, float32ToFloat16 } from "./utils/float.js";
import { WgslExec } from "./wgsl_exec.js";
import { TypeInfo, PointerInfo, TemplateInfo, ArrayInfo, StructInfo, SubgroupMatrixInfo } from "./reflect/info.js";
import { ExecContext } from "./exec/exec_context.js";
import { ExecInterface } from "./exec/exec_interface.js";
import { setTexturePixel, getTexturePixel } from "./utils/texture_sample.js";
import { TextureFormatInfo } from "./utils/texture_format_info.js";
import { Comment } from "./wgsl_scanner.js";

/**
 * @class Node
 * @category AST
 * Base class for AST nodes parsed from a WGSL shader.
 */
export class Node {
  static _id = 0;

  id: number;
  line: number;
  /// Character offset of the first character of this node in the source, or -1
  /// if unknown. Only nodes the parser explicitly spans (statements, global
  /// declarations) carry offsets; expression nodes generally do not.
  start: number;
  /// Character offset one past the last character of this node, or -1.
  end: number;
  /// Comments directly before this node, with no blank line between them and
  /// the node. For a declaration, this includes comments between its
  /// attributes and the declaration itself. Null if there are none.
  leadingComments: Comment[] | null;
  /// Comments that start on the same line this node ends on, or null.
  trailingComments: Comment[] | null;

  constructor() {
    this.id = Node._id++;
    this.line = 0;
    this.start = -1;
    this.end = -1;
    this.leadingComments = null;
    this.trailingComments = null;
  }

  /// True if this node has a valid source character range.
  get hasSpan(): boolean {
    return this.start >= 0 && this.end >= this.start;
  }

  get isAstNode(): boolean {
    return true;
  }

  get astNodeType(): string {
    return "";
  }

  search(callback: (node: Node) => void): void {
    callback(this);
  }

  searchBlock(block: Node[] | null, callback: (node: Node) => void): void {
    if (block) {
      callback(_BlockStart.instance);
      for (const node of block) {
        if (node instanceof Array) {
          this.searchBlock(node as Node[], callback);
        } else {
          node.search(callback);
        }
      }
      callback(_BlockEnd.instance);
    }
  }

  constEvaluate(context: WgslExec, type?: Type[]): Data | null {
    throw new Error("Cannot evaluate node");
  }

  constEvaluateString(context: WgslExec): string {
    return this.constEvaluate(context)?.toString() ?? "";
  }
}

// For internal use only
export class _BlockStart extends Node {
  static readonly instance = new _BlockStart();
}

// For internal use only
export class _BlockEnd extends Node {
  static readonly instance = new _BlockEnd();
}

const BuiltinFunctionNames = new Set([
  "all",
  "any",
  "select",
  "arrayLength",
  "abs",
  "acos",
  "acosh",
  "asin",
  "asinh",
  "atan",
  "atanh",
  "atan2",
  "ceil",
  "clamp",
  "cos",
  "cosh",
  "countLeadingZeros",
  "countOneBits",
  "countTrailingZeros",
  "cross",
  "degrees",
  "determinant",
  "distance",
  "dot",
  "dot4U8Packed",
  "dot4I8Packed",
  "exp",
  "exp2",
  "extractBits",
  "faceForward",
  "firstLeadingBit",
  "firstTrailingBit",
  "floor",
  "fma",
  "fract",
  "frexp",
  "insertBits",
  "inverseSqrt",
  "ldexp",
  "length",
  "log",
  "log2",
  "max",
  "min",
  "mix",
  "modf",
  "normalize",
  "pow",
  "quantizeToF16",
  "radians",
  "reflect",
  "refract",
  "reverseBits",
  "round",
  "saturate",
  "sign",
  "sin",
  "sinh",
  "smoothstep",
  "sqrt",
  "step",
  "tan",
  "tanh",
  "transpose",
  "trunc",
  "dpdx",
  "dpdxCoarse",
  "dpdxFine",
  "dpdy",
  "dpdyCoarse",
  "dpdyFine",
  "fwidth",
  "fwidthCoarse",
  "fwidthFine",
  "textureDimensions",
  "textureGather",
  "textureGatherCompare",
  "textureLoad",
  "textureNumLayers",
  "textureNumLevels",
  "textureNumSamples",
  "textureSample",
  "textureSampleBias",
  "textureSampleCompare",
  "textureSampleCompareLevel",
  "textureSampleGrad",
  "textureSampleLevel",
  "textureSampleBaseClampToEdge",
  "textureStore",
  "atomicLoad",
  "atomicStore",
  "atomicAdd",
  "atomicSub",
  "atomicMax",
  "atomicMin",
  "atomicAnd",
  "atomicOr",
  "atomicXor",
  "atomicExchange",
  "atomicCompareExchangeWeak",
  "atomicStoreMin",
  "atomicStoreMax",
  "bufferView",
  "bufferArrayView",
  "bufferLength",
  "getResource",
  "hasResource",
  "inputAttachmentLoad",
  "subgroupMatrixLoad",
  "subgroupMatrixStore",
  "subgroupMatrixMultiply",
  "subgroupMatrixMultiplyAccumulate",
  "subgroupMatrixScalarAdd",
  "subgroupMatrixScalarSubtract",
  "subgroupMatrixScalarMultiply",
  "pack4x8snorm",
  "pack4x8unorm",
  "pack4xI8",
  "pack4xU8",
  "pack4x8Clamp",
  "pack4xU8Clamp",
  "pack2x16snorm",
  "pack2x16unorm",
  "pack2x16float",
  "unpack4x8snorm",
  "unpack4x8unorm",
  "unpack4xI8",
  "unpack4xU8",
  "unpack2x16snorm",
  "unpack2x16unorm",
  "unpack2x16float",
  "storageBarrier",
  "textureBarrier",
  "workgroupBarrier",
  "workgroupUniformLoad",
  "subgroupAdd",
  "subgroupExclusiveAdd",
  "subgroupInclusiveAdd",
  "subgroupAll",
  "subgroupAnd",
  "subgroupAny",
  "subgroupBallot",
  "subgroupBroadcast",
  "subgroupBroadcastFirst",
  "subgroupElect",
  "subgroupMax",
  "subgroupMin",
  "subgroupMul",
  "subgroupExclusiveMul",
  "subgroupInclusiveMul",
  "subgroupOr",
  "subgroupShuffle",
  "subgroupShuffleDown",
  "subgroupShuffleUp",
  "subgroupShuffleXor",
  "subgroupXor",
  "quadBroadcast",
  "quadSwapDiagonal",
  "quadSwapX",
  "quadSwapY",
]);

/**
 * @class Statement
 * @extends Node
 * @category AST
 */
export class Statement extends Node {
}

/**
 * @class Function
 * @extends Statement
 * @category AST
 */
export class Function extends Statement {
  name: string;
  args: Argument[];
  returnType: Type | null;
  body: Statement[];
  attributes: Attribute[] | null;
  startLine: number;
  endLine: number;
  calls: Set<Function> = new Set();

  constructor(
    name: string,
    args: Argument[],
    returnType: Type | null,
    body: Statement[],
    startLine: number,
    endLine: number
  ) {
    super();
    this.name = name;
    this.args = args;
    this.returnType = returnType;
    this.body = body;
    this.startLine = startLine;
    this.endLine = endLine;
  }

  get astNodeType(): string {
    return "function";
  }

  search(callback: (node: Node) => void): void {
    if (this.attributes) {
      for (const attr of this.attributes) {
        callback(attr);
      }
    }
    callback(this);
    for (const arg of this.args) {
      callback(arg);
    }
    this.searchBlock(this.body, callback);
  }
}

/**
 * @class StaticAssert
 * @extends Statement
 * @category AST
 */
export class StaticAssert extends Statement {
  expression: Expression;

  constructor(expression: Expression) {
    super();
    this.expression = expression;
  }

  get astNodeType(): string {
    return "staticAssert";
  }

  search(callback: (node: Node) => void): void {
    this.expression.search(callback);
  }
}

/**
 * @class While
 * @extends Statement
 * @category AST
 */
export class While extends Statement {
  condition: Expression;
  body: Statement[];

  constructor(condition: Expression, body: Statement[]) {
    super();
    this.condition = condition;
    this.body = body;
  }

  get astNodeType(): string {
    return "while";
  }

  search(callback: (node: Node) => void): void {
    this.condition.search(callback);
    this.searchBlock(this.body, callback);
  }
}

/**
 * @class Continuing
 * @extends Statement
 * @category AST
 */
export class Continuing extends Statement {
  body: Statement[];
  loopId: number;

  constructor(body: Statement[], loopId: number) {
    super();
    this.body = body;
    this.loopId = loopId;
  }

  get astNodeType(): string {
    return "continuing";
  }

  search(callback: (node: Node) => void): void {
    this.searchBlock(this.body, callback);
  }
}

/**
 * @class For
 * @extends Statement
 * @category AST
 */
export class For extends Statement {
  init: Statement | null;
  condition: Expression | null;
  increment: Statement | null;
  body: Statement[];

  constructor(
    init: Statement | null,
    condition: Expression | null,
    increment: Statement | null,
    body: Statement[]
  ) {
    super();
    this.init = init;
    this.condition = condition;
    this.increment = increment;
    this.body = body;
  }

  get astNodeType(): string {
    return "for";
  }

  search(callback: (node: Node) => void): void {
    callback(_BlockStart.instance);
    this.init?.search(callback);
    this.condition?.search(callback);
    this.increment?.search(callback);
    this.searchBlock(this.body, callback);
    callback(_BlockEnd.instance);
  }
}

/**
 * @class Var
 * @extends Statement
 * @category AST
 */
export class Var extends Statement {
  name: string;
  type: Type | null;
  storage: string | null;
  access: string | null;
  value: Expression | null;
  attributes: Attribute[] | null = null;

  constructor(
    name: string,
    type: Type | null,
    storage: string | null,
    access: string | null,
    value: Expression | null
  ) {
    super();
    this.name = name;
    this.type = type;
    this.storage = storage;
    this.access = access;
    this.value = value;
  }

  get astNodeType(): string {
    return "var";
  }

  search(callback: (node: Node) => void): void {
    this.value?.search(callback);
    callback(this);
  }
}

/**
 * @class Override
 * @extends Statement
 * @category AST
 */
export class Override extends Statement {
  name: string;
  type: Type | null;
  value: Expression | null;
  attributes: Attribute[] | null = null;

  constructor(name: string, type: Type | null, value: Expression | null) {
    super();
    this.name = name;
    this.type = type;
    this.value = value;
  }

  get astNodeType(): string {
    return "override";
  }

  search(callback: (node: Node) => void): void {
    this.value?.search(callback);
  }
}

/**
 * @class Let
 * @extends Statement
 * @category AST
 */
export class Let extends Statement {
  name: string;
  type: Type | null;
  storage: string | null;
  access: string | null;
  value: Expression | null;
  attributes: Attribute[] | null = null;

  constructor(
    name: string,
    type: Type | null,
    storage: string | null,
    access: string | null,
    value: Expression | null
  ) {
    super();
    this.name = name;
    this.type = type;
    this.storage = storage;
    this.access = access;
    this.value = value;
  }

  get astNodeType(): string {
    return "let";
  }

  search(callback: (node: Node) => void): void {
    this.value?.search(callback);
    callback(this);
  }
}

/**
 * @class Const
 * @extends Statement
 * @category AST
 */
export class Const extends Statement {
  name: string;
  type: Type | null;
  storage: string | null;
  access: string | null;
  value: Expression;
  attributes: Attribute[] | null = null;

  constructor(
    name: string,
    type: Type | null,
    storage: string | null,
    access: string | null,
    value: Expression
  ) {
    super();
    this.name = name;
    this.type = type;
    this.storage = storage;
    this.access = access;
    this.value = value;
  }

  get astNodeType(): string {
    return "const";
  }

  constEvaluate(context: WgslExec, type?: Type[]): Data | null {
    return this.value.constEvaluate(context, type);
  }

  search(callback: (node: Node) => void): void {
    this.value?.search(callback);
    callback(this);
  }
}

export enum IncrementOperator {
  increment = "++",
  decrement = "--",
}

export namespace IncrementOperator {
  export function parse(val: string): IncrementOperator {
    const key = val as keyof typeof IncrementOperator;
    if (key === "parse") throw new Error("Invalid value for IncrementOperator");
    return IncrementOperator[key];
  }
}

/**
 * @class Increment
 * @extends Statement
 * @category AST
 */
export class Increment extends Statement {
  operator: IncrementOperator;
  variable: Expression;

  constructor(operator: IncrementOperator, variable: Expression) {
    super();
    this.operator = operator;
    this.variable = variable;
  }

  get astNodeType(): string {
    return "increment";
  }

  search(callback: (node: Node) => void): void {
    this.variable?.search(callback);
  }
}

export enum AssignOperator {
  assign = "=",
  addAssign = "+=",
  subtractAssign = "-=",
  multiplyAssign = "*=",
  divideAssign = "/=",
  moduloAssign = "%=",
  andAssign = "&=",
  orAssign = "|=",
  xorAssign = "^=",
  shiftLeftAssign = "<<=",
  shiftRightAssign = ">>=",
}

export namespace AssignOperator {
  export function parse(val: string): AssignOperator {
    const key = val as keyof typeof AssignOperator;
    if (key === "parse") {
      throw new Error("Invalid value for AssignOperator");
    }
    //return AssignOperator[key];
    return key as AssignOperator;
  }
}

/**
 * @class Assign
 * @extends Statement
 * @category AST
 */
export class Assign extends Statement {
  operator: AssignOperator;
  variable: Expression;
  value: Expression;

  constructor(
    operator: AssignOperator,
    variable: Expression,
    value: Expression
  ) {
    super();
    this.operator = operator;
    this.variable = variable;
    this.value = value;
  }

  get astNodeType(): string {
    return "assign";
  }

  search(callback: (node: Node) => void): void {
    this.variable?.search(callback);
    this.value.search(callback);
  }
}

/**
 * @class Call
 * @extends Statement
 * @category AST
 */
export class Call extends Statement {
  name: string;
  args: Expression[];
  // The explicit template list of a builtin such as subgroupMatrixStore<M>(...),
  // and its first type.
  templateType: Type | null = null;
  templateArgs: Type[] | null = null;

  constructor(name: string, args: Expression[]) {
    super();
    this.name = name;
    this.args = args;
  }

  get astNodeType(): string {
    return "call";
  }

  isBuiltin(): boolean {
    return BuiltinFunctionNames.has(this.name);
  }

  search(callback: (node: Node) => void): void {
    for (const node of this.args) {
      node.search(callback);
    }
    callback(this);
  }
}

/**
 * @class Loop
 * @extends Statement
 * @category AST
 */
export class Loop extends Statement {
  body: Statement[];
  continuing: Continuing | null;

  constructor(body: Statement[], continuing: Continuing | null) {
    super();
    this.body = body;
    this.continuing = continuing;
  }

  get astNodeType(): string {
    return "loop";
  }

  search(callback: (node: Node) => void): void {
    this.searchBlock(this.body, callback);
    // The parser includes continuing in the loop body.
    if (this.continuing && !this.body.includes(this.continuing)) this.continuing.search(callback);
  }
}

/**
 * @class Switch
 * @extends Statement
 * @category AST
 */
export class Switch extends Statement {
  condition: Expression;
  cases: SwitchCase[];

  constructor(condition: Expression, cases: SwitchCase[]) {
    super();
    this.condition = condition;
    this.cases = cases;
  }

  get astNodeType(): string {
    return "switch";
  }

  search(callback: (node: Node) => void): void {
    callback(this);
    this.condition.search(callback);
    for (const node of this.cases) {
      node.search(callback);
    }
  }
}

/**
 * @class If
 * @extends Statement
 * @category AST
 */
export class If extends Statement {
  condition: Expression;
  body: Statement[];
  elseif: ElseIf[] | null;
  else: Statement[] | null;

  constructor(
    condition: Expression,
    body: Statement[],
    elseif: ElseIf[] | null,
    _else: Statement[] | null
  ) {
    super();
    this.condition = condition;
    this.body = body;
    this.elseif = elseif;
    this.else = _else;
  }

  get astNodeType(): string {
    return "if";
  }

  search(callback: (node: Node) => void): void {
    this.condition.search(callback);
    this.searchBlock(this.body, callback);
    this.searchBlock(this.elseif, callback);
    this.searchBlock(this.else, callback);
  }
}

/**
 * @class Return
 * @extends Statement
 * @category AST
 */
export class Return extends Statement {
  value: Expression;

  constructor(value: Expression) {
    super();
    this.value = value;
  }

  get astNodeType(): string {
    return "return";
  }

  search(callback: (node: Node) => void): void {
    this.value?.search(callback);
  }
}

/**
 * @class Enable
 * @extends Statement
 * @category AST
 */
export class Enable extends Statement {
  name: string;
  extensions: string[];

  constructor(name: string, extensions = [name]) {
    super();
    this.name = name;
    this.extensions = extensions;
  }

  get astNodeType(): string {
    return "enable";
  }
}

/**
 * @class Requires
 * @extends Statement
 * @category AST
 */
export class Requires extends Statement {
  extensions: string[];

  constructor(extensions: string[]) {
    super();
    this.extensions = extensions;
  }

  get astNodeType(): string {
    return "requires";
  }
}

/**
 * @class Diagnostic
 * @extends Statement
 * @category AST
 */
export class Diagnostic extends Statement {
  severity: string;
  rule: string;

  constructor(severity: string, rule: string) {
    super();
    this.severity = severity;
    this.rule = rule;
  }

  get astNodeType(): string {
    return "diagnostic";
  }
}

/**
 * @class Alias
 * @extends Statement
 * @category AST
 */
export class Alias extends Statement {
  name: string;
  type: Type;

  constructor(name: string, type: Type) {
    super();
    this.name = name;
    this.type = type;
  }

  get astNodeType(): string {
    return "alias";
  }
}

/**
 * @class Discard
 * @extends Statement
 * @category AST
 */
export class Discard extends Statement {
  get astNodeType(): string {
    return "discard";
  }
}

/**
 * @class Break
 * @extends Statement
 * @category AST
 */
export class Break extends Statement {
  condition: Expression | null = null;
  loopId = -1;

  search(callback: (node: Node) => void): void {
    this.condition?.search(callback);
    callback(this);
  }

  get astNodeType(): string {
    return "break";
  }
}

/**
 * @class Continue
 * @extends Statement
 * @category AST
 */
export class Continue extends Statement {
  loopId = -1;

  get astNodeType(): string {
    return "continue";
  }
}

/**
 * @class Type
 * @extends Statement
 * @category AST
 */
export class Type extends Statement {
  name: string;
  attributes: Attribute[] | null = null;

  constructor(name: string) {
    super();
    this.name = name;
  }

  get astNodeType(): string {
    return "type";
  }

  get isStruct(): boolean {
    return false;
  }

  get isArray(): boolean {
    return false;
  }

  static x32 = new Type("x32");
  static f32 = new Type("f32");
  static i32 = new Type("i32");
  static u32 = new Type("u32");
  static f16 = new Type("f16");
  static bool = new Type("bool");
  static void = new Type("void");

  static _priority = new Map<string, number>([["f32", 0], ["f16", 1], ["u32", 2], ["i32", 3], ["x32", 3]]);

  static maxFormatType(x: Type[]): Type {
    let t = x[0];
    if (t.name === "f32") {
      return t;
    }
    for (let i = 1; i < x.length; ++i) {
      const tv = Type._priority.get(t.name);
      const xv = Type._priority.get(x[i].name);
      if (xv < tv) {
        t = x[i];
      }
    }

    if (t.name === "x32") {
      return Type.i32;
    }

    return t;
  }

  getTypeName(): string {
    return this.name;
  }
}

/**
 * @class ForwardType
 * @extends Type
 * @category AST
 * Internal type used as a placeholder for a type being used before it has been defined.
 */
export class ForwardType extends Type {
  constructor(name: string) {
    super(name);
  }
}

/**
 * buffer<N> or buffer (buffer_view): opaque storage reinterpreted with
 * bufferView/bufferArrayView.
 * @class BufferType
 * @extends Type
 * @category AST
 */
export class BufferType extends Type {
  countExpression: Expression | null = null;
  size: number; // Bytes; 0 for a runtime-sized buffer.

  constructor(size: number) {
    super("buffer");
    this.size = size;
  }

  get astNodeType(): string {
    return "buffer";
  }

  getTypeName(): string {
    return this.size > 0 ? `buffer<${this.size}>` : "buffer";
  }
}

/**
 * @class StructType
 * @extends Type
 * @category AST
 */
export class Struct extends Type {
  members: Member[];
  startLine: number;
  endLine: number;

  constructor(name: string, members: Member[], startLine: number, endLine: number) {
    super(name);
    this.members = members;
    this.startLine = startLine;
    this.endLine = endLine;
  }

  get astNodeType(): string {
    return "struct";
  }

  get isStruct(): boolean {
    return true;
  }

  /// Return the index of the member with the given name, or -1 if not found.
  getMemberIndex(name: string): number {
    for (let i = 0; i < this.members.length; i++) {
      if (this.members[i].name === name) return i;
    }
    return -1;
  }

  search(callback: (node: Node) => void): void {
    for (const member of this.members) {
      callback(member);
    }
  }
}

/**
 * @class TemplateType
 * @extends Type
 * @category AST
 */
export class TemplateType extends Type {
  format: Type | null;
  access: string | null;

  constructor(name: string, format: Type | null, access: string | null) {
    super(name);
    this.format = format;
    this.access = access;
  }

  get astNodeType(): string {
    return "template";
  }

  getTypeName(): string {
    let name = this.name;
    if (this.format !== null) {
      if (name === "vec2" || name === "vec3" || name === "vec4" ||
          name === "mat2x2" || name === "mat2x3" || name === "mat2x4" ||
          name === "mat3x2" || name === "mat3x3" || name === "mat3x4" ||
          name === "mat4x2" || name === "mat4x3" || name === "mat4x4") {
        if (this.format.name === "f32") {
          name += "f";
          return name;
        } else if (this.format.name === "i32") {
          name += "i";
          return name;
        } else if (this.format.name === "u32") {
          name += "u";
          return name;
        } else if (this.format.name === "bool") {
          name += "b";
          return name;
        } else if (this.format.name === "f16") {
          name += "h";
          return name;
        }
      }
      name += `<${this.format.name}>`;
    } else {
      if (name === "vec2" || name === "vec3" || name === "vec4") {
        return name;
      }
      //console.error("Template format is null.");
    }
    return name;
  }

  static vec2f = new TemplateType("vec2", Type.f32, null);
  static vec3f = new TemplateType("vec3", Type.f32, null);
  static vec4f = new TemplateType("vec4", Type.f32, null);
  static vec2i = new TemplateType("vec2", Type.i32, null);
  static vec3i = new TemplateType("vec3", Type.i32, null);
  static vec4i = new TemplateType("vec4", Type.i32, null);
  static vec2u = new TemplateType("vec2", Type.u32, null);
  static vec3u = new TemplateType("vec3", Type.u32, null);
  static vec4u = new TemplateType("vec4", Type.u32, null);
  static vec2h = new TemplateType("vec2", Type.f16, null);
  static vec3h = new TemplateType("vec3", Type.f16, null);
  static vec4h = new TemplateType("vec4", Type.f16, null);
  static vec2b = new TemplateType("vec2", Type.bool, null);
  static vec3b = new TemplateType("vec3", Type.bool, null);
  static vec4b = new TemplateType("vec4", Type.bool, null);

  static mat2x2f = new TemplateType("mat2x2", Type.f32, null);
  static mat2x3f = new TemplateType("mat2x3", Type.f32, null);
  static mat2x4f = new TemplateType("mat2x4", Type.f32, null);
  static mat3x2f = new TemplateType("mat3x2", Type.f32, null);
  static mat3x3f = new TemplateType("mat3x3", Type.f32, null);
  static mat3x4f = new TemplateType("mat3x4", Type.f32, null);
  static mat4x2f = new TemplateType("mat4x2", Type.f32, null);
  static mat4x3f = new TemplateType("mat4x3", Type.f32, null);
  static mat4x4f = new TemplateType("mat4x4", Type.f32, null);

  static mat2x2h = new TemplateType("mat2x2", Type.f16, null);
  static mat2x3h = new TemplateType("mat2x3", Type.f16, null);
  static mat2x4h = new TemplateType("mat2x4", Type.f16, null);
  static mat3x2h = new TemplateType("mat3x2", Type.f16, null);
  static mat3x3h = new TemplateType("mat3x3", Type.f16, null);
  static mat3x4h = new TemplateType("mat3x4", Type.f16, null);
  static mat4x2h = new TemplateType("mat4x2", Type.f16, null);
  static mat4x3h = new TemplateType("mat4x3", Type.f16, null);
  static mat4x4h = new TemplateType("mat4x4", Type.f16, null);

  static mat2x2i = new TemplateType("mat2x2", Type.i32, null);
  static mat2x3i = new TemplateType("mat2x3", Type.i32, null);
  static mat2x4i = new TemplateType("mat2x4", Type.i32, null);
  static mat3x2i = new TemplateType("mat3x2", Type.i32, null);
  static mat3x3i = new TemplateType("mat3x3", Type.i32, null);
  static mat3x4i = new TemplateType("mat3x4", Type.i32, null);
  static mat4x2i = new TemplateType("mat4x2", Type.i32, null);
  static mat4x3i = new TemplateType("mat4x3", Type.i32, null);
  static mat4x4i = new TemplateType("mat4x4", Type.i32, null);

  static mat2x2u = new TemplateType("mat2x2", Type.u32, null);
  static mat2x3u = new TemplateType("mat2x3", Type.u32, null);
  static mat2x4u = new TemplateType("mat2x4", Type.u32, null);
  static mat3x2u = new TemplateType("mat3x2", Type.u32, null);
  static mat3x3u = new TemplateType("mat3x3", Type.u32, null);
  static mat3x4u = new TemplateType("mat3x4", Type.u32, null);
  static mat4x2u = new TemplateType("mat4x2", Type.u32, null);
  static mat4x3u = new TemplateType("mat4x3", Type.u32, null);
  static mat4x4u = new TemplateType("mat4x4", Type.u32, null);
}

/**
 * @class PointerType
 * @extends Type
 * @category AST
 */
export class PointerType extends Type {
  storage: string;
  type: Type | null;
  access: string | null;

  constructor(
    name: string,
    storage: string,
    type: Type | null,
    access: string | null
  ) {
    super(name);
    this.storage = storage;
    this.type = type;
    this.access = access;
  }

  get astNodeType(): string {
    return "pointer";
  }
}

/**
 * @class ArrayType
 * @extends Type
 * @category AST
 */
export class ArrayType extends Type {
  countExpression: Expression | null = null;
  attributes: Attribute[] | null;
  format: Type | null;
  count: number;

  constructor(
    name: string,
    attributes: Attribute[] | null,
    format: Type | null,
    count: number
  ) {
    super(name);
    this.attributes = attributes;
    this.format = format;
    this.count = count;
  }

  get astNodeType(): string {
    return "array";
  }

  get isArray(): boolean {
    return true;
  }
}

/**
 * subgroup_matrix_left<T, C, R>, subgroup_matrix_right<T, C, R>, or
 * subgroup_matrix_result<T, C, R> (chromium_experimental_subgroup_matrix): a
 * matrix of C columns and R rows of T, held cooperatively by a subgroup.
 * @class SubgroupMatrixType
 * @extends Type
 * @category AST
 */
export class SubgroupMatrixType extends Type {
  kind: string; // "left", "right", or "result"
  format: Type;
  columns: number;
  rows: number;

  constructor(kind: string, format: Type, columns: number, rows: number) {
    super(`subgroup_matrix_${kind}`);
    this.kind = kind;
    this.format = format;
    this.columns = columns;
    this.rows = rows;
  }

  get astNodeType(): string {
    return "subgroupMatrix";
  }

  getTypeName(): string {
    return `${this.name}<${this.format.getTypeName()}, ${this.columns}, ${this.rows}>`;
  }
}

/**
 * binding_array<T, N> or binding_array<T> (sized_binding_array): an array of
 * N textures or samplers bound to a single binding. The count is 0 for an
 * unsized binding array.
 * @class BindingArrayType
 * @extends ArrayType
 * @category AST
 */
export class BindingArrayType extends ArrayType {
  constructor(attributes: Attribute[] | null, format: Type | null, count: number) {
    super("binding_array", attributes, format, count);
  }

  get astNodeType(): string {
    return "bindingArray";
  }
}

/**
 * @class SamplerType
 * @extends Type
 * @category AST
 */
export class SamplerType extends Type {
  format: Type | string | null;
  access: string | null;

  constructor(
    name: string,
    format: Type | string | null,
    access: string | null
  ) {
    super(name);
    this.format = format;
    this.access = access;
  }

  get astNodeType(): string {
    return "sampler";
  }
}

/**
 * @class Expression
 * @extends Node
 * @category AST
 */
export class Expression extends Node {
  postfix: Expression | null = null;

  search(callback: (node: Node) => void): void {
    callback(this);
    this.postfix?.search(callback);
  }
  hasParen: boolean = false;

  constructor() {
    super();
  }
}

/**
 * @class StringExpr
 * @extends Expression
 * @category AST
 */
export class StringExpr extends Expression {
  value: string;

  constructor(value: string) {
    super();
    this.value = value;
  }

  get astNodeType(): string {
    return "stringExpr";
  }

  toString(): string {
    return this.value;
  }

  constEvaluateString(): string {
    return this.value;
  }
}

/**
 * @class CreateExpr
 * @extends Expression
 * @category AST
 */
export class CreateExpr extends Expression {
  type: Type | null;
  args: Expression[] | null;

  constructor(type: Type | null, args: Expression[] | null) {
    super();
    this.type = type;
    this.args = args;
  }

  get astNodeType(): string {
    return "createExpr";
  }

  search(callback: (node: Node) => void): void {
    callback(this);
    if (this.args) {
      for (const node of this.args) {
        node.search(callback);
      }
    }
    this.postfix?.search(callback);
  }

  constEvaluate(context: WgslExec, type?: Type[]): Data | null {
    if (type) {
      type[0] = this.type;
    }
    return context.evalExpression(this, context.context);
  }
}

/**
 * @class CallExpr
 * @extends Expression
 * @category AST
 */
export class CallExpr extends Expression {
  name: string;
  args: Expression[] | null;
  // The explicit template list of a builtin such as bufferView<T>(...) or
  // getResource<T>(...), and its first type.
  templateType: Type | null = null;
  templateArgs: Type[] | null = null;
  cachedReturnValue: unknown = null;

  constructor(name: string, args: Expression[] | null) {
    super();
    this.name = name;
    this.args = args;
  }

  get astNodeType(): string {
    return "callExpr";
  }

  setCachedReturnValue(value: any): void {
    this.cachedReturnValue = value;
  }

  get isBuiltin(): boolean {
    return BuiltinFunctionNames.has(this.name);
  }

  constEvaluate(context: WgslExec, type?: Type[]): Data {
    const value = context.evalExpression(this, context.context);
    if (type !== undefined) {
      this._resolveReturnType(context, type);
    }
    return value;
  }

  _resolveReturnType(context: WgslExec, type: Type[]): void {
    // User-defined function: look up the function's declared return type.
    const fn = context.context.getFunction(this.name);
    if (fn !== null) {
      if (fn.node.returnType !== null) {
        type[0] = fn.node.returnType;
      }
      return;
    }

    // getResource<T>(i) and subgroupMatrixLoad<T>(...) return their template type.
    if ((this.name === "getResource" || this.name === "subgroupMatrixLoad") && this.templateType !== null) {
      type[0] = this.templateType;
      return;
    }

    // Builtin with a fixed return type (e.g. all() -> bool, arrayLength() -> u32).
    const fixed = CallExpr._builtinFixedReturnType.get(this.name);
    if (fixed !== undefined) {
      type[0] = fixed;
      return;
    }

    // Builtin whose return type matches a specific argument (e.g. abs(x) -> typeof x).
    const sameAsArg = CallExpr._builtinSameAsArg.get(this.name);
    if (sameAsArg !== undefined && this.args && this.args[sameAsArg]) {
      this.args[sameAsArg].constEvaluate(context, type);
      return;
    }

    // Builtin whose return type is the component type of a vector/matrix argument
    // (e.g. length(vec3f) -> f32, determinant(mat2x2f) -> f32).
    const componentOfArg = CallExpr._builtinComponentOfArg.get(this.name);
    if (componentOfArg !== undefined && this.args && this.args[componentOfArg]) {
      const argType: Type[] = [Type.f32];
      this.args[componentOfArg].constEvaluate(context, argType);
      if (argType[0] instanceof TemplateType && argType[0].format !== null) {
        type[0] = argType[0].format;
      } else {
        type[0] = argType[0];
      }
      return;
    }
  }

  static _builtinFixedReturnType = new Map<string, Type>([
    ["all", Type.bool],
    ["any", Type.bool],
    ["arrayLength", Type.u32],
    ["dot4U8Packed", Type.u32],
    ["dot4I8Packed", Type.i32],
    ["pack4x8snorm", Type.u32],
    ["pack4x8unorm", Type.u32],
    ["pack4xI8", Type.u32],
    ["pack4xU8", Type.u32],
    ["pack4x8Clamp", Type.u32],
    ["pack4xU8Clamp", Type.u32],
    ["pack2x16snorm", Type.u32],
    ["pack2x16unorm", Type.u32],
    ["pack2x16float", Type.u32],
    ["unpack4x8snorm", TemplateType.vec4f],
    ["unpack4x8unorm", TemplateType.vec4f],
    ["unpack4xI8", TemplateType.vec4i],
    ["unpack4xU8", TemplateType.vec4u],
    ["unpack2x16snorm", TemplateType.vec2f],
    ["unpack2x16unorm", TemplateType.vec2f],
    ["unpack2x16float", TemplateType.vec2f],
    ["storageBarrier", Type.void],
    ["textureBarrier", Type.void],
    ["workgroupBarrier", Type.void],
    ["atomicStore", Type.void],
    ["hasResource", Type.bool],
    ["subgroupMatrixStore", Type.void],
  ]);

  static _builtinSameAsArg = new Map<string, number>([
    ["abs", 0], ["acos", 0], ["acosh", 0], ["asin", 0], ["asinh", 0],
    ["atan", 0], ["atanh", 0], ["atan2", 0],
    ["ceil", 0], ["clamp", 0],
    ["cos", 0], ["cosh", 0],
    ["countLeadingZeros", 0], ["countOneBits", 0], ["countTrailingZeros", 0],
    ["cross", 0],
    ["degrees", 0],
    ["exp", 0], ["exp2", 0],
    ["extractBits", 0],
    ["faceForward", 0],
    ["firstLeadingBit", 0], ["firstTrailingBit", 0],
    ["floor", 0],
    ["fma", 0], ["fract", 0],
    ["insertBits", 0],
    ["inverseSqrt", 0],
    ["ldexp", 0],
    ["log", 0], ["log2", 0],
    ["max", 0], ["min", 0], ["mix", 0],
    ["normalize", 0],
    ["pow", 0],
    ["quantizeToF16", 0],
    ["radians", 0],
    ["reflect", 0], ["refract", 0],
    ["reverseBits", 0],
    ["round", 0],
    ["saturate", 0],
    ["sign", 0],
    ["sin", 0], ["sinh", 0],
    ["smoothstep", 2],
    ["sqrt", 0],
    ["step", 1],
    ["tan", 0], ["tanh", 0],
    ["trunc", 0],
    ["dpdx", 0], ["dpdxCoarse", 0], ["dpdxFine", 0],
    ["dpdy", 0], ["dpdyCoarse", 0], ["dpdyFine", 0],
    ["fwidth", 0], ["fwidthCoarse", 0], ["fwidthFine", 0],
    ["select", 0],
    ["workgroupUniformLoad", 0],
    ["atomicLoad", 0],
    ["atomicAdd", 1], ["atomicSub", 1],
    ["atomicMax", 1], ["atomicMin", 1],
    ["atomicAnd", 1], ["atomicOr", 1], ["atomicXor", 1],
    ["atomicExchange", 1],
    ["subgroupAdd", 0], ["subgroupExclusiveAdd", 0], ["subgroupInclusiveAdd", 0],
    ["subgroupAnd", 0],
    ["subgroupBroadcast", 0], ["subgroupBroadcastFirst", 0],
    ["subgroupMax", 0], ["subgroupMin", 0],
    ["subgroupMul", 0], ["subgroupExclusiveMul", 0], ["subgroupInclusiveMul", 0],
    ["subgroupOr", 0],
    ["subgroupShuffle", 0], ["subgroupShuffleDown", 0],
    ["subgroupShuffleUp", 0], ["subgroupShuffleXor", 0],
    ["subgroupXor", 0],
    ["quadBroadcast", 0],
    ["quadSwapDiagonal", 0], ["quadSwapX", 0], ["quadSwapY", 0],
  ]);

  static _builtinComponentOfArg = new Map<string, number>([
    ["length", 0],
    ["distance", 0],
    ["dot", 0],
    ["determinant", 0],
  ]);

  search(callback: (node: Node) => void) {
    for (const node of this.args) {
      node.search(callback);
    }
    callback(this);
    this.postfix?.search(callback);
  }
}

/**
 * @class VariableExpr
 * @extends Expression
 * @category AST
 */
export class VariableExpr extends Expression {
  name: string;
  // The element type this use of an abstract integer vector converts it to.
  vectorFormat: string | null = null;

  constructor(name: string) {
    super();
    this.name = name;
  }

  get astNodeType(): string {
    return "varExpr";
  }

  search(callback: (node: Node) => void) {
    callback(this);
    if (this.postfix) {
      this.postfix.search(callback);
    }
  }

  constEvaluate(context: WgslExec, type?: Type[]): Data {
    const value = context.evalExpression(this, context.context);
    if (type !== undefined && this.postfix === null) {
      const v = context.context.getVariable(this.name);
      if (v !== null && v.node !== null && v.node.type !== null) {
        type[0] = v.node.type;
      }
    }
    return value;
  }
}

/**
 * @class ConstExpr
 * @extends Expression
 * @category AST
 */
export class ConstExpr extends Expression {
  name: string;
  initializer: Expression;
  // The element type this use of an abstract integer vector converts it to.
  vectorFormat: string | null = null;

  constructor(name: string, initializer: Expression) {
    super();
    this.name = name;
    this.initializer = initializer;
  }

  get astNodeType(): string {
    return "constExpr";
  }

  constEvaluate(context: WgslExec, type?: Type[]): Data | null {
    const value = context.context.getVariableValue(this.name);
    if (value instanceof VectorData && value.isAbstractInt) {
      const data = context.evalExpression(this, context.context);
      if (type !== undefined && data instanceof ScalarData) {
        type[0] = data.typeInfo.name === "i32" ? Type.i32 : data.typeInfo.name === "u32" ? Type.u32 :
          data.typeInfo.name === "f16" ? Type.f16 : Type.f32;
      } else if (type !== undefined) {
        this.initializer.constEvaluate(context, type);
      }
      return data;
    }
    const data = context.evalExpression(this.initializer, context.context);
    if (type !== undefined) {
      this.initializer.constEvaluate(context, type);
    }
    if (data !== null && this.postfix) {
      return data.getSubData(context, this.postfix, context.context);
    }
    return data;
  }

  search(callback: (node: Node) => void): void {
    callback(this);
    this.postfix?.search(callback);
  }
}

/**
 * @class LiteralExpr
 * @extends Expression
 * @category AST
 */
export class LiteralExpr extends Expression {
  value: Data
  type: Type;

  constructor(value: Data, type: Type) {
    super();
    this.value = value;
    this.type = type;
  }

  get astNodeType(): string {
    return "literalExpr";
  }

  constEvaluate(context: WgslExec, type?: Type[]): Data | null {
    if (type !== undefined) {
      type[0] = this.type;
    }
    return this.value;
  }

  get isScalar(): boolean {
    return this.value instanceof ScalarData;
  }

  get isVector(): boolean {
    return this.value instanceof VectorData || this.value instanceof MatrixData;
  }

  get scalarValue(): number {
    if (this.value instanceof ScalarData) {
      return this.value.value;
    }
    console.error("Value is not scalar.");
    return 0.0;
  }

  get vectorValue(): Float32Array | Int32Array | Uint32Array {
    if (this.value instanceof VectorData) {
      return this.value.data;
    }
    if (this.value instanceof MatrixData) {
      return this.value.data;
    }
    console.error("Value is not a vector or matrix.");
    return new Float32Array(0);
  }
}

/**
 * @class BitcastExpr
 * @extends Expression
 * @category AST
 */
export class BitcastExpr extends Expression {
  type: Type | null;
  value: Expression;

  constructor(type: Type | null, value: Expression) {
    super();
    this.type = type;
    this.value = value;
  }

  get astNodeType(): string {
    return "bitcastExpr";
  }

  search(callback: (node: Node) => void): void {
    this.value.search(callback);
    this.postfix?.search(callback);
  }
}

/**
 * @class TypecastExpr
 * @extends Expression
 * @category AST
 */
export class TypecastExpr extends Expression {
  type: Type | null;
  args: Expression[] | null;

  constructor(type: Type | null, args: Expression[] | null) {
    super();
    this.type = type;
    this.args = args;
  }

  get astNodeType(): string {
    return "typecastExpr";
  }

  constEvaluate(context: WgslExec, type?: Type[]): Data | null {
    if (type !== undefined && this.type !== null) {
      type[0] = this.type;
    }
    return context.evalExpression(this, context.context);
  }

  search(callback: (node: Node) => void): void {
    for (const arg of this.args) arg.search(callback);
    this.postfix?.search(callback);
  }
}

/**
 * @class ArrayIndex
 * @extends Expression
 * @category AST
 */
export class ArrayIndex extends Expression {
  index: Expression;
  constructor(index: Expression | number) {
    super();
    if (typeof index === "number") {
      // Convenience for programmatic use (debugger UIs indexing into array
      // data): wrap a plain number as a literal expression, which every
      // getSubData/setDataValue implementation understands. Passing the raw
      // number through used to silently resolve to element 0.
      index = new LiteralExpr(new ScalarData(new Uint32Array([index]), new TypeInfo("u32", null)), Type.u32);
    }
    this.index = index;
  }

  search(callback: (node: Node) => void): void {
    this.index.search(callback);
    this.postfix?.search(callback);
  }
}

/**
 * @class Operator
 * @extends Expression
 * @category AST
 */
export class Operator extends Expression {
  constructor() {
    super();
  }
}

/**
 * @class UnaryOperator
 * @extends Operator
 * @category AST
 * @property {string} operator +, -, !, ~
 */
export class UnaryOperator extends Operator {
  operator: string;
  right: Expression;

  constructor(operator: string, right: Expression) {
    super();
    this.operator = operator;
    this.right = right;
  }

  get astNodeType(): string {
    return "unaryOp";
  }

  constEvaluate(context: WgslExec, type?: Type[]): Data | null {
    const value = context.evalExpression(this, context.context);
    if (type !== undefined) {
      if (this.operator === "!") {
        type[0] = Type.bool;
      } else {
        this.right.constEvaluate(context, type);
      }
    }
    return value;
  }

  search(callback: (node: Node) => void): void {
    this.right.search(callback);
    this.postfix?.search(callback);
  }
}

/**
 * @class BinaryOperator
 * @extends Operator
 * @category AST
 * @property {string} operator +, -, *, /, %, ==, !=, <, >, <=, >=, &&, ||
 */
export class BinaryOperator extends Operator {
  operator: string;
  left: Expression;
  right: Expression;

  constructor(operator: string, left: Expression, right: Expression) {
    super();
    this.operator = operator;
    this.left = left;
    this.right = right;
  }

  get astNodeType(): string {
    return "binaryOp";
  }

  _getPromotedType(t1: Type, t2: Type): Type {
    if (t1.name === t2.name) {
      return t1;
    }
    if (t1.name === "f32" || t2.name === "f32") {
      return Type.f32;
    }
    if (t1.name === "u32" || t2.name === "u32") {
      return Type.u32;
    }
    return Type.i32;
  }

  constEvaluate(context: WgslExec, type?: Type[]): Data | null {
    const value = context.evalExpression(this, context.context);
    if (type !== undefined) {
      switch (this.operator) {
        case "==":
        case "!=":
        case "<":
        case ">":
        case "<=":
        case ">=":
        case "&&":
        case "||":
          type[0] = Type.bool;
          break;
        default: {
          const leftType: Type[] = [Type.f32];
          const rightType: Type[] = [Type.f32];
          this.left.constEvaluate(context, leftType);
          this.right.constEvaluate(context, rightType);
          type[0] = this._getPromotedType(leftType[0], rightType[0]);
          break;
        }
      }
    }
    return value;
  }

  search(callback: (node: Node) => void): void {
    this.left.search(callback);
    this.right.search(callback);
    this.postfix?.search(callback);
  }
}

/**
 * @class SwitchCase
 * @extends Node
 * @category AST
 */
export class SwitchCase extends Node {
  body: Statement[];

  constructor(body: Statement[]) {
    super();
    this.body = body;
  }

  search(callback: (node: Node) => void): void {
    callback(this);
    this.searchBlock(this.body, callback);
  }
}

export class DefaultSelector extends Expression {
  get astNodeType(): string {
    return "default";
  }
}

/**
 * @class Case
 * @extends SwitchCase
 * @category AST
 */
export class Case extends SwitchCase {
  selectors: Expression[];

  constructor(selectors: Expression[], body: Statement[]) {
    super(body);
    this.selectors = selectors;
  }

  get astNodeType(): string {
    return "case";
  }

  search(callback: (node: Node) => void): void {
    for (const selector of this.selectors) selector.search(callback);
    this.searchBlock(this.body, callback);
  }
}

/**
 * @class Default
 * @extends SwitchCase
 * @category AST
 */
export class Default extends SwitchCase {
  constructor(body: Statement[]) {
    super(body);
  }

  get astNodeType(): string {
    return "default";
  }

  search(callback: (node: Node) => void): void {
    this.searchBlock(this.body, callback);
  }
}

/**
 * @class Argument
 * @extends Node
 * @category AST
 */
export class Argument extends Node {
  name: string;
  type: Type;
  attributes: Attribute[] | null;

  constructor(name: string, type: Type, attributes: Attribute[] | null) {
    super();
    this.name = name;
    this.type = type;
    this.attributes = attributes;
  }

  get astNodeType(): string {
    return "argument";
  }
}

/**
 * @class ElseIf
 * @extends Node
 * @category AST
 */
export class ElseIf extends Node {
  condition: Expression;
  body: Statement[];

  constructor(condition: Expression, body: Statement[]) {
    super();
    this.condition = condition;
    this.body = body;
  }

  get astNodeType(): string {
    return "elseif";
  }

  search(callback: (node: Node) => void): void {
    this.condition.search(callback);
    this.searchBlock(this.body, callback);
  }
}

/**
 * @class Member
 * @extends Node
 * @category AST
 */
export class Member extends Node {
  name: string;
  type: Type | null;
  attributes: Attribute[] | null;

  constructor(
    name: string,
    type: Type | null,
    attributes: Attribute[] | null
  ) {
    super();
    this.name = name;
    this.type = type;
    this.attributes = attributes;
  }

  get astNodeType(): string {
    return "member";
  }
}

/**
 * @class Attribute
 * @extends Node
 * @category AST
 */
export class Attribute extends Node {
  expressions: Expression[] = [];
  name: string;
  value: string | string[] | null;

  constructor(name: string, value: string | string[] | null) {
    super();
    this.name = name;
    this.value = value;
  }

  get astNodeType(): string {
    return "attribute";
  }
}



export abstract class Data {
  static _id = 0;

  typeInfo: TypeInfo;
  parent: Data | null = null;
  id: number;

  constructor(typeInfo: TypeInfo, parent: Data | null) {
      this.typeInfo = typeInfo;
      this.parent = parent;
      this.id = Data._id++;
  }

  abstract clone(): Data;

  setDataValue(exec: ExecInterface, value: Data, postfix: Expression | null, context: ExecContext): void {
      console.error(`SetDataValue: Not implemented for ${this.constructor.name}`);
  }

  getSubData(exec: ExecInterface, postfix: Expression | null, context: ExecContext): Data | null {
      console.error(`GetDataValue: Not implemented for ${this.constructor.name}`);
      return null;
  }

  toString(): string {
      return `<${this.typeInfo.getTypeName()}>`;
  }
}

export class ControlData extends Data {
  constructor(typeInfo: TypeInfo, parent: Data | null) {
      super(typeInfo, parent);
  }

  clone(): Data {
    return this;
  }

  toString(): string {
      return this.typeInfo.name;
  }
}

export class VoidData extends Data {
  constructor() {
      super(new TypeInfo("void", null), null);
  }

  static readonly void = new VoidData();

  clone(): Data {
    return this;
  }

  toString(): string {
      return "void";
  }
}

export class PointerData extends Data {
  reference: Data;

  constructor(reference: Data) {
    super(new PointerInfo("pointer", reference.typeInfo, null), null);
    this.reference = reference;
  }

  clone(): Data {
    return this;
  }

  setDataValue(exec: ExecInterface, value: Data, postfix: Expression | null, context: ExecContext): void {
    this.reference.setDataValue(exec, value, postfix, context);
  }

  getSubData(exec: ExecInterface, postfix: Expression | null, context: ExecContext): Data | null {
    if (postfix) {
      return this.reference.getSubData(exec, postfix, context);
    }
    return this;
  }

  toString() {
    return `&${this.reference.toString()}`;
  }
}

export class ScalarData extends Data {
  data: Int32Array | Uint32Array | Float32Array;

  constructor(value: number | Int32Array | Uint32Array | Float32Array, typeInfo: TypeInfo, parent: Data | null = null) {
    super(typeInfo, parent);
    if (value instanceof Int32Array || value instanceof Uint32Array || value instanceof Float32Array) {
        this.data = value;
    } else {
      if (this.typeInfo.name === "x32") {
        if (value - Math.floor(value) !== 0) {
          this.data = new Float32Array([value]);
        } else if (value >= 0) {
            this.data = new Uint32Array([value]);
        } else {
            this.data = new Int32Array([value]);
        } 
      } else if (this.typeInfo.name === "i32" || this.typeInfo.name === "bool") {
          this.data = new Int32Array([value]);
      } else if (this.typeInfo.name === "u32") {
          this.data = new Uint32Array([value]);
      } else if (this.typeInfo.name === "f32" || this.typeInfo.name === "f16") {
          this.data = new Float32Array([value]);
      } else {
          console.error(`ScalarData2: Invalid type`, typeInfo);
      }
    }
  }

  clone(): Data {
    if (this.data instanceof Float32Array) {
        return new ScalarData(new Float32Array(this.data), this.typeInfo, null);
    } else if (this.data instanceof Int32Array) {
        return new ScalarData(new Int32Array(this.data), this.typeInfo, null);
    } else if (this.data instanceof Uint32Array) {
        return new ScalarData(new Uint32Array(this.data), this.typeInfo, null);
    }
    throw new Error(`ScalarData: Invalid data type`);
  }

  get value(): number {
    return this.data[0];
  }

  set value(v: number) {
    this.data[0] = v;
  }

  setDataValue(exec: ExecInterface, value: Data, postfix: Expression | null, context: ExecContext): void {
    if (postfix) {
      console.error(`SetDataValue: Scalar data does not support postfix`, postfix);
      return;
    }

    if (!(value instanceof ScalarData)) {
      console.error(`SetDataValue: Invalid value`, value);
      return;
    }

    let v = value.data[0];

    if (this.typeInfo.name === "i32" || this.typeInfo.name === "u32") {
      v = Math.floor(v);
    } else if (this.typeInfo.name === "bool") {
      v = v ? 1 : 0;
    }

    this.data[0] = v;
  }

  getSubData(exec: ExecInterface, postfix: Expression | null, context: ExecContext): Data | null {
    if (postfix) {
      console.error(`getSubData: Scalar data does not support postfix`, postfix);
      return null;
    }

    return this;
  }

  toString(): string {
    return `${this.value}`;
  }
}

function _getVectorData(exec: ExecInterface, values: number[], formatName: string): VectorData | null {
  const size = values.length;
  if (size === 2) {
      if (formatName === "f32") {
          return new VectorData(new Float32Array(values), exec.getTypeInfo("vec2f")!);
      } else if (formatName === "i32" || formatName === "bool") {
          return new VectorData(new Int32Array(values), exec.getTypeInfo("vec2i")!);
      } else if (formatName === "u32") {
          return new VectorData(new Uint32Array(values), exec.getTypeInfo("vec2u")!);
      } else if (formatName === "f16") {
          return new VectorData(new Float32Array(values), exec.getTypeInfo("vec2h")!);
      } else {
          console.error(`getSubData: Unknown format ${formatName}`);
      }
      return null;
  }

  if (size === 3) {
      if (formatName === "f32") {
          return new VectorData(new Float32Array(values), exec.getTypeInfo("vec3f")!);
      } else if (formatName === "i32" || formatName === "bool") {
          return new VectorData(new Int32Array(values), exec.getTypeInfo("vec3i")!);
      } else if (formatName === "u32") {
          return new VectorData(new Uint32Array(values), exec.getTypeInfo("vec3u")!);
      } else if (formatName === "f16") {
          return new VectorData(new Float32Array(values), exec.getTypeInfo("vec3h")!);
      } else {
          console.error(`getSubData: Unknown format ${formatName}`);
      }
      return null;
  }

  if (size === 4) {
      if (formatName === "f32") {
          return new VectorData(new Float32Array(values), exec.getTypeInfo("vec4f")!);
      } else if (formatName === "i32" || formatName === "bool") {
          return new VectorData(new Int32Array(values), exec.getTypeInfo("vec4i")!);
      } else if (formatName === "u32") {
          return new VectorData(new Uint32Array(values), exec.getTypeInfo("vec4u")!);
      } else if (formatName === "f16") {
          return new VectorData(new Float32Array(values), exec.getTypeInfo("vec4h")!);
      }
      console.error(`getSubData: Unknown format ${formatName}`);
      return null;
  }

  console.error(`getSubData: Invalid vector size ${values.length}`);
  return null;
}

export class VectorData extends Data {
  // Half vectors are decoded copies, so component writes need explicit write-back.
  halfOffset?: number;
  data: Int32Array | Uint32Array | Float32Array;
  // Set for the value of an untyped const such as `const a = vec2(1, 2)`, where
  // each use of the const converts it to the type it's used as.
  isAbstractInt: boolean = false;

  constructor(value: number[] | Float32Array | Uint32Array | Int32Array, typeInfo: TypeInfo, parent: Data | null = null) {
    super(typeInfo, parent);
    if (value instanceof Float32Array || value instanceof Uint32Array || value instanceof Int32Array) {
      this.data = value;
    } else {
      const typename = this.typeInfo.name;
      if (typename === "vec2f" || typename === "vec3f" || typename === "vec4f") {
        this.data = new Float32Array(value);
      } else if (typename === "vec2i" || typename === "vec3i" || typename === "vec4i") {
        this.data = new Int32Array(value);
      } else if (typename === "vec2u" || typename === "vec3u" || typename === "vec4u") {
        this.data = new Uint32Array(value);
      } else if (typename === "vec2h" || typename === "vec3h" || typename === "vec4h") {
        this.data = new Float32Array(value);
      } else if (typename === "vec2b" || typename === "vec3b" || typename === "vec4b") {
        this.data = new Int32Array(value);
      } else if (typename === "vec2" || typename === "vec3" || typename === "vec4") {
        // vec2u etc. resolve to a vecN template, so the format picks the storage.
        const format = this.typeInfo instanceof TemplateInfo ? this.typeInfo.format?.name : undefined;
        if (format === "u32") {
          this.data = new Uint32Array(value);
        } else if (format === "i32" || format === "bool") {
          this.data = new Int32Array(value);
        } else {
          this.data = new Float32Array(value);
        }
      } else {
        console.error(`VectorData: Invalid type ${typename}`);
      }
    }
  }

  clone(): Data {
    if (this.data instanceof Float32Array) {
      return new VectorData(new Float32Array(this.data), this.typeInfo, null);
    } else if (this.data instanceof Int32Array) {
      return new VectorData(new Int32Array(this.data), this.typeInfo, null);
    } else if (this.data instanceof Uint32Array) {
      return new VectorData(new Uint32Array(this.data), this.typeInfo, null);
    }
    throw new Error(`VectorData: Invalid data type`);
  }

  setDataValue(exec: ExecInterface, value: Data, postfix: Expression | null, context: ExecContext): void {
    if (postfix instanceof StringExpr) {
      console.error("TODO: Set vector postfix");
      return;
    }

    if (!(value instanceof VectorData)) {
      console.error(`SetDataValue: Invalid value`, value);
      return
    }

    // The variable keeps its element type, whatever the type of the value.
    if (this.data instanceof Float32Array) {
      this.data = value.data instanceof Float32Array ? value.data : new Float32Array(value.data);
    } else if (this.data instanceof Int32Array) {
      this.data = value.data instanceof Int32Array ? value.data : new Int32Array(value.data);
    } else {
      this.data = value.data instanceof Uint32Array ? value.data : new Uint32Array(value.data);
    }
  }

  getSubData(exec: ExecInterface, postfix: Expression | null, context: ExecContext): Data | null {
    if (postfix === null) {
      return this;
    }

    let format = exec.getTypeInfo("f32");
    if (this.typeInfo instanceof TemplateInfo) {
        format = this.typeInfo.format || format;
    } else {
        const typeName = this.typeInfo.name;
        if (typeName === "vec2f" || typeName === "vec3f" || typeName === "vec4f") {
          format = exec.getTypeInfo("f32");
        } else if (typeName === "vec2i" || typeName === "vec3i" || typeName === "vec4i") {
          format = exec.getTypeInfo("i32");
        } else if (typeName === "vec2b" || typeName === "vec3b" || typeName === "vec4b") {
          format = exec.getTypeInfo("bool");
        } else if (typeName === "vec2u" || typeName === "vec3u" || typeName === "vec4u") {
          format = exec.getTypeInfo("u32");
        } else if ( typeName === "vec2h" || typeName === "vec3h" || typeName === "vec4h") {
          format = exec.getTypeInfo("f16");
        } else {
          console.error(`GetSubData: Unknown type ${typeName}`);
        }
    }

    let self: VectorData | null = this;
    while (postfix !== null && self !== null) {
      if (postfix instanceof ArrayIndex) {
        const idx = postfix.index;
        let i = -1;
        if (idx instanceof LiteralExpr) {
          if (idx.value instanceof ScalarData) {
            i = idx.value.value;
          } else {
            console.error(`GetSubData: Invalid array index ${idx.value}`);
            return null;
          }
        } else {
          const d = exec.evalExpression(idx, context);
          if (d instanceof ScalarData) {
            i = d.value;
          } else {
            console.error(`GetSubData: Unknown index type`, idx);
            return null;
          }
        }
        if (i < 0 || i >= self.data.length) {
          console.error(`GetSubData: Index out of range`, i);
          return null;
        }

        if (self.data instanceof Float32Array) {
          const d = new Float32Array(self.data.buffer, self.data.byteOffset + i * 4, 1);
          return new ScalarData(d, format!);
        } else if (self.data instanceof Int32Array) {
          const d = new Int32Array(self.data.buffer, self.data.byteOffset + i * 4, 1);
          return new ScalarData(d, format!);
        } else if (self.data instanceof Uint32Array) {
          const d = new Uint32Array(self.data.buffer, self.data.byteOffset + i * 4, 1);
          return new ScalarData(d, format!);
        }

        throw new Error(`GetSubData: Invalid data type`);
      } else if (postfix instanceof StringExpr) {
        const member = postfix.value.toLowerCase();
        if (member.length === 1) {
          let i = 0;
          if (member === "x" || member === "r") {
            i = 0;
          } else if (member === "y" || member === "g") {
            i = 1;
          } else if (member === "z" || member === "b") {
            i = 2;
          } else if (member === "w" || member === "a") {
            i = 3;
          } else {
            console.error(`GetSubData: Unknown member ${member}`);
            return null;
          }

          if (this.data instanceof Float32Array) {
            let d = new Float32Array(this.data.buffer, this.data.byteOffset + i * 4, 1);
            return new ScalarData(d, format!, this);
          } else if (this.data instanceof Int32Array) {
            let d = new Int32Array(this.data.buffer, this.data.byteOffset + i * 4, 1);
            return new ScalarData(d, format!, this);
          } else if (this.data instanceof Uint32Array) {
            let d = new Uint32Array(this.data.buffer, this.data.byteOffset + i * 4, 1);
            return new ScalarData(d, format!, this);
          }
        }

        const values: number[] = [];
        for (const m of member) {
          if (m === "x" || m === "r") {
            values.push(this.data[0]);
          } else if (m === "y" || m === "g") {
            values.push(this.data[1]);
          } else if (m === "z" || m === "b") {
            values.push(this.data[2]);
          } else if (m === "w" || m === "a") {
            values.push(this.data[3]);
          } else {
            console.error(`GetDataValue: Unknown member ${m}`);
          }
        }

        self = _getVectorData(exec, values, format.name);
      } else {
        console.error(`GetSubData: Unknown postfix`, postfix);
        return null;
      }

      postfix = postfix.postfix;
    }

    return self;
  }

  toString(): string {
    let s = `${this.data[0]}`;
    for (let i = 1; i < this.data.length; ++i) {
      s += `, ${this.data[i]}`;
    }
    return s;
  }
}

export class MatrixData extends Data {
  data: Float32Array;

  constructor(value: number[] | Float32Array, typeInfo: TypeInfo, parent: Data | null = null) {
    super(typeInfo, parent);
    if (value instanceof Float32Array) {
      this.data = value;
    } else {
      this.data = new Float32Array(value);
    }
  }

  clone(): Data {
    return new MatrixData(new Float32Array(this.data), this.typeInfo, null);
  }

  setDataValue(exec: ExecInterface, value: Data, postfix: Expression | null, context: ExecContext): void {
    if (postfix instanceof StringExpr) {
      console.error("TODO: Set matrix postfix");
      return;
    }

    if (!(value instanceof MatrixData)) {
      console.error(`SetDataValue: Invalid value`, value);
      return
    }

    this.data = value.data;
  }

  getSubData(exec: ExecInterface, postfix: Expression | null, context: ExecContext): Data | null {
    if (postfix === null) {
      return this;
    }

    const typeName = this.typeInfo.name;
    let format = exec.getTypeInfo("f32");
    if (this.typeInfo instanceof TemplateInfo) {
      format = this.typeInfo.format;
    } else {
      if (typeName.endsWith("f")) {
        format = exec.getTypeInfo("f32");
      } else if (typeName.endsWith("i")) {
        format = exec.getTypeInfo("i32");
      } else if (typeName.endsWith("u")) {
        format = exec.getTypeInfo("u32");
      } else if ( typeName.endsWith("h")) {
        format = exec.getTypeInfo("f16");
      } else {
        console.error(`GetDataValue: Unknown type ${typeName}`);
        return null;
      }
    }

    if (postfix instanceof ArrayIndex) {
      const idx = postfix.index;
      let i = -1;
      if (idx instanceof LiteralExpr) {
        if (idx.value instanceof ScalarData) {
          i = idx.value.value;
        } else {
          console.error(`GetDataValue: Invalid array index ${idx.value}`);
          return null;
        }
      } else {
        const d = exec.evalExpression(idx, context);
        if (d instanceof ScalarData) {
          i = d.value;
        } else {
          console.error(`GetDataValue: Unknown index type`, idx);
          return null;
        }
      }
      if (i < 0 || i >= this.data.length) {
        console.error(`GetDataValue: Index out of range`, i);
        return null;
      }

      const formatSuffix = typeName.endsWith("h") ? "h" : "f";

      let vectorData: VectorData;
      if (typeName === "mat2x2" || typeName === "mat2x2f" || typeName === "mat2x2h" ||
          typeName === "mat3x2" || typeName === "mat3x2f" || typeName === "mat3x2h" ||
          typeName === "mat4x2" || typeName === "mat4x2f" || typeName === "mat4x2h") {
        vectorData = new VectorData(new Float32Array(this.data.buffer, this.data.byteOffset + i * 2 * 4, 2), exec.getTypeInfo(`vec2${formatSuffix}`)!);
      } else if (typeName === "mat2x3" || typeName === "mat2x3f" || typeName === "mat2x3h" ||
                typeName === "mat3x3" || typeName === "mat3x3f" || typeName === "mat3x3h" ||
                typeName === "mat4x3" || typeName === "mat4x3f" || typeName === "mat4x3h") {
        vectorData = new VectorData(new Float32Array(this.data.buffer, this.data.byteOffset + i * 3 * 4, 3), exec.getTypeInfo(`vec3${formatSuffix}`)!);
      } else if (typeName === "mat2x4" || typeName === "mat2x4f" || typeName === "mat2x4h" ||
                typeName === "mat3x4" || typeName === "mat3x4f" || typeName === "mat3x4h" ||
                typeName === "mat4x4" || typeName === "mat4x4f" || typeName === "mat4x4h") {
        vectorData = new VectorData(new Float32Array(this.data.buffer, this.data.byteOffset + i * 4 * 4, 4), exec.getTypeInfo(`vec4${formatSuffix}`)!);
      } else {
        console.error(`GetDataValue: Unknown type ${typeName}`);
        return null;
      }

      if (postfix.postfix) {
        return vectorData.getSubData(exec, postfix.postfix, context);
      }

      return vectorData;
    } else {
      console.error(`GetDataValue: Invalid postfix`, postfix);
      return null;
    }

    return this;
  }

  toString(): string {
    let s = `${this.data[0]}`;
    for (let i = 1; i < this.data.length; ++i) {
      s += `, ${this.data[i]}`;
    }
    return s;
  }
}

// Used to store array and struct data
export class TypedData extends Data {
  buffer: ArrayBuffer;
  offset: number;

  readonly byteLength: number;

  constructor(data: ArrayBuffer | ArrayBufferView, typeInfo: TypeInfo,
      offset: number = 0, parent: Data | null = null, byteLength?: number) {
    super(typeInfo, parent);
    const view = ArrayBuffer.isView(data);
    this.buffer = view ? data.buffer as ArrayBuffer : data;
    this.offset = offset + (view ? data.byteOffset : 0);
    const end = parent instanceof TypedData && parent.buffer === this.buffer ?
      parent.offset + parent.byteLength : this.offset + data.byteLength - offset;
    this.byteLength = Math.min(end - this.offset, byteLength ?? Infinity);
    if (this.byteLength < 0 || offset < 0) throw new RangeError("Invalid buffer view");
  }

  private _checkRange(offset: number, size: number) {
    if (offset < this.offset || offset + size > this.offset + this.byteLength) {
      throw new RangeError("Access outside the bound buffer range");
    }
  }

  private _readHalf(offset: number, count: number): Float32Array {
    this._checkRange(offset, count * 2);
    return Float32Array.from(new Uint16Array(this.buffer, offset, count), float16ToFloat32);
  }

  clone(): Data {
    this._checkRange(this.offset, this.typeInfo.size);
    const cloned = new Uint8Array(new Uint8Array(this.buffer, this.offset, this.typeInfo.size));
    return new TypedData(cloned.buffer, this.typeInfo, 0, null);
  }

  setDataValue(exec: ExecInterface, value: Data, postfix: Expression | null, context: ExecContext): void {
    if (value === null) {
      console.log(`setDataValue: NULL data.`);
      return;
    }

    let offset = this.offset;
    let typeInfo = this.typeInfo;
    while (postfix) {
      if (postfix instanceof ArrayIndex) {
        if (typeInfo instanceof ArrayInfo) {
          const idx = postfix.index;
          if (idx instanceof LiteralExpr) {
            if (idx.value instanceof ScalarData) {
              offset += idx.value.value * typeInfo.stride;
            } else {
              console.error(`SetDataValue: Invalid index type ${idx.value}`);
              return;
            }
          } else {
            const i = exec.evalExpression(idx, context);
            if (i instanceof ScalarData) {
              offset += i.value * typeInfo.stride;
            } else {
              console.error(`SetDataValue: Unknown index type`, idx);
              return;
            }
          }
          typeInfo = typeInfo.format;
        } else {
          console.error(`SetDataValue: Type ${typeInfo.getTypeName()} is not an array`);
        }
      } else if (postfix instanceof StringExpr) {
        const member = postfix.value;
        if (typeInfo instanceof StructInfo) {
          let found = false;
          for (const m of typeInfo.members) {
            if (m.name === member) {
              offset += m.offset;
              typeInfo = m.type;
              found = true;
              break;
            }
          }
          if (!found) {
            console.error(`SetDataValue: Member ${member} not found`);
            return;
          }
        } else if (typeInfo instanceof TypeInfo) {
          const typeName = typeInfo.getTypeName();
          this._checkRange(offset, typeInfo.size);
          let element = 0;
          if (member === "x" || member === "r") {
            element = 0;
          } else if (member === "y" || member === "g") {
            element = 1;
          } else if (member === "z" || member === "b") {
            element = 2;
          } else if (member === "w" || member === "a") {
            element = 3;
          } else {
            console.error(`SetDataValue: Unknown member ${member}`);
            return;
          }
          if (!(value instanceof ScalarData)) {
            console.error(`SetDataValue: Invalid value`, value);
            return;
          }
          const v = value.value;
          if (/^vec[234]h$/.test(typeName)) {
            new Uint16Array(this.buffer, offset, Number(typeName[3]))[element] = float32ToFloat16(v);
            return;
          }
          if (typeName === "vec2f") {
            new Float32Array(this.buffer, offset, 2)[element] = v;
            return;
          } else if (typeName === "vec3f") {
            new Float32Array(this.buffer, offset, 3)[element] = v;
            return;
          } else if (typeName === "vec4f") {
            new Float32Array(this.buffer, offset, 4)[element] = v;
            return;
          } else if (typeName === "vec2i") {
            new Int32Array(this.buffer, offset, 2)[element] = v;
            return;
          } else if (typeName === "vec3i") {
            new Int32Array(this.buffer, offset, 3)[element] = v;
            return;
          } else if (typeName === "vec4i") {
            new Int32Array(this.buffer, offset, 4)[element] = v;
            return;
          } else if (typeName === "vec2u") {
            new Uint32Array(this.buffer, offset, 2)[element] = v;
            return;
          } else if (typeName === "vec3u") {
            new Uint32Array(this.buffer, offset, 3)[element] = v;
            return;
          } else if (typeName === "vec4u") {
            new Uint32Array(this.buffer, offset, 4)[element] = v;
            return;
          }
          console.error(`SetDataValue: Type ${typeName} is not a struct`);
          return;
        }
      } else {
        console.error(`SetDataValue: Unknown postfix type`, postfix);
        return;
      }
      postfix = postfix.postfix;
    }

    this.setData(exec, value, typeInfo, offset, context);
  }

  setData(exec: ExecInterface, value: Data, typeInfo: TypeInfo, offset: number, context: ExecContext): void {
    const typeName = typeInfo.getTypeName();

    this._checkRange(offset, typeInfo.size);
    if (value instanceof TypedData) {
      if (typeInfo === value.typeInfo || (typeName === value.typeInfo.getTypeName() && typeInfo.size === value.typeInfo.size)) {
        value._checkRange(value.offset, typeInfo.size);
        const x = new Uint8Array(this.buffer, offset, typeInfo.size);
        x.set(new Uint8Array(value.buffer, value.offset, typeInfo.size));
        return;
      } else {
        console.error(`SetDataValue: Type mismatch`, typeName, value.typeInfo.getTypeName());
        return;
      }
    }

    if (typeName === "f16" || /^vec[234]h$/.test(typeName) || /^mat[234]x[234]h$/.test(typeName)) {
      if (!(value instanceof ScalarData || value instanceof VectorData || value instanceof MatrixData)) {
        throw new TypeError("Expected a numeric value for half-precision storage");
      }
      const src = value.data;
      const columns = typeName.startsWith("mat") ? Number(typeName[3]) : 1;
      const rows = typeName === "f16" ? 1 : Number(typeName[typeName.length - 2]);
      const dst = new Uint16Array(this.buffer, offset, typeInfo.size / 2);
      for (let c = 0; c < columns; ++c) {
        for (let r = 0; r < rows; ++r) {
          dst[c * (rows === 3 ? 4 : rows) + r] = float32ToFloat16(src[c * rows + r]);
        }
      }
      return;
    }
    if (typeName === "f32") {
      if (value instanceof ScalarData) {
        new Float32Array(this.buffer, offset, 1)[0] = value.value;
      }
      return;
    } else if (typeName === "i32" || typeName === "atomic<i32>" || typeName === "x32") {
      if (value instanceof ScalarData) {
        new Int32Array(this.buffer, offset, 1)[0] = value.value;
      }
      return;
    } else if (typeName === "u32" || typeName === "atomic<u32>") {
      if (value instanceof ScalarData) {
        new Uint32Array(this.buffer, offset, 1)[0] = value.value;
      }
      return;
    } else if (typeName === "bool") {
      if (value instanceof ScalarData) {
        new Int32Array(this.buffer, offset, 1)[0] = value.value;
      }
      return;
    } else if (typeName === "vec2f") {
      const x = new Float32Array(this.buffer, offset, 2);
      if (value instanceof VectorData) {
        x[0] = value.data[0];
        x[1] = value.data[1];
      } else {
        x[0] = value[0];
        x[1] = value[1];
      }
      return;
    } else if (typeName === "vec3f") {
      const x = new Float32Array(this.buffer, offset, 3);
      if (value instanceof VectorData) {
        x[0] = value.data[0];
        x[1] = value.data[1];
        x[2] = value.data[2];
      } else {
        x[0] = value[0];
        x[1] = value[1];
        x[2] = value[2];
      }
      return;
    } else if (typeName === "vec4f") {
      const x = new Float32Array(this.buffer, offset, 4);
      if (value instanceof VectorData) {
        x[0] = value.data[0];
        x[1] = value.data[1];
        x[2] = value.data[2];
        x[3] = value.data[3];
      } else {
        x[0] = value[0];
        x[1] = value[1];
        x[2] = value[2];
        x[3] = value[3];
      }
      return;
    } else if (typeName === "vec2i") {
      const x = new Int32Array(this.buffer, offset, 2);
      if (value instanceof VectorData) {
        x[0] = value.data[0];
        x[1] = value.data[1];
      } else {
        x[0] = value[0];
        x[1] = value[1];
      }
      return;
    } else if (typeName === "vec3i") {
      const x = new Int32Array(this.buffer, offset, 3);
      if (value instanceof VectorData) {
        x[0] = value.data[0];
        x[1] = value.data[1];
        x[2] = value.data[2];
      } else {
        x[0] = value[0];
        x[1] = value[1];
        x[2] = value[2];
      }
      return;
    } else if (typeName === "vec4i") {
      const x = new Int32Array(this.buffer, offset, 4);
      if (value instanceof VectorData) {
        x[0] = value.data[0];
        x[1] = value.data[1];
        x[2] = value.data[2];
        x[3] = value.data[3];
      } else {
        x[0] = value[0];
        x[1] = value[1];
        x[2] = value[2];
        x[3] = value[3];
      }
      return;
    } else if (typeName === "vec2u") {
      const x = new Uint32Array(this.buffer, offset, 2);
      if (value instanceof VectorData) {
        x[0] = value.data[0];
        x[1] = value.data[1];
      } else {
        x[0] = value[0];
        x[1] = value[1];
      }
      return;
    } else if (typeName === "vec3u") {
      const x = new Uint32Array(this.buffer, offset, 3);
      if (value instanceof VectorData) {
        x[0] = value.data[0];
        x[1] = value.data[1];
        x[2] = value.data[2];
      } else {
        x[0] = value[0];
        x[1] = value[1];
        x[2] = value[2];
      }
      return;
    } else if (typeName === "vec4u") {
      const x = new Uint32Array(this.buffer, offset, 4);
      if (value instanceof VectorData) {
        x[0] = value.data[0];
        x[1] = value.data[1];
        x[2] = value.data[2];
        x[3] = value.data[3];
      } else {
        x[0] = value[0];
        x[1] = value[1];
        x[2] = value[2];
        x[3] = value[3];
      }
      return;
    } else if (typeName === "vec2b") {
      const x = new Uint32Array(this.buffer, offset, 2);
      if (value instanceof VectorData) {
        x[0] = value.data[0];
        x[1] = value.data[1];
      } else {
        x[0] = value[0];
        x[1] = value[1];
      }
      return;
    } else if (typeName === "vec3b") {
      const x = new Uint32Array(this.buffer, offset, 3);
      if (value instanceof VectorData) {
        x[0] = value.data[0];
        x[1] = value.data[1];
        x[2] = value.data[2];
      } else {
        x[0] = value[0];
        x[1] = value[1];
        x[2] = value[2];
      }
      return;
    } else if (typeName === "vec4b") {
      const x = new Uint32Array(this.buffer, offset, 4);
      if (value instanceof VectorData) {
        x[0] = value.data[0];
        x[1] = value.data[1];
        x[2] = value.data[2];
        x[3] = value.data[3];
      } else {
        x[0] = value[0];
        x[1] = value[1];
        x[2] = value[2];
        x[3] = value[3];
      }
      return;
    } else if (typeName === "mat2x2f") {
      this._writeMatrix(offset, 2, 2, value as MatrixData | number[]);
      return;
    } else if (typeName === "mat2x3f") {
      this._writeMatrix(offset, 2, 3, value as MatrixData | number[]);
      return;
    } else if (typeName === "mat2x4f") {
      this._writeMatrix(offset, 2, 4, value as MatrixData | number[]);
      return;
    } else if (typeName === "mat3x2f") {
      this._writeMatrix(offset, 3, 2, value as MatrixData | number[]);
      return;
    } else if (typeName === "mat3x3f") {
      this._writeMatrix(offset, 3, 3, value as MatrixData | number[]);
      return;
    } else if (typeName === "mat3x4f") {
      this._writeMatrix(offset, 3, 4, value as MatrixData | number[]);
      return;
    } else if (typeName === "mat4x2f") {
      this._writeMatrix(offset, 4, 2, value as MatrixData | number[]);
      return;
    } else if (typeName === "mat4x3f") {
      this._writeMatrix(offset, 4, 3, value as MatrixData | number[]);
      return;
    } else if (typeName === "mat4x4f") {
      this._writeMatrix(offset, 4, 4, value as MatrixData | number[]);
      return;
    }

    console.error(`SetData: Unknown type ${typeName}`);
  }

  getSubData(exec: ExecInterface, postfix: Expression | null, context: ExecContext): Data | null {
    // A module-scope atomic (var<storage> a: atomic<u32>) has no postfix, but the
    // atomic builtins still need its value, resolved below like a struct member.
    const isAtomic = this.typeInfo instanceof TemplateInfo && this.typeInfo.name === "atomic";
    if (postfix === null && !isAtomic && !["i32", "u32", "f32", "f16"].includes(this.typeInfo.name)) {
      return this;
    }

    let offset = this.offset;
    let typeInfo = this.typeInfo;
    while (postfix) {
      if (postfix instanceof ArrayIndex) {
        const idx = postfix.index;
        const _i = idx instanceof Expression ? exec.evalExpression(idx, context) : idx;
        let i = 0;
        if (_i instanceof ScalarData) {
          i = _i.value;
        } else if (typeof _i === "number") {
          i = _i;
        } else {
          console.error(`GetDataValue: Invalid index type`, idx);
        }
        if (typeInfo instanceof ArrayInfo) {
          offset += i * typeInfo.stride;
          typeInfo = typeInfo.format;
          this._checkRange(offset, typeInfo.size);
        } else {
          const typeName = typeInfo.getTypeName();
          // Indexing a matrix yields one column, so the offset advances by the
          // column's byte stride: 8 bytes for a 2-component column, 16 for a 3-
          // or 4-component one (a 3-component column is padded up to 16).
          const matrixColumn = (rows: number, columnType: string) => {
            const half = typeName.endsWith("h");
            offset += i * TypedData._matrixColumnStride(rows) / (half ? 2 : 1);
            typeInfo = exec.getTypeInfo(half ? "vec" + rows + "h" : columnType)!;
          };
          if (typeName === "mat4x4" || typeName === "mat4x4f" || typeName === "mat4x4h") {
            matrixColumn(4, "vec4f");
          } else if (typeName === "mat4x3" || typeName === "mat4x3f" || typeName === "mat4x3h") {
            matrixColumn(3, "vec3f");
          } else if (typeName === "mat4x2" || typeName === "mat4x2f" || typeName === "mat4x2h") {
            matrixColumn(2, "vec2f");
          } else if (typeName === "mat3x4" || typeName === "mat3x4f" || typeName === "mat3x4h") {
            matrixColumn(4, "vec4f");
          } else if (typeName === "mat3x3" || typeName === "mat3x3f" || typeName === "mat3x3h") {
            matrixColumn(3, "vec3f");
          } else if (typeName === "mat3x2" || typeName === "mat3x2f" || typeName === "mat3x2h") {
            matrixColumn(2, "vec2f");
          } else if (typeName === "mat2x4" || typeName === "mat2x4f" || typeName === "mat2x4h") {
            matrixColumn(4, "vec4f");
          } else if (typeName === "mat2x3" || typeName === "mat2x3f" || typeName === "mat2x3h") {
            matrixColumn(3, "vec3f");
          } else if (typeName === "mat2x2" || typeName === "mat2x2f" || typeName === "mat2x2h") {
            matrixColumn(2, "vec2f");
          } else if (typeName === "vec2f" || typeName === "vec3f" || typeName === "vec4f") {
            offset += i * 4;
            typeInfo = exec.getTypeInfo("f32")!;
          } else if (typeName === "vec2h" || typeName === "vec3h" || typeName === "vec4h") {
            offset += i * 2;
            typeInfo = exec.getTypeInfo("f16")!;
          } else if (typeName === "vec2b" || typeName === "vec3b" || typeName === "vec4b") {
            offset += i * 1;
            typeInfo = exec.getTypeInfo("bool")!;
          } else if (typeName === "vec2i" || typeName === "vec3i" || typeName === "vec4i") {
            offset += i * 4;
            typeInfo = exec.getTypeInfo("i32")!;
          } else if (typeName === "vec2u" || typeName === "vec3u" || typeName === "vec4u") {
            offset += i * 4;
            typeInfo = exec.getTypeInfo("u32")!;
          } else {
            console.error(`getDataValue: Type ${typeInfo.getTypeName()} is not an array`);
          }
        }
      } else if (postfix instanceof StringExpr) {
        const member = postfix.value;
        if (typeInfo instanceof StructInfo) {
          let found = false;
          for (const m of typeInfo.members) {
            if (m.name === member) {
              offset += m.offset;
              typeInfo = m.type;
              found = true;
              break;
            }
          }
          if (!found) {
            console.error(`GetDataValue: Member ${member} not found`);
            return null;
          }
        } else if (typeInfo instanceof TypeInfo) {
          const typeName = typeInfo.getTypeName();
          this._checkRange(offset, typeInfo.size);
          if (typeName === "vec2f" || typeName === "vec3f" || typeName === "vec4f" ||
              typeName === "vec2i" || typeName === "vec3i" || typeName === "vec4i" ||
              typeName === "vec2u" || typeName === "vec3u" || typeName === "vec4u" ||
              typeName === "vec2b" || typeName === "vec3b" || typeName === "vec4b" ||
              typeName === "vec2h" || typeName === "vec3h" || typeName === "vec4h" ||
              typeName === "vec2" || typeName === "vec3" || typeName === "vec4") {

            if (member.length > 0 && member.length < 5) {
              let formatName = "f32";
              let formatSuffix = "f";
              const value: number[] = [];
              for (let i = 0; i < member.length; ++i) {
                const m = member[i].toLowerCase();
                let element = 0;
                if (m === "x" || m === "r") {
                  element = 0;
                } else if (m === "y" || m === "g") {
                  element = 1;
                } else if (m === "z" || m === "b") {
                  element = 2;
                } else if (m === "w" || m === "a") {
                  element = 3;
                } else {
                  console.error(`Unknown member ${member}`);
                  return null;
                }

                if (member.length === 1) {
                  if (typeName.endsWith("f")) {
                    if (this.buffer.byteLength < (offset + element * 4 + 4)) {
                      console.log("Insufficient buffer data");
                      return null;
                    }
                    return new ScalarData(new Float32Array(this.buffer, offset + element * 4, 1), exec.getTypeInfo("f32")!, this);
                  } else if (typeName.endsWith("h")) {
                    return new ScalarData(this._readHalf(offset + element * 2, 1), exec.getTypeInfo("f16")!, this);
                  } else if (typeName.endsWith("i")) {
                    return new ScalarData(new Int32Array(this.buffer, offset + element * 4, 1), exec.getTypeInfo("i32")!, this);
                  } else if (typeName.endsWith("b")) {
                    return new ScalarData(new Int32Array(this.buffer, offset + element * 4, 1), exec.getTypeInfo("bool")!, this);
                  } else if (typeName.endsWith("u")) {
                    return new ScalarData(new Uint32Array(this.buffer, offset + element * 4, 1), exec.getTypeInfo("u32")!, this);
                  }
                }

                if (typeName.endsWith("h")) {
                  formatSuffix = "h";
                  value.push(this._readHalf(offset + element * 2, 1)[0]);
                } else if (typeName === "vec2f") {
                  value.push(new Float32Array(this.buffer, offset, 2)[element]);
                } else if (typeName === "vec3f") {
                  if ((offset + 12) > this.buffer.byteLength) {
                    console.log("Insufficient buffer data");
                    return null;
                  }
                  const fa = new Float32Array(this.buffer, offset, 3);
                  value.push(fa[element]);
                } else if (typeName === "vec4f") {
                  value.push(new Float32Array(this.buffer, offset, 4)[element]);
                } else if (typeName === "vec2i") {
                  formatName = "i32";
                  formatSuffix = "i";
                  value.push(new Int32Array(this.buffer, offset, 2)[element]);
                } else if (typeName === "vec3i") {
                  formatName = "i32";
                  formatSuffix = "i";
                  value.push(new Int32Array(this.buffer, offset, 3)[element]);
                } else if (typeName === "vec4i") {
                  formatName = "i32";
                  formatSuffix = "i";
                  value.push(new Int32Array(this.buffer, offset, 4)[element]);
                } else if (typeName === "vec2u") {
                  formatName = "u32";
                  formatSuffix = "u";
                  const ua = new Uint32Array(this.buffer, offset, 2);
                  value.push(ua[element]);
                } else if (typeName === "vec3u") {
                  formatName = "u32";
                  formatSuffix = "u";
                  value.push(new Uint32Array(this.buffer, offset, 3)[element]);
                } else if (typeName === "vec4u") {
                  formatName = "u32";
                  formatSuffix = "u";
                  value.push(new Uint32Array(this.buffer, offset, 4)[element]);
                }
              }

              if (value.length === 2) {
                typeInfo = exec.getTypeInfo(`vec2${formatSuffix}`)!;
              } else if (value.length === 3) {
                typeInfo = exec.getTypeInfo(`vec3${formatSuffix}`)!;
              } else if (value.length === 4) {
                typeInfo = exec.getTypeInfo(`vec4${formatSuffix}`)!;
              } else {
                console.error(`GetDataValue: Invalid vector length ${value.length}`);
              }

              return new VectorData(value, typeInfo, null);
            } else {
              console.error(`GetDataValue: Unknown member ${member}`);
              return null;
            }
          }

          console.error(`GetDataValue: Type ${typeName} is not a struct`);
          return null;
        }
      } else {
        console.error(`GetDataValue: Unknown postfix type`, postfix);
        return null;
      }

      postfix = postfix.postfix;
    }

    const typeName = typeInfo.getTypeName();

    this._checkRange(offset, typeInfo.size);
    if (typeName === "f16") {
      return new ScalarData(this._readHalf(offset, 1), typeInfo, this);
    } else if (/^vec[234]h$/.test(typeName)) {
      const vec = new VectorData(this._readHalf(offset, Number(typeName[3])), typeInfo, this);
      vec.halfOffset = offset;
      return vec;
    } else if (typeName === "f32") {
      return new ScalarData(new Float32Array(this.buffer, offset, 1), typeInfo, this);
    } else if (typeName === "i32") {
      return new ScalarData(new Int32Array(this.buffer, offset, 1), typeInfo, this);
    } else if (typeName === "u32") {
      return new ScalarData(new Uint32Array(this.buffer, offset, 1), typeInfo, this);
    } else if (typeName === "vec2f") {
      return new VectorData(new Float32Array(this.buffer, offset, 2), typeInfo, this);
    } else if (typeName === "vec3f") {
      return new VectorData(new Float32Array(this.buffer, offset, 3), typeInfo, this);
    } else if (typeName === "vec4f") {
      return new VectorData(new Float32Array(this.buffer, offset, 4), typeInfo, this);
    } else if (typeName === "vec2i") {
      return new VectorData(new Int32Array(this.buffer, offset, 2), typeInfo, this);
    } else if (typeName === "vec3i") {
      return new VectorData(new Int32Array(this.buffer, offset, 3), typeInfo, this);
    } else if (typeName === "vec4i") {
      return new VectorData(new Int32Array(this.buffer, offset, 4), typeInfo, this);
    } else if (typeName === "vec2u") {
      return new VectorData(new Uint32Array(this.buffer, offset, 2), typeInfo, this);
    } else if (typeName === "vec3u") {
      return new VectorData(new Uint32Array(this.buffer, offset, 3), typeInfo, this);
    } else if (typeName === "vec4u") {
      return new VectorData(new Uint32Array(this.buffer, offset, 4), typeInfo, this);
    }

    if (typeInfo instanceof TemplateInfo && typeInfo.name === "atomic") {
      if (typeInfo.format?.name === "u32") {
        return new ScalarData(new Uint32Array(this.buffer, offset, 1)[0], typeInfo.format, this);
      } else if (typeInfo.format?.name === "i32") {
        return new ScalarData(new Int32Array(this.buffer, offset, 1)[0], typeInfo.format, this);
      } else if (typeInfo.format?.name === "vec2u" ||
          (typeInfo.format?.name === "vec2" && (typeInfo.format as TemplateInfo).format?.name === "u32")) {
        // atomic<vec2<u32>> (atomic_vec2u_min_max), viewed in place.
        return new VectorData(new Uint32Array(this.buffer, offset, 2), exec.getTypeInfo("vec2u")!, this);
      } else {
        console.error(`GetDataValue: Invalid atomic format ${typeInfo.format?.name}`);
        return null;
      }
    }

    return new TypedData(this.buffer, typeInfo, offset, this);
  }

  // A matrix in a buffer is stored column by column, and each column is a
  // vector with that vector's alignment: a 3-component column occupies 16
  // bytes, not 12. So matNx3 has a padding float after every column and cannot
  // be treated as one contiguous run of values, while matNx2 (8-byte columns)
  // and matNx4 (16-byte columns) can.
  static _matrixColumnStride(rows: number): number {
    return rows === 2 ? 8 : 16;
  }

  private _matrixColumn(offset: number, column: number, rows: number): Float32Array {
    return new Float32Array(this.buffer, offset + column * TypedData._matrixColumnStride(rows), rows);
  }

  // Read a matrix out of the buffer into a tightly packed, column-major array.
  private _readMatrix(offset: number, columns: number, rows: number): Float32Array {
    const out = new Float32Array(columns * rows);
    for (let c = 0; c < columns; ++c) {
      out.set(this._matrixColumn(offset, c, rows), c * rows);
    }
    return out;
  }

  // Write a tightly packed, column-major matrix into the buffer's padded layout.
  private _writeMatrix(offset: number, columns: number, rows: number,
      value: MatrixData | number[] | Float32Array): void {
    const src = value instanceof MatrixData ? value.data : value;
    for (let c = 0; c < columns; ++c) {
      const column = this._matrixColumn(offset, c, rows);
      for (let r = 0; r < rows; ++r) {
        column[r] = src[c * rows + r];
      }
    }
  }

  toArray(): number[] | Float32Array | Int32Array | Uint32Array | null {
    const typeName = this.typeInfo.getTypeName();

    this._checkRange(this.offset, this.typeInfo.size);
    if (typeName === "f16" || /^vec[234]h$/.test(typeName)) {
      return this._readHalf(this.offset, this.typeInfo.size / 2);
    } else if (/^mat[234]x[234]h$/.test(typeName)) {
      const rows = Number(typeName[5]), columns = Number(typeName[3]);
      const result = new Float32Array(rows * columns);
      for (let c = 0; c < columns; ++c) {
        result.set(this._readHalf(this.offset + c * TypedData._matrixColumnStride(rows) / 2, rows), c * rows);
      }
      return result;
    } else if (typeName === "f32") {
      return new Float32Array(this.buffer, this.offset, 1);
    } else if (typeName === "i32" || typeName === "atomic<i32>" || typeName === "x32") {
      return new Int32Array(this.buffer, this.offset, 1);
    } else if (typeName === "u32" || typeName === "atomic<u32>") {
      return new Uint32Array(this.buffer, this.offset, 1);
    } else if (typeName === "bool") {
      return new Int32Array(this.buffer, this.offset, 1);
    } else if (typeName === "vec2f") {
      return new Float32Array(this.buffer, this.offset, 2);
    } else if (typeName === "vec3f") {
      return new Float32Array(this.buffer, this.offset, 3);
    } else if (typeName === "vec4f") {
      return new Float32Array(this.buffer, this.offset, 4);
    } else if (typeName === "vec2i") {
      return new Int32Array(this.buffer, this.offset, 2);
    } else if (typeName === "vec3i") {
      return new Int32Array(this.buffer, this.offset, 3);
    } else if (typeName === "vec4i") {
      return new Int32Array(this.buffer, this.offset, 4);
    } else if (typeName === "vec2u") {
      return new Uint32Array(this.buffer, this.offset, 2);
    } else if (typeName === "vec3u") {
      return new Uint32Array(this.buffer, this.offset, 3);
    } else if (typeName === "vec4u") {
      return new Uint32Array(this.buffer, this.offset, 4);
    } else if (typeName === "vec2b") {
      return new Uint32Array(this.buffer, this.offset, 2);
    } else if (typeName === "vec3b") {
      return new Uint32Array(this.buffer, this.offset, 3);
    } else if (typeName === "vec4b") {
      return new Uint32Array(this.buffer, this.offset, 4);
    } else if (typeName === "mat2x2f") {
      return this._readMatrix(this.offset, 2, 2);
    } else if (typeName === "mat2x3f") {
      return this._readMatrix(this.offset, 2, 3);
    } else if (typeName === "mat2x4f") {
      return this._readMatrix(this.offset, 2, 4);
    } else if (typeName === "mat3x2f") {
      return this._readMatrix(this.offset, 3, 2);
    } else if (typeName === "mat3x3f") {
      return this._readMatrix(this.offset, 3, 3);
    } else if (typeName === "mat3x4f") {
      return this._readMatrix(this.offset, 3, 4);
    } else if (typeName === "mat4x2f") {
      return this._readMatrix(this.offset, 4, 2);
    } else if (typeName === "mat4x3f") {
      return this._readMatrix(this.offset, 4, 3);
    } else if (typeName === "mat4x4f") {
      return this._readMatrix(this.offset, 4, 4);
    }

    return null;
  }

  toString(): string {
    let s = "";
    if (this.typeInfo instanceof ArrayInfo) {
      if (this.typeInfo.format.name === "f32") {
        const fa = new Float32Array(this.buffer, this.offset, Math.floor(this.byteLength / 4));
        s = `[${fa[0]}`;
        for (let i = 1; i < fa.length; ++i) {
          s += `, ${fa[i]}`;
        }
      } else if (this.typeInfo.format.name === "i32") {
        const fa = new Int32Array(this.buffer, this.offset, Math.floor(this.byteLength / 4));
        s = `[${fa[0]}`;
        for (let i = 1; i < fa.length; ++i) {
          s += `, ${fa[i]}`;
        }
      } else if (this.typeInfo.format.name === "u32") {
        const fa = new Uint32Array(this.buffer, this.offset, Math.floor(this.byteLength / 4));
        s = `[${fa[0]}`;
        for (let i = 1; i < fa.length; ++i) {
          s += `, ${fa[i]}`;
        }
      } else if (this.typeInfo.format.name === "vec2f") {
        const fa = new Float32Array(this.buffer, this.offset, Math.floor(this.byteLength / 4));
        s = `[${fa[0]}, ${fa[1]}]`;
        for (let i = 1; i < fa.length / 2; ++i) {
          s += `, [${fa[i * 2]}, ${fa[i * 2 + 1]}]`;
        }
      } else if (this.typeInfo.format.name === "vec3f") {
        const fa = new Float32Array(this.buffer, this.offset, Math.floor(this.byteLength / 4));
        s = `[${fa[0]}, ${fa[1]}, ${fa[2]}]`;
        for (let i = 4; i < fa.length; i += 4) {
          s += `, [${fa[i]}, ${fa[i + 1]}, ${fa[i + 2]}]`;
        }
      } else if (this.typeInfo.format.name === "vec4f") {
        const fa = new Float32Array(this.buffer, this.offset, Math.floor(this.byteLength / 4));
        s = `[${fa[0]}, ${fa[1]}, ${fa[2]}, ${fa[3]}]`;
        for (let i = 4; i < fa.length; i += 4) {
          s += `, [${fa[i]}, ${fa[i + 1]}, ${fa[i + 2]}, ${fa[i + 3]}]`;
        }
      } else {
        s = `[...]`;
      }
    } else if (this.typeInfo instanceof StructInfo) {
      s += `{...}`;
    } else {
      s = `[...]`;
    }
    return s;
  }
}

// A bound sampler. Holds the GPUSamplerDescriptor so sampling builtins can
// honor the compare function, filter modes, and address modes. All fields are
// optional. Sampling defaults to nearest filtering and clamp-to-edge. The
// compare function defaults to "less-equal" (typical for shadow maps).
export class SamplerData extends Data {
  fromTable = false;
  descriptor: Record<string, unknown>;

  constructor(descriptor: Record<string, unknown>, typeInfo: TypeInfo) {
    super(typeInfo, null);
    this.descriptor = descriptor ?? {};
  }

  clone(): Data {
    return Object.assign(new SamplerData(this.descriptor, this.typeInfo), {fromTable: this.fromTable});
  }

  // A sampler variable evaluated as a plain expression (e.g. passed as a
  // user-function argument) resolves to itself.
  getSubData(exec: ExecInterface, postfix: Expression | null, context: ExecContext): Data | null {
    if (postfix) {
      console.error(`getSubData: Sampler data does not support postfix`, postfix);
      return null;
    }

    return this;
  }
}

export class TextureData extends Data {
  fromTable = false;
  filterable?: boolean;
  data: Array<ArrayBuffer | Float32Array | Uint32Array | Int32Array | Uint8Array | Int8Array>;
  descriptor: Object;
  view: Object | null;

  constructor(data: Array<ArrayBuffer | Float32Array | Uint32Array | Int32Array | Uint8Array | Int8Array>,
      typeInfo: TypeInfo, descriptor: Object, view: Object | null) {
      super(typeInfo, null);
      this.data = data;
      this.descriptor = descriptor;
      this.view = view;
  }

  clone(): Data {
    return Object.assign(new TextureData(this.data, this.typeInfo, this.descriptor, this.view),
      {fromTable: this.fromTable, filterable: this.filterable});
  }

  // A texture variable evaluated as a plain expression (e.g. passed as a
  // user-function argument) resolves to itself.
  getSubData(exec: ExecInterface, postfix: Expression | null, context: ExecContext): Data | null {
    if (postfix) {
      console.error(`getSubData: Texture data does not support postfix`, postfix);
      return null;
    }

    return this;
  }

  private _extent(axis: number, key: string): number {
    const size = this.descriptor["size"];
    return (Array.isArray(size) ? size[axis] : size?.[key]) ?? 1;
  }

  get width(): number {
    return Math.max(1, this._extent(0, "width") >> (this.view?.["baseMipLevel"] ?? 0));
  }

  get height(): number {
    return Math.max(1, this._extent(1, "height") >> (this.view?.["baseMipLevel"] ?? 0));
  }

  get depthOrArrayLayers(): number {
    const depth = this._extent(2, "depthOrArrayLayers");
    if (this.dimension === "3d") return Math.max(1, depth >> (this.view?.["baseMipLevel"] ?? 0));
    if (this.view?.["arrayLayerCount"] !== undefined) return this.view["arrayLayerCount"];
    if (this.view?.["dimension"] === "2d") return 1;
    if (this.view?.["dimension"] === "cube") return 6;
    return depth - (this.view?.["baseArrayLayer"] ?? 0);
  }

  get format(): string {
    return this.view?.["format"] ?? this.descriptor["format"] ?? "rgba8unorm";
  }

  get sampleCount(): number {
    if (this.descriptor) {
      return this.descriptor["sampleCount"] ?? 1;
    }
    return 1;
  }

  get mipLevelCount(): number {
    return this.view?.["mipLevelCount"] ??
      ((this.descriptor["mipLevelCount"] ?? 1) - (this.view?.["baseMipLevel"] ?? 0));
  }

  get dimension(): string {
    if (this.descriptor) {
      return this.descriptor["dimension"] ?? "2d";
    }
    return "2d";
  }

  getMipLevelSize(level: number): number[] {
    if (level < 0 || level >= this.mipLevelCount) {
      return [0, 0, 0];
    }

    const size = [this.width, this.height, this.depthOrArrayLayers];
    for (let i = 0; i < (this.dimension === "3d" ? 3 : 2); ++i) {
      size[i] = Math.max(1, size[i] >> level);
    }

    return size;
  }

  get texelByteSize(): number {
    const format = this.format;
    const formatInfo = TextureFormatInfo[format];
    if (!formatInfo) {
      return 0;
    }
    if (formatInfo.isDepthStencil) {
      return 4; // depth textures have r32float imageData
    }
    return formatInfo.bytesPerBlock;
  }

  get bytesPerRow(): number {
    const width = this.width;
    const texelByteSize = this.texelByteSize;
    //return (width * texelByteSize + 255) & ~0xff; // bytesPerRow is aligned to a multiple of 256 bytes
    return width * texelByteSize;
  }

  get isDepthStencil(): boolean {
    const format = this.format;
    const formatInfo = TextureFormatInfo[format];
    if (!formatInfo) {
      return false;
    }
    return formatInfo.isDepthStencil;
  }

  get swizzle(): string {
    if (this.view) {
      return this.view["swizzle"] ?? "rgba";
    }
    return "rgba";
  }

  getGpuSize(): number {
    const format = this.format;
    const formatInfo = TextureFormatInfo[format];
    const width = this.width;
    if (!format || width <= 0 || !formatInfo) {
      return -1;
    }

    const height = this.height;
    const depthOrArrayLayers = this.depthOrArrayLayers;
    const dimension = this.dimension;
    const blockWidth = width / formatInfo.blockWidth;
    const blockHeight = dimension === "1d" ? 1 : height / formatInfo.blockHeight;
    const bytesPerBlock = formatInfo.bytesPerBlock;

    return blockWidth * blockHeight * bytesPerBlock * depthOrArrayLayers;
  }

  applySwizzle(raw: number[] | null) : number[] | null{
    if (raw == null) return null;

    const rgba = [raw[0] ?? 0, raw[1] ?? 0, raw[2] ?? 0, raw[3] ?? 1];
    const sw = this.swizzle.toLowerCase();
    if (sw === "rgba") {
      return rgba;
    }
    const map: Record<string, number> = {
      'r': rgba[0], 'g': rgba[1], 'b': rgba[2], 'a': rgba[3], '0': 0, '1': 1
    };
    return [map[sw[0]] ?? rgba[0], map[sw[1]] ?? rgba[1], map[sw[2]] ?? rgba[2], map[sw[3]] ?? rgba[3]];
  }

  // The bytes of a mip level. A typed array is viewed in place rather than
  // copied, so writes reach the caller's data.
  _mipBytes(mipLevel: number): Uint8Array {
    const buffer = this.data[mipLevel + (this.view?.["baseMipLevel"] ?? 0)];
    return ArrayBuffer.isView(buffer)
        ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
        : new Uint8Array(buffer);
  }

  getPixel(x: number, y: number, z: number = 0, mipLevel: number = 0): number[] | null {
    const texelByteSize = this.texelByteSize;
    const [width, height, layers] = this.getMipLevelSize(mipLevel);
    if (x < 0 || x >= width || y < 0 || y >= height || z < 0 || z >= layers) return null;
    const bytesPerRow = width * texelByteSize;
    z += this.view?.["baseArrayLayer"] ?? 0;
    const imageData = this._mipBytes(mipLevel);
    const raw = getTexturePixel(imageData, x, y, z, 0, height, bytesPerRow, texelByteSize, this.format);
    return this.applySwizzle(raw);
  }

  setPixel(x: number, y: number, z: number, mipLevel: number, value: number[]): void {
    const texelByteSize = this.texelByteSize;
    const [width, height, layers] = this.getMipLevelSize(mipLevel);
    if (x < 0 || x >= width || y < 0 || y >= height || z < 0 || z >= layers) return;
    const bytesPerRow = width * texelByteSize;
    z += this.view?.["baseArrayLayer"] ?? 0;
    const imageData = this._mipBytes(mipLevel);
    setTexturePixel(imageData, x, y, z, 0, height, bytesPerRow, texelByteSize, this.format, value);
  }
}

// The value of a binding_array<T, N> variable: the resources bound to each of
// its elements. An element that wasn't bound is null.
export class BindingArrayData extends Data {
  elements: Array<Data | null>;

  constructor(elements: Array<Data | null>, typeInfo: TypeInfo) {
    super(typeInfo, null);
    this.elements = elements;
  }

  clone(): Data {
    return new BindingArrayData(this.elements, this.typeInfo);
  }

  getSubData(exec: ExecInterface, postfix: Expression | null, context: ExecContext): Data | null {
    if (!postfix) {
      return this;
    }
    if (!(postfix instanceof ArrayIndex)) {
      console.error(`getSubData: binding_array only supports indexing`, postfix);
      return null;
    }
    const index = exec.evalExpression(postfix.index, context);
    if (!(index instanceof ScalarData)) {
      console.error(`getSubData: Invalid binding_array index`);
      return null;
    }
    const i = Math.floor(index.value);
    const element = this.elements[i] ?? null;
    if (element === null) {
      console.error(`getSubData: binding_array element ${i} is not bound`);
      return null;
    }
    return element.getSubData(exec, postfix.postfix, context);
  }

  toString(): string {
    return `${this.typeInfo.getTypeName()}[${this.elements.length}]`;
  }
}

// The value of a subgroup matrix. WgslExec runs one invocation at a time, so
// each invocation holds the whole matrix rather than its share of it; the
// subgroup matrix builtins are uniform across the subgroup, so every
// invocation computes the same result. The elements are stored row-major.
export class SubgroupMatrixData extends Data {
  data: number[];

  constructor(data: number[], typeInfo: TypeInfo) {
    super(typeInfo, null);
    this.data = data;
  }

  get columns(): number {
    return (this.typeInfo as SubgroupMatrixInfo).columns;
  }

  get rows(): number {
    return (this.typeInfo as SubgroupMatrixInfo).rows;
  }

  clone(): Data {
    return new SubgroupMatrixData([...this.data], this.typeInfo);
  }

  getSubData(exec: ExecInterface, postfix: Expression | null, context: ExecContext): Data | null {
    if (postfix) {
      console.error(`getSubData: subgroup matrix elements can't be accessed directly`, postfix);
      return null;
    }
    return this;
  }

  setDataValue(exec: ExecInterface, value: Data, postfix: Expression | null, context: ExecContext): void {
    if (postfix || !(value instanceof SubgroupMatrixData) || value.data.length !== this.data.length) {
      console.error(`setDataValue: Invalid subgroup matrix assignment`);
      return;
    }
    this.data = [...value.data];
  }

  toString(): string {
    return `${this.typeInfo.getTypeName()}(${this.data.join(", ")})`;
  }
}
