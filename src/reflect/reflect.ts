/**
 * @author Brendan Duncan / https://github.com/brendan-duncan
 */
import { TokenTypes } from "../wgsl_scanner.js";
import { Type, Struct, Alias, Override, Var, Node, Function, VariableExpr, CreateExpr,
    Let, Const, Expression, CallExpr, Call, Argument, Member, Attribute, ArrayType, SamplerType,
    TemplateType, PointerType, BufferType, BindingArrayType, SubgroupMatrixType } from "../wgsl_ast.js";
import { _BlockStart, _BlockEnd } from "../wgsl_ast.js";
import { FunctionInfo, VariableInfo, AliasInfo, OverrideInfo, PointerInfo,
  StructInfo, TypeInfo, MemberInfo, ArrayInfo, TemplateInfo, BufferInfo, BindingArrayInfo, SubgroupMatrixInfo, OutputInfo,
  InputInfo, ArgumentInfo, ResourceType, EntryFunctions } from "./info.js";
import { isArray } from "../utils/cast.js";
import { attributeNumber, moduleConstants, workgroupSizeOf } from "../utils/const_expr.js";
 
class _FunctionResources {
  node: Function;
  // Keep the original order of first use, including calls interleaved with references.
  dependencies = new Set<VariableInfo | _FunctionResources>();
  types = new Set<Type>();
  overrides = new Set<OverrideInfo>();
  table = new Map<string, TypeInfo>();
  callers: _FunctionResources[] = [];
  pending = 0;
  info: FunctionInfo | null = null;
  constructor(node: Function) {
    this.node = node;
  }
}

class _TypeSize {
  align: number;
  size: number;

  constructor(align: number, size: number) {
    this.align = align;
    this.size = size;
  }
}

export class Reflect {
  /// All top-level uniform vars in the shader.
  uniforms: VariableInfo[] = [];
  /// All top-level storage vars in the shader.
  storage: VariableInfo[] = [];
  /// All top-level immediate buffer vars in the shader.
  immediates: VariableInfo[] = [];
  /// All top-level texture vars in the shader;
  textures: VariableInfo[] = [];
  // All top-level sampler vars in the shader.
  samplers: VariableInfo[] = [];
  /// All top-level texel_buffer vars in the shader.
  texelBuffers: VariableInfo[] = [];
  /// All top-level input_attachment vars in the shader
  /// (chromium_internal_input_attachments).
  inputAttachments: VariableInfo[] = [];
  /// All top-level var<pixel_local> vars in the shader
  /// (chromium_experimental_pixel_local).
  pixelLocal: VariableInfo[] = [];
  /// All top-level type aliases in the shader.
  aliases: AliasInfo[] = [];
  /// All top-level overrides in the shader.
  overrides: OverrideInfo[] = [];
  /// All top-level structs in the shader.
  structs: StructInfo[] = [];
  /// All entry functions in the shader: vertex, fragment, and/or compute.
  entry: EntryFunctions = new EntryFunctions();
  /// All functions in the shader, including entry functions.
  functions: FunctionInfo[] = [];

  _types: Map<Type, TypeInfo> = new Map();
  _functions: Map<string, _FunctionResources> = new Map();
  /// The values of module-scope consts and overrides that could be statically
  /// evaluated, used to resolve things like @workgroup_size(SIZE).
  _constValues: Map<string, number> = new Map();

  private _aliases = new Map<string, TypeInfo>();
  private _structs = new Map<string, StructInfo>();
  private _overrides = new Map<string, OverrideInfo>();
  private _resources = new Map<string, VariableInfo>();
  private _globals = new Map<string, Var | Override>();

  _isStorageTexture(type: TypeInfo): boolean {
    if (type instanceof BindingArrayInfo) {
      return type.format ? this._isStorageTexture(type.format) : false;
    }
    return (
      type.name == "texture_storage_1d" ||
      type.name == "texture_storage_2d" ||
      type.name == "texture_storage_2d_array" ||
      type.name == "texture_storage_3d"
    );
  }

