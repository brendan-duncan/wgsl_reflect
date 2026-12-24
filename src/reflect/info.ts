import { Attribute } from "../wgsl_ast.js";

export class TypeInfo {
  name: string;
  attributes: Attribute[] | null;
  size: number;

  constructor(name: string, attributes: Attribute[] | null) {
    this.name = name;
    this.attributes = attributes;
    this.size = 0;
  }

  get isArray(): boolean {
    return false;
  }

  get isStruct(): boolean {
    return false;
  }

  get isTemplate(): boolean {
    return false;
  }

  get isPointer(): boolean {
    return false;
  }

  getTypeName(): string {
    return this.name;
  }
}

export class MemberInfo {
  name: string;
  type: TypeInfo;
  attributes: Attribute[] | null;
  offset: number;
  size: number;
  /// The text of the comments attached to the declaration, without the comment
  /// markers, or null if it has none.
  comment: string | null = null;

  constructor(
    name: string,
    type: TypeInfo,
    attributes: Attribute[] | null
  ) {
    this.name = name;
    this.type = type;
    this.attributes = attributes;
    this.offset = 0;
    this.size = 0;
  }

  get isArray(): boolean {
    return this.type.isArray;
  }

  get isStruct(): boolean {
    return this.type.isStruct;
  }

  get isTemplate(): boolean {
    return this.type.isTemplate;
  }

  get align(): number {
    return this.type.isStruct ? (this.type as StructInfo).align : 0;
  }

  get members(): MemberInfo[] | null {
    return this.type.isStruct ? (this.type as StructInfo).members : null;
  }

  get format(): TypeInfo | null {
    return this.type.isArray
      ? (this.type as ArrayInfo).format
      : this.type.isTemplate
      ? (this.type as TemplateInfo).format
      : null;
  }

  get count(): number {
    return this.type.isArray ? (this.type as ArrayInfo).count : 0;
  }

  get stride(): number {
    return this.type.isArray ? (this.type as ArrayInfo).stride : this.size;
  }
}

export class StructInfo extends TypeInfo {
  members: MemberInfo[] = [];
  align: number = 0;
  startLine: number = -1;
  endLine: number = -1;
  inUse: boolean = false;
  /// The text of the comments attached to the declaration, without the comment
  /// markers, or null if it has none.
  comment: string | null = null;

  constructor(name: string, attributes: Attribute[] | null) {
    super(name, attributes);
  }

  get isStruct(): boolean {
    return true;
  }
}

export class ArrayInfo extends TypeInfo {
  format: TypeInfo;
  count: number;
  stride: number;

  constructor(name: string, attributes: Attribute[] | null) {
    super(name, attributes);
    this.count = 0;
    this.stride = 0;
  }

  get isArray(): boolean {
    return true;
  }

  getTypeName(): string {
    return `array<${this.format.getTypeName()}, ${this.count}>`;
  }
}

// binding_array<T, N> (sized_binding_array): N textures or samplers bound to a
// single binding. The count is 0 for an unsized binding array. It is an opaque
// resource, so it has no size or stride.
export class BindingArrayInfo extends ArrayInfo {
  constructor(attributes: Attribute[] | null) {
    super("binding_array", attributes);
  }

  getTypeName(): string {
    const format = this.format?.getTypeName() ?? "";
    return this.count > 0 ? `binding_array<${format}, ${this.count}>` : `binding_array<${format}>`;
  }
}

// buffer<N> or buffer (buffer_view): N bytes of opaque storage that is accessed
// by reinterpreting it with bufferView or bufferArrayView. The size of a
// runtime-sized buffer is 0.
export class BufferInfo extends TypeInfo {
  constructor(size: number, attributes: Attribute[] | null) {
    super("buffer", attributes);
    this.size = size;
  }

  get isRuntimeSized(): boolean {
    return this.size === 0;
  }

  getTypeName(): string {
    return this.size > 0 ? `buffer<${this.size}>` : "buffer";
  }
}

// subgroup_matrix_left<T, K, M>, subgroup_matrix_right<T, N, K>, or
// subgroup_matrix_result<T, N, M> (chromium_experimental_subgroup_matrix): a
// matrix of `columns` x `rows` elements of type T held cooperatively by a
// subgroup. It is an opaque value with no memory layout.
export class SubgroupMatrixInfo extends TypeInfo {
  kind: string; // "left", "right", or "result"
  format: TypeInfo;
  columns: number;
  rows: number;

  constructor(kind: string, format: TypeInfo, columns: number, rows: number, attributes: Attribute[] | null) {
    super(`subgroup_matrix_${kind}`, attributes);
    this.kind = kind;
    this.format = format;
    this.columns = columns;
    this.rows = rows;
  }

  getTypeName(): string {
    return `${this.name}<${this.format.getTypeName()}, ${this.columns}, ${this.rows}>`;
  }
}

export class PointerInfo extends TypeInfo {
  format: TypeInfo;
  constructor(name: string, format: TypeInfo, attributes: Attribute[] | null) {
    super(name, attributes);
    this.format = format;
  }

  get isPointer(): boolean {
    return true;
  }

  getTypeName(): string {
    return `&${this.format.getTypeName()}`;
  }
}

export class TemplateInfo extends TypeInfo {
  format: TypeInfo | null;
  access: string;
  constructor(
    name: string,
    format: TypeInfo | null,
    attributes: Attribute[] | null,
    access: string
  ) {
    super(name, attributes);
    this.format = format;
    this.access = access;
  }