  updateAST(ast: Node[]): void {
    moduleConstants(ast, this._constValues);
    for (const node of ast) {
      if (node instanceof Function) {
        this._functions.set(node.name, new _FunctionResources(node as Function));
      }
    }

    for (const node of ast) {
      if (node instanceof Struct) {
        const info = this.getTypeInfo(node as Struct, null);
        if (info instanceof StructInfo) {
          this.structs.push(info);
          this._structs.set(info.name, info);
        }
      }
    }

    for (const node of ast) {
      if (node instanceof Alias) {
        const info = this._getAliasInfo(node as Alias);
        info.comment = this._getComment(node);
        this.aliases.push(info);
        this._aliases.set(info.name, info.type);
        continue;
      }

      if (node instanceof Override) {
        const v = node as Override;
        const id = this._getAttributeNum(v.attributes, "id", 0);
        const type = v.type != null ? this.getTypeInfo(v.type, v.attributes) : null;
        const info = new OverrideInfo(v.name, type, v.attributes, id);
        info.comment = this._getComment(v);
        this.overrides.push(info);
        this._overrides.set(info.name, info);
        continue;
      }

      if (this._isUniformVar(node)) {
        const v = node as Var;
        const g = this._getAttributeNum(v.attributes, "group", 0);
        const b = this._getAttributeNum(v.attributes, "binding", 0);
        const type = this.getTypeInfo(v.type!, v.attributes);
        const varInfo = new VariableInfo(v.name, type, g, b, v.attributes, ResourceType.Uniform, v.access);
        varInfo.comment = this._getComment(v);
        if (!varInfo.access) {
          varInfo.access = "read";
        }
        this.uniforms.push(varInfo);
        continue;
      }

      if (this._isImmediateVar(node)) {
        const v = node as Var;
        const g = this._getAttributeNum(v.attributes, "group", 0);
        const b = this._getAttributeNum(v.attributes, "binding", 0);
        const type = this.getTypeInfo(v.type!, v.attributes);
        const varInfo = new VariableInfo(v.name, type, g, b, v.attributes, ResourceType.Immediate, v.access);
        varInfo.comment = this._getComment(v);
        if (!varInfo.access) {
          varInfo.access = "read";
        }
        this.immediates.push(varInfo);
        continue;
      }

      if (this._isStorageVar(node)) {
        const v = node as Var;
        const g = this._getAttributeNum(v.attributes, "group", 0);
        const b = this._getAttributeNum(v.attributes, "binding", 0);
        const type = this.getTypeInfo(v.type!, v.attributes);
        const isStorageTexture = this._isStorageTexture(type);
        const varInfo = new VariableInfo(v.name, type, g, b, v.attributes, isStorageTexture ? ResourceType.StorageTexture : ResourceType.Storage, v.access);
        varInfo.comment = this._getComment(v);
        if (!varInfo.access) {
          varInfo.access = "read";
        }
        this.storage.push(varInfo);
        continue;
      }

      if (node instanceof Var && node.storage === "pixel_local") {
        const type = this.getTypeInfo(node.type!, node.attributes);
        const varInfo = new VariableInfo(node.name, type, -1, -1, node.attributes, ResourceType.PixelLocal, "read_write");
        varInfo.comment = this._getComment(node);
        this.pixelLocal.push(varInfo);
        continue;
      }

      if (node instanceof Var && this._resourceTypeName(node.type) === "input_attachment") {
        const g = this._getAttributeNum(node.attributes, "group", 0);
        const b = this._getAttributeNum(node.attributes, "binding", 0);
        const type = this.getTypeInfo(node.type!, node.attributes);
        const varInfo = new VariableInfo(node.name, type, g, b, node.attributes, ResourceType.InputAttachment, "read");
        varInfo.comment = this._getComment(node);
        this.inputAttachments.push(varInfo);
        continue;
      }

      if (this._isTexelBufferVar(node)) {
        const v = node as Var;
        const g = this._getAttributeNum(v.attributes, "group", 0);
        const b = this._getAttributeNum(v.attributes, "binding", 0);
        const type = this.getTypeInfo(v.type!, v.attributes);
        const bufferType = type instanceof BindingArrayInfo ? type.format : type;
        const access = (bufferType as TemplateInfo).access || "read";
        const varInfo = new VariableInfo(v.name, type, g, b, v.attributes, ResourceType.TexelBuffer, access);
        varInfo.comment = this._getComment(v);
        this.texelBuffers.push(varInfo);
        continue;
      }

      if (this._isTextureVar(node)) {
        const v = node as Var;
        const g = this._getAttributeNum(v.attributes, "group", 0);
        const b = this._getAttributeNum(v.attributes, "binding", 0);
        const type = this.getTypeInfo(v.type!, v.attributes);
        const isStorageTexture = this._isStorageTexture(type);
        const textureType = type instanceof BindingArrayInfo ? type.format : type;
        const access = isStorageTexture ? (textureType as TemplateInfo).access : v.access;
        const varInfo = new VariableInfo(v.name, type, g, b, v.attributes, 
            isStorageTexture ? ResourceType.StorageTexture : ResourceType.Texture, access || v.access);
        varInfo.comment = this._getComment(v);
        if (!varInfo.access) {
          varInfo.access = "read";
        }
        if (isStorageTexture) {
          this.storage.push(varInfo);
        } else {
          this.textures.push(varInfo);
        }
        continue;
      }

      if (this._isSamplerVar(node)) {
        const v = node as Var;
        const g = this._getAttributeNum(v.attributes, "group", 0);
        const b = this._getAttributeNum(v.attributes, "binding", 0);
        const type = this.getTypeInfo(v.type!, v.attributes);
        const varInfo = new VariableInfo(v.name, type, g, b, v.attributes, ResourceType.Sampler, v.access);
        varInfo.comment = this._getComment(v);
        this.samplers.push(varInfo);
        continue;
      }
    }

    for (const node of ast) {
      if (node instanceof Function) {
        const vertexStage = this._getAttribute(node, "vertex");
        const fragmentStage = this._getAttribute(node, "fragment");
        const computeStage = this._getAttribute(node, "compute");
        const stage = vertexStage || fragmentStage || computeStage;

        const fn = new FunctionInfo(node.name, stage?.name, node.attributes);
        fn.attributes = node.attributes;
        fn.workgroupSize = workgroupSizeOf(node, this._constValues);
        fn.startLine = node.startLine;
        fn.endLine = node.endLine;
        fn.comment = this._getComment(node);
        this.functions.push(fn);
        this._functions.get(node.name)!.info = fn;

        if (stage) {
          fn.inUse = true;
          fn.inputs = this._getInputs(node.args);
          fn.outputs = this._getOutputs(node.returnType);
          this.entry[stage.name].push(fn);
        }

        fn.arguments = node.args.map((arg) => {
          const info = new ArgumentInfo(arg.name, this.getTypeInfo(arg.type, arg.attributes), arg.attributes);
          info.comment = this._getComment(arg);
          return info;
        });

        fn.returnType = node.returnType ? this.getTypeInfo(node.returnType, node.attributes) : null;

        continue;
      }
    }

    this._analyzeFunctions(ast);

    for (const u of this.uniforms) {
      this._markStructsInUse(u.type);
    }
    for (const s of this.storage) {
      this._markStructsInUse(s.type);
    }
  }

  getFunctionInfo(name: string): FunctionInfo | null {
    return this._functions.get(name)?.info ?? null;
  }

  getStructInfo(name: string): StructInfo | null {
    return this._structs.get(name) ?? null;
  }

  getOverrideInfo(name: string): OverrideInfo | null {
    return this._overrides.get(name) ?? null;
  }

  _markStructsInUse(type: TypeInfo) {
    if (!type) {
      return;
    }
    if (type.isStruct) {
      if ((type as StructInfo).inUse) return;
      (type as StructInfo).inUse = true;
      if ((type as StructInfo).members) {
        for (const m of (type as StructInfo).members) {
          this._markStructsInUse(m.type);
        }
      }
    } else if (type.isArray) {
      this._markStructsInUse((type as ArrayInfo).format);
    } else if (type.isTemplate) {
      if ((type as TemplateInfo).format) {
        this._markStructsInUse((type as TemplateInfo).format!);
      }
    } else {
      const alias = this._getAlias(type.name);
      if (alias) {
        this._markStructsInUse(alias);
      }
    }
  }

  // Collect each function's direct dependencies once. Resolve callee summaries
  // bottom-up, without recursing down every path through a shared subgraph.
  private _analyzeFunctions(ast: Node[]) {
    for (const list of [this.uniforms, this.storage, this.textures, this.samplers,
        this.texelBuffers, this.inputAttachments, this.pixelLocal, this.immediates]) {
      for (const resource of list) this._resources.set(resource.name, resource);
    }
    for (const n of ast) if (n instanceof Var || n instanceof Override) this._globals.set(n.name, n);
    const relations = new Map<VariableInfo, Set<VariableInfo>>();
    const relate = (a: VariableInfo, b: VariableInfo) => {
      if (!relations.has(a)) relations.set(a, new Set(a.relations));
      relations.get(a).add(b);
    };

    for (const fn of this._functions.values()) fn.callers.length = 0;
    const ready: _FunctionResources[] = [];
    const reachable: _FunctionResources[] = [];
    for (const fn of this._functions.values()) {
      const info = fn.info;
      if (!info) continue;
      // updateAST can add declarations to an existing reflection.
      fn.dependencies.clear();
      fn.overrides.clear();
      fn.table.clear();
      fn.types.clear();
      fn.pending = 0;
      fn.node.calls.clear();
      info.calls.clear();
      info.inUse = !!info.stage;
      if (info.stage) reachable.push(fn);
      const scopes = [new Set(fn.node.args.map(a => a.name))];
      const local = (name: string) => scopes.some(scope => scope.has(name));
      const referenced = new Set<string>();
      const reference = (name: string) => {
        if (referenced.has(name)) return;
        referenced.add(name);
        const resource = this._resources.get(name);
        if (resource) fn.dependencies.add(resource);
        const override = this._overrides.get(name);
        if (override) fn.overrides.add(override);
        const global = this._globals.get(name);
        if (global) {
          const visit = (node: Node) => {
            if (node instanceof VariableExpr) reference(node.name);
          };
          global.value?.search(visit);
          if (global.type instanceof ArrayType || global.type instanceof BufferType) {
            global.type.countExpression?.search(visit);
          }
        }
      };
      fn.node.search(node => {
        if (node instanceof _BlockStart) {
          scopes.push(new Set());
        } else if (node instanceof _BlockEnd) {
          scopes.pop();
        } else if (node instanceof Var || node instanceof Let || node instanceof Const) {
          scopes[scopes.length - 1].add(node.name);
          if (node.type) fn.types.add(node.type);
        } else if (node instanceof CreateExpr || node instanceof Argument) {
          if (node.type) fn.types.add(node.type);
        } else if (node instanceof Attribute) {
          for (const expr of node.expressions) {
            expr.search(n => { if (n instanceof VariableExpr) reference(n.name); });
          }
        } else if (node instanceof VariableExpr) {
          if (!local(node.name)) reference(node.name);
        } else if (node instanceof CallExpr || node instanceof Call) {
          const callee = this._functions.get(node.name);
          if (callee) {
            fn.node.calls.add(callee.node);
            info.calls.add(callee.info);
            fn.dependencies.add(callee);
          } else if (node.templateType && (node.name === "getResource" || node.name === "hasResource")) {
            const type = this.getTypeInfo(node.templateType);
            fn.table.set(type.getTypeName(), type);
          } else if (node.name.startsWith("textureSample") || node.name.startsWith("textureGather")) {
            const index = node.name === "textureGather" && node.args.length > 3 &&
                !(node.args[0] instanceof VariableExpr && this._resources.get(node.args[0].name)?.resourceType === ResourceType.Texture) ? 1 : 0;
            const a = node.args[index], b = node.args[index + 1];
            if (a instanceof VariableExpr && b instanceof VariableExpr && !local(a.name) && !local(b.name)) {
              const texture = this._resources.get(a.name);
              const sampler = this._resources.get(b.name);
              if (texture?.resourceType === ResourceType.Texture && sampler?.resourceType === ResourceType.Sampler) {
                relate(texture, sampler);
                relate(sampler, texture);
              }
            }
          }
        }
      });
      for (const dep of fn.dependencies) {
        if (dep instanceof _FunctionResources) {
          dep.callers.push(fn);
          fn.pending++;
        }
      }
      if (!fn.pending) ready.push(fn);
    }
    for (const [resource, related] of relations) resource.relations = [...related];

    for (const fn of ready) {
      const resources = new Set<VariableInfo>();
      const immediates = new Set<VariableInfo>();
      for (const dep of fn.dependencies) {
        if (dep instanceof VariableInfo) {
          (dep.resourceType === ResourceType.Immediate ? immediates : resources).add(dep);
        } else {
          for (const r of dep.info.resources) resources.add(r);
          for (const r of dep.info.immediates) immediates.add(r);
          for (const o of dep.overrides) fn.overrides.add(o);
          for (const [key, t] of dep.table) fn.table.set(key, t);
        }
      }
      fn.info.resources = [...resources];
      fn.info.immediates = [...immediates];
      fn.info.overrides = [...fn.overrides];
      fn.info.resourceTableTypes = [...fn.table.values()];
      fn.info.usesResourceTable = fn.table.size > 0;
      for (const caller of fn.callers) if (--caller.pending === 0) ready.push(caller);
    }
    if (ready.length !== this._functions.size) throw new Error("Recursive WGSL function call");
    const seen = new Set<_FunctionResources>();
    for (const fn of reachable) {
      if (seen.has(fn)) continue;
      seen.add(fn);
      fn.info.inUse = true;
      for (const type of fn.types) this._markStructsInUse(this.getTypeInfo(type));
      for (const dep of fn.dependencies) if (dep instanceof _FunctionResources) reachable.push(dep);
      for (const r of fn.info.immediates) this._markStructsInUse(r.type);
    }
  }