  get isTemplate(): boolean {
    return true;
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
}

export enum ResourceType {
  Uniform,
  Storage,
  Immediate,
  Texture,
  Sampler,
  StorageTexture,
  TexelBuffer,
  InputAttachment,
  PixelLocal,
}

export class VariableInfo {
  attributes: Attribute[] | null;
  name: string;
  type: TypeInfo;
  group: number;
  binding: number;
  resourceType: ResourceType;
  access: string;
  relations: Array<VariableInfo> | null = null;
  /// The text of the comments attached to the declaration, without the comment
  /// markers, or null if it has none.
  comment: string | null = null;

  constructor(
    name: string,
    type: TypeInfo,
    group: number,
    binding: number,
    attributes: Attribute[] | null,
    resourceType: ResourceType,
    access: string
  ) {
    this.name = name;
    this.type = type;
    this.group = group;
    this.binding = binding;
    this.attributes = attributes;
    this.resourceType = resourceType;
    this.access = access;
  }

  get isArray(): boolean {
    return this.type.isArray;
  }

  get isStruct(): boolean {
    return this.type.isStruct;
  }

  get isTemplate(): boolean {
    return this.type.isTemplate;
  }

  get size(): number {
    return this.type.size;
  }

  get align(): number {
    return this.type.isStruct ? (this.type as StructInfo).align : 0;
  }

  get members(): MemberInfo[] | null {
    return this.type.isStruct ? (this.type as StructInfo).members : null;
  }

  get format(): TypeInfo | null {
    return this.type.isArray
      ? (this.type as ArrayInfo).format
      : this.type.isTemplate
      ? (this.type as TemplateInfo).format
      : null;
  }

  get count(): number {
    return this.type.isArray ? (this.type as ArrayInfo).count : 0;
  }

  get stride(): number {
    return this.type.isArray ? (this.type as ArrayInfo).stride : this.size;
  }
}

export class AliasInfo {
  name: string;
  type: TypeInfo;
  /// The text of the comments attached to the declaration, without the comment
  /// markers, or null if it has none.
  comment: string | null = null;

  constructor(name: string, type: TypeInfo) {
    this.name = name;
    this.type = type;
  }
}

export class InputInfo {
  name: string;
  type: TypeInfo | null;
  locationType: string;
  location: number | string;
  interpolation: string | null;

  constructor(
    name: string,
    type: TypeInfo | null,
    locationType: string,
    location: number | string
  ) {
    this.name = name;
    this.type = type;
    this.locationType = locationType;
    this.location = location;
    this.interpolation = null;
  }
}

export class OutputInfo {
  depthMode: string | null = null;
  blendSrc: number | null = null;
  name: string;
  type: TypeInfo | null;
  locationType: string;
  location: number | string;

  constructor(
    name: string,
    type: TypeInfo | null,
    locationType: string,
    location: number | string
  ) {
    this.name = name;
    this.type = type;
    this.locationType = locationType;
    this.location = location;
  }
}

export class OverrideInfo {
  name: string;
  type: TypeInfo | null;
  attributes: Attribute[] | null;
  id: number;
  /// The text of the comments attached to the declaration, without the comment
  /// markers, or null if it has none.
  comment: string | null = null;

  constructor(
    name: string,
    type: TypeInfo | null,
    attributes: Attribute[] | null,
    id: number
  ) {
    this.name = name;
    this.type = type;
    this.attributes = attributes;
    this.id = id;
  }
}

export class ArgumentInfo {
  name: string;
  type: TypeInfo;
  attributes: Attribute[] | null;
  /// The text of the comments attached to the declaration, without the comment
  /// markers, or null if it has none.
  comment: string | null = null;

  constructor(
    name: string,
    type: TypeInfo,
    attributes: Attribute[] | null
  ) {
    this.name = name;
    this.type = type;
    this.attributes = attributes;
  }
}

export class FunctionInfo {
  name: string;
  stage: string | null = null;
  inputs: InputInfo[] = [];
  outputs: OutputInfo[] = [];
  arguments: ArgumentInfo[] = [];
  returnType: TypeInfo | null = null;
  resources: VariableInfo[] = [];
  immediates: VariableInfo[] = [];
  overrides: OverrideInfo[] = [];
  attributes: Attribute[] | null;
  /// The [x, y, z] of the @workgroup_size attribute, or null if the function
  /// doesn't have one. Omitted dimensions are 1, as are dimensions given by an
  /// override with no default value, whose size is only known at pipeline
  /// creation; check `overrides` to see if the size depends on one.
  workgroupSize: [number, number, number] | null = null;
  startLine: number = -1;
  endLine: number = -1;
  inUse: boolean = false;
  /// The text of the comments attached to the declaration, without the comment
  /// markers, or null if it has none.
  comment: string | null = null;
  calls: Set<FunctionInfo> = new Set();
  /// True if the function, or a function it calls, uses the bindless resource
  /// table (getResource or hasResource). The pipeline layout of an entry point
  /// that uses it must set usesResourceTable.
  usesResourceTable: boolean = false;
  /// The resource types the function, or a function it calls, accesses in the
  /// resource table with getResource<T> or hasResource<T>.
  resourceTableTypes: TypeInfo[] = [];

  constructor(name: string, stage: string | null = null, attributes: Attribute[] | null) {
    this.name = name;
    this.stage = stage;
    this.attributes = attributes;
  }
}

export class EntryFunctions {
  vertex: FunctionInfo[] = [];
  fragment: FunctionInfo[] = [];
  compute: FunctionInfo[] = [];
}