  /// Find a resource by its group and binding.
  findResource(group: number, binding: number, entry?: string) {
    if (entry) {
      return this.getFunctionInfo(entry)?.resources.find(r => r.group === group && r.binding === binding) ?? null;
    }

    for (const u of this.uniforms) {
      if (u.group == group && u.binding == binding) {
        return u;
      }
    }
    for (const s of this.storage) {
      if (s.group == group && s.binding == binding) {
        return s;
      }
    }
    for (const t of this.textures) {
      if (t.group == group && t.binding == binding) {
        return t;
      }
    }
    for (const s of this.samplers) {
      if (s.group == group && s.binding == binding) {
        return s;
      }
    }
    for (const t of this.texelBuffers) {
      if (t.group == group && t.binding == binding) {
        return t;
      }
    }
    for (const t of this.inputAttachments) {
      if (t.group == group && t.binding == binding) {
        return t;
      }
    }
    return null;
  }

  getBindGroups(): Array<VariableInfo[]> {
    const groups: Array<VariableInfo[]> = [];

    function _makeRoom(group: number, binding: number) {
      if (group >= groups.length) {
        groups.length = group + 1;
      }

      if (groups[group] === undefined) {
        groups[group] = [];
      }

      if (binding >= groups[group].length) {
        groups[group].length = binding + 1;
      }
    }

    for (const u of this.uniforms) {
      _makeRoom(u.group, u.binding);
      const group = groups[u.group];
      group[u.binding] = u;
    }

    for (const u of this.storage) {
      _makeRoom(u.group, u.binding);
      const group = groups[u.group];
      group[u.binding] = u;
    }

    for (const t of this.textures) {
      _makeRoom(t.group, t.binding);
      const group = groups[t.group];
      group[t.binding] = t;
    }

    for (const t of this.samplers) {
      _makeRoom(t.group, t.binding);
      const group = groups[t.group];
      group[t.binding] = t;
    }

    for (const t of this.texelBuffers) {
      _makeRoom(t.group, t.binding);
      const group = groups[t.group];
      group[t.binding] = t;
    }

    for (const t of this.inputAttachments) {
      _makeRoom(t.group, t.binding);
      const group = groups[t.group];
      group[t.binding] = t;
    }

    return groups;
  }

  _getOutputs(
    type: Type,
    outputs: OutputInfo[] | undefined = undefined
  ): OutputInfo[] {
    if (outputs === undefined) {
      outputs = [];
    }

    if (type instanceof Struct) {
      this._getStructOutputs(type, outputs);
    } else {
      const output = this._getOutputInfo(type);
      if (output !== null) {
        outputs.push(output);
      }
    }

    return outputs;
  }

  _getStructOutputs(struct: Struct, outputs: OutputInfo[]) {
    for (const m of struct.members) {
      if (m.type instanceof Struct) {
        this._getStructOutputs(m.type, outputs);
      } else {
        const location =
          this._getAttribute(m, "location") || this._getAttribute(m, "builtin");
        if (location !== null) {
          const typeInfo = this.getTypeInfo(m.type, m.type.attributes);
          const locationValue = this._location(location);
          const info = new OutputInfo(
            m.name,
            typeInfo,
            location.name,
            locationValue
          );
          this._outputMetadata(info, location, m.attributes);
          outputs.push(info);
        }
      }
    }
  }

  _getOutputInfo(type: Type): OutputInfo | null {
    const location =
      this._getAttribute(type, "location") ||
      this._getAttribute(type, "builtin");
    if (location !== null) {
      const typeInfo = this.getTypeInfo(type, type.attributes);
      const locationValue = this._location(location);
      const info = new OutputInfo("", typeInfo, location.name, locationValue);
      this._outputMetadata(info, location, type.attributes);
      return info;
    }
    return null;
  }

  _getInputs(
    args: Argument[],
    inputs: InputInfo[] | undefined = undefined
  ): InputInfo[] {
    if (inputs === undefined) {
      inputs = [];
    }

    for (const arg of args) {
      if (arg.type instanceof Struct) {
        this._getStructInputs(arg.type, inputs);
      } else {
        const input = this._getInputInfo(arg);
        if (input !== null) {
          inputs.push(input);
        }
      }
    }

    return inputs;
  }

  _getStructInputs(struct: Struct, inputs: InputInfo[]) {
    for (const m of struct.members) {
      if (m.type instanceof Struct) {
        this._getStructInputs(m.type, inputs);
      } else {
        const input = this._getInputInfo(m);
        if (input !== null) {
          inputs.push(input);
        }
      }
    }
  }

  _getInputInfo(node: Member | Argument): InputInfo | null {
    // @color(N) (chromium_experimental_framebuffer_fetch) reads the value of
    // color attachment N.
    const location =
      this._getAttribute(node, "location") ||
      this._getAttribute(node, "builtin") ||
      this._getAttribute(node, "color");
    if (location !== null) {
      const interpolation = this._getAttribute(node, "interpolate");
      const type = this.getTypeInfo(node.type, node.attributes);
      const locationValue = this._location(location);
      const info = new InputInfo(node.name, type, location.name, locationValue);
      if (interpolation !== null) {
        info.interpolation = this._parseString(interpolation.value);
      }
      return info;
    }
    return null;
  }

  _parseString(s: string | string[]): string {
    if (s instanceof Array) {
      s = s[0];
    }
    return s;
  }

  private _location(attr: Attribute) {
    return attr.name === "builtin" ? this._parseString(attr.value) :
      attributeNumber(attr, 0, this._constValues) ?? this._parseInt(attr.value);
  }

  private _outputMetadata(output: OutputInfo, location: Attribute, attributes: Attribute[]) {
    if (output.location === "frag_depth" && Array.isArray(location.value)) {
      output.depthMode = location.value[1] ?? null;
    }
    const blend = attributes?.find(a => a.name === "blend_src");
    if (blend) output.blendSrc = attributeNumber(blend, 0, this._constValues);
  }

  _parseInt(s: string | string[]): number | string {
    if (s instanceof Array) {
      s = s[0];
    }
    const n = parseInt(s);
    if (!isNaN(n)) {
      return n;
    }
    // Not a literal, so it's an identifier: either a module-scope const, or
    // something that isn't a number at all, such as @builtin(position).
    return this._constValues.get(s) ?? s;
  }

  _getAlias(name: string): TypeInfo | null {
    return this._aliases.get(name) ?? null;
  }

  // The comment documenting a declaration: its leading comments, or failing
  // that its trailing ones, as with `a: f32, // the a` in a struct.
  _getComment(node: Node): string | null {
    const comments = node.leadingComments ?? node.trailingComments;
    if (comments === null) {
      return null;
    }
    return comments.map((c) => c.content).join("\n");
  }

  _getAliasInfo(node: Alias): AliasInfo {
    return new AliasInfo(node.name, this.getTypeInfo(node.type!, null));
  }

  getTypeInfoByName(name: string): TypeInfo | null {
    return this._structs.get(name) ?? this._getAlias(name);
  }

  getTypeInfo(type: Type, attributes: Attribute[] | null = null): TypeInfo {
    if (this._types.has(type)) {
      return this._types.get(type)!;
    }

    if (type instanceof PointerType) {
      const t = type.type ? this.getTypeInfo(type.type!, type.attributes) : null;
      const info = new PointerInfo(type.name, t, attributes);
      this._types.set(type, info);
      this._updateTypeInfo(info);
      return info;
    }

    if (type instanceof SubgroupMatrixType) {
      const info = new SubgroupMatrixInfo(type.kind, this.getTypeInfo(type.format, null),
          type.columns, type.rows, attributes);
      this._types.set(type, info);
      return info;
    }

    if (type instanceof BindingArrayType) {
      const info = new BindingArrayInfo(attributes);
      info.format = type.format ? this.getTypeInfo(type.format, null) : null;
      info.count = type.count;
      this._types.set(type, info);
      return info;
    }

    if (type instanceof ArrayType) {
      const a = type as ArrayType;
      const t = a.format ? this.getTypeInfo(a.format!, a.attributes) : null;
      const info = new ArrayInfo(a.name, attributes);
      info.format = t;
      info.count = a.count;
      this._types.set(type, info);
      this._updateTypeInfo(info);
      return info;
    }

    if (type instanceof BufferType) {
      const info = new BufferInfo(type.size, attributes);
      this._types.set(type, info);
      return info;
    }

    if (type instanceof Struct) {
      const s = type as Struct;
      // A struct declaration can have its own attributes, which take precedence
      // over the attributes of whatever is referencing the struct type.
      const info = new StructInfo(s.name, s.attributes ?? attributes);
      info.startLine = s.startLine;
      info.endLine = s.endLine;
      info.comment = this._getComment(s);
      for (const m of s.members) {
        const t = this.getTypeInfo(m.type!, m.attributes);
        const member = new MemberInfo(m.name, t, m.attributes);
        member.comment = this._getComment(m);
        info.members.push(member);
      }
      this._types.set(type, info);
      this._updateTypeInfo(info);
      return info;
    }

    if (type instanceof SamplerType) {
      const s = type as SamplerType;
      const formatIsType = s.format instanceof Type;
      const format = s.format
        ? formatIsType
          ? this.getTypeInfo(s.format! as Type, null)
          : new TypeInfo(s.format! as string, null)
        : null;
      const info = new TemplateInfo(s.name, format, attributes, s.access);
      this._types.set(type, info);
      this._updateTypeInfo(info);
      return info;
    }

    if (type instanceof TemplateType) {
      const t = type as TemplateType;
      const format = t.format ? this.getTypeInfo(t.format!, null) : null;
      const info = new TemplateInfo(t.name, format, attributes, t.access);
      this._types.set(type, info);
      this._updateTypeInfo(info);
      return info;
    }

    const info = new TypeInfo(type.name, attributes);
    this._types.set(type, info);
    this._updateTypeInfo(info);
    return info;
  }

  _updateTypeInfo(type: TypeInfo) {
    if (type instanceof StructInfo) {
      this._updateStructInfo(type);
      return;
    }
    const typeSize = this._getTypeSize(type);
    type.size = typeSize?.size ?? 0;

    if (type instanceof ArrayInfo && type.format) {
      const element = this._getTypeSize(type.format);
      if (element) {
        type.stride = this._getAttributeNum(type.attributes, "stride", this._roundUp(element.align, element.size));
      }
    }
  }

  _updateStructInfo(struct: StructInfo) {
    let offset = 0;
    let lastSize = 0;
    let lastOffset = 0;
    let structAlign = 0;

    for (let mi = 0, ml = struct.members.length; mi < ml; ++mi) {
      const member = struct.members[mi];

      const sizeInfo = this._getTypeSize(member);
      if (!sizeInfo) {
        continue;
      }

      const align = sizeInfo.align;
      const size = sizeInfo.size;
      offset = this._roundUp(align, offset + lastSize);
      lastSize = size;
      lastOffset = offset;
      structAlign = Math.max(structAlign, align);

      member.offset = offset;
      member.size = size;
    }

    struct.size = this._roundUp(structAlign, lastOffset + lastSize);
    struct.align = structAlign;
  }

  _getTypeSize(
    type: TypeInfo | MemberInfo | null | undefined
  ): _TypeSize | null {
    if (type === null || type === undefined) {
      return null;
    }

    const explicitSize = this._getAttributeNum(type.attributes, "size", 0);
    const explicitAlign = this._getAttributeNum(type.attributes, "align", 0);

    if (type instanceof MemberInfo) {
      type = type.type;
    }

    if (type instanceof TypeInfo) {
      const alias = this._getAlias(type.name);
      if (alias !== null) {
        type = alias;
      }
    }

    // A binding array is an opaque resource with no memory layout.
    if (type instanceof BindingArrayInfo) {
      return null;
    }

    // A buffer can't be a struct member or array element, so its alignment
    // only matters as a variable's.
    if (type instanceof BufferInfo) {
      return new _TypeSize(Math.max(explicitAlign, 4), Math.max(explicitSize, type.size));
    }

    // atomic<T> has the layout of T: 4 bytes for i32/u32, 8 for vec2<u32>.
    if (type.name === "atomic" && type["format"]) {
      const info = this._getTypeSize(type["format"]);
      if (info !== null) {
        return new _TypeSize(
          Math.max(explicitAlign, info.align),
          Math.max(explicitSize, info.size)
        );
      }
    }

    {
      const info = Reflect._typeInfo[type.name];
      if (info !== undefined) {
        const divisor = type["format"]?.name === "f16" ? 2 : 1;
        return new _TypeSize(
          Math.max(explicitAlign, info.align / divisor),
          Math.max(explicitSize, info.size / divisor)
        );
      }
    }

    {
      const info =
        Reflect._typeInfo[type.name.substring(0, type.name.length - 1)];
      if (info) {
        const divisor = type.name[type.name.length - 1] === "h" ? 2 : 1;
        return new _TypeSize(
          Math.max(explicitAlign, info.align / divisor),
          Math.max(explicitSize, info.size / divisor)
        );
      }
    }

    if (type instanceof ArrayInfo) {
      let arrayType = type as ArrayInfo;
      let align = 8;
      let size = 8;
      // Type                 AlignOf(T)          Sizeof(T)
      // array<E, N>          AlignOf(E)          N * roundUp(AlignOf(E), SizeOf(E))
      // array<E>             AlignOf(E)          N * roundUp(AlignOf(E), SizeOf(E))  (N determined at runtime)
      //
      // @stride(Q)
      // array<E, N>          AlignOf(E)          N * Q
      //
      // @stride(Q)
      // array<E>             AlignOf(E)          Nruntime * Q
      //const E = type.format.name;
      const E = this._getTypeSize(arrayType.format);
      if (E !== null) {
        size = E.size;
        align = E.align;
      }

      const N = arrayType.count;

      const stride = this._getAttributeNum(
        type?.attributes ?? null,
        "stride",
        this._roundUp(align, size)
      );
      size = N * stride;

      if (explicitSize) {
        size = explicitSize;
      }

      return new _TypeSize(
        Math.max(explicitAlign, align),
        Math.max(explicitSize, size)
      );
    }

    if (type instanceof StructInfo) {
      return new _TypeSize(Math.max(explicitAlign, type.align), Math.max(explicitSize, type.size));
    }

    return null;
  }

  _isUniformVar(node: Node): boolean {
    return node instanceof Var && node.storage == "uniform";
  }

  _isImmediateVar(node: Node): boolean {
    return node instanceof Var && node.storage == "immediate";
  }

  _isStorageVar(node: Node): boolean {
    return node instanceof Var && node.storage == "storage";
  }

  // The name of a variable's resource type: the element type of a
  // binding_array, otherwise the type itself.
  _resourceTypeName(type: Type | null): string | null {
    if (type instanceof BindingArrayType) {
      return type.format?.name ?? null;
    }
    return type?.name ?? null;
  }

  _isTextureVar(node: Node): boolean {
    return (
      node instanceof Var &&
      Reflect._textureTypes.indexOf(this._resourceTypeName(node.type)) != -1
    );
  }

  _isSamplerVar(node: Node): boolean {
    return (
      node instanceof Var &&
      Reflect._samplerTypes.indexOf(this._resourceTypeName(node.type)) != -1
    );
  }

  _isTexelBufferVar(node: Node): boolean {
    return node instanceof Var && this._resourceTypeName(node.type) === "texel_buffer";
  }

  _getAttribute(node: Node, name: string): Attribute | null {
    const obj = node as Object;
    if (!obj || !obj["attributes"]) {
      return null;
    }
    const attrs = obj["attributes"];
    for (let a of attrs) {
      if (a.name == name) {
        return a;
      }
    }
    return null;
  }

  _getAttributeNum(
    attributes: Attribute[] | null,
    name: string,
    defaultValue: number
  ): number {
    if (attributes === null) {
      return defaultValue;
    }
    for (let a of attributes) {
      if (a.name == name) {
        return attributeNumber(a, 0, this._constValues) ?? defaultValue;
      }
    }
    return defaultValue;
  }

  _roundUp(k: number, n: number): number {
    return Math.ceil(n / k) * k;
  }

  // Type                 AlignOf(T)          Sizeof(T)
  // i32, u32, or f32     4                   4
  // atomic<T>            AlignOf(T)          SizeOf(T)
  // vec2<T>              8                   8
  // vec3<T>              16                  12
  // vec4<T>              16                  16
  // mat2x2<f32>          8                   16
  // mat3x2<f32>          8                   24
  // mat4x2<f32>          8                   32
  // mat2x3<f32>          16                  32
  // mat3x3<f32>          16                  48
  // mat4x3<f32>          16                  64
  // mat2x4<f32>          16                  32
  // mat3x4<f32>          16                  48
  // mat4x4<f32>          16                  64
  static readonly _typeInfo = {
    f16: { align: 2, size: 2 },
    i32: { align: 4, size: 4 },
    u32: { align: 4, size: 4 },
    f32: { align: 4, size: 4 },
    atomic: { align: 4, size: 4 },
    vec2: { align: 8, size: 8 },
    vec3: { align: 16, size: 12 },
    vec4: { align: 16, size: 16 },
    mat2x2: { align: 8, size: 16 },
    mat3x2: { align: 8, size: 24 },
    mat4x2: { align: 8, size: 32 },
    mat2x3: { align: 16, size: 32 },
    mat3x3: { align: 16, size: 48 },
    mat4x3: { align: 16, size: 64 },
    mat2x4: { align: 16, size: 32 },
    mat3x4: { align: 16, size: 48 },
    mat4x4: { align: 16, size: 64 },
  };

  static readonly _textureTypes = TokenTypes.any_texture_type.map((t) => {
    return t.name;
  });

  static readonly _samplerTypes = TokenTypes.sampler_type.map((t) => {
    return t.name;
  });
}


