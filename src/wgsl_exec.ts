import { Node, Type, TemplateType, Return, Break, Continue, Let, Var, Const,
    If, For, While, Loop, Continuing, Assign, Increment, Struct, Override, ArrayType,
    Call, Diagnostic, Enable, Requires, Alias, BinaryOperator, LiteralExpr, Expression,
    VariableExpr, CallExpr, CreateExpr, ConstExpr, BitcastExpr, UnaryOperator,
    ArrayIndex, StringExpr, Function, Switch, SwitchCase, Case, Default, DefaultSelector,
    Argument, PointerType, BufferType, BindingArrayType, SubgroupMatrixType } from "./wgsl_ast.js";
import { Data, TypedData, ScalarData, VectorData, MatrixData, PointerData, VoidData, ControlData,
    BindingArrayData, SubgroupMatrixData } from "./wgsl_ast.js";
import { constExprValue, orderedConstants, workgroupSizeOf } from "./utils/const_expr.js";
import { FunctionInfo } from "./reflect/info.js";
import { Reflect } from "./reflect/reflect.js";
import { TypeInfo, StructInfo, ArrayInfo, TemplateInfo, BufferInfo, SubgroupMatrixInfo } from "./reflect/info.js";
import { toSubgroupMatrixElement } from "./exec/subgroup_matrix.js";
import { ExecContext, FunctionRef } from "./exec/exec_context.js";
import { ExecInterface } from "./exec/exec_interface.js";
import { BuiltinFunctions } from "./exec/builtin_functions.js";
import { makeResourceValue, makeBufferValue } from "./exec/resource_binding.js";
import { isArray, castScalar, castVector } from "./utils/cast.js";
import { matrixMultiply, matrixVectorMultiply, vectorMatrixMultiply, MatrixTypeSize, VectorTypeSize } from "./utils/matrix.js";

export class WgslExec extends ExecInterface {
    private static readonly _numericScalarTypes = new Set(["f32", "i32", "u32", "bool", "f16"]);
    private static readonly _vectorTypes = new Set([
        "vec2", "vec3", "vec4",
        "vec2f", "vec3f", "vec4f",
        "vec2i", "vec3i", "vec4i",
        "vec2u", "vec3u", "vec4u",
        "vec2h", "vec3h", "vec4h",
        "vec2b", "vec3b", "vec4b"
    ]);
    private static readonly _matrixTypes = new Set([
        "mat2x2", "mat2x3", "mat2x4",
        "mat3x2", "mat3x3", "mat3x4",
        "mat4x2", "mat4x3", "mat4x4",
        "mat2x2f", "mat2x3f", "mat2x4f",
        "mat3x2f", "mat3x3f", "mat3x4f",
        "mat4x2f", "mat4x3f", "mat4x4f",
        "mat2x2h", "mat2x3h", "mat2x4h",
        "mat3x2h", "mat3x3h", "mat3x4h",
        "mat4x2h", "mat4x3h", "mat4x4h"
    ]);
    private static readonly _defaultableTypes = new Set([
        ...WgslExec._numericScalarTypes,
        ...WgslExec._vectorTypes,
        ...WgslExec._matrixTypes,
        "array"
    ]);

    ast: Node[];
    context: ExecContext;
    reflection: Reflect;
    builtins: BuiltinFunctions;
    typeInfo: Record<string, TypeInfo>;
    /// The entries of the bindless resource table (resource_table) that
    /// getResource and hasResource access, set from config.resourceTable. Each
    /// is a texture or sampler entry, like a bind group entry.
    declare resourceTable: Array<unknown>;

    constructor(ast?: Node[], context?: ExecContext) {
        super();
        this.ast = ast ?? [];
        this.reflection = new Reflect();
        this.reflection.updateAST(this.ast);
        for (const node of this.ast) {
            if (node instanceof Var && node.storage === "private") this._privateVars.push(node);
            if (node instanceof Var && node.storage === "workgroup") this._workgroupVars.push(node);
        }

        this.context = context?.clone() ?? new ExecContext();
        this.builtins = new BuiltinFunctions(this);

        this.typeInfo = {
            "bool": this.getTypeInfo(Type.bool),
            "i32": this.getTypeInfo(Type.i32),
            "u32": this.getTypeInfo(Type.u32),
            "f32": this.getTypeInfo(Type.f32),
            "f16": this.getTypeInfo(Type.f16),
            "vec2f": this.getTypeInfo(TemplateType.vec2f),
            "vec2u": this.getTypeInfo(TemplateType.vec2u),
            "vec2i": this.getTypeInfo(TemplateType.vec2i),
            "vec2h": this.getTypeInfo(TemplateType.vec2h),
            "vec3f": this.getTypeInfo(TemplateType.vec3f),
            "vec3u": this.getTypeInfo(TemplateType.vec3u),
            "vec3i": this.getTypeInfo(TemplateType.vec3i),
            "vec3h": this.getTypeInfo(TemplateType.vec3h),
            "vec4f": this.getTypeInfo(TemplateType.vec4f),
            "vec4u": this.getTypeInfo(TemplateType.vec4u),
            "vec4i": this.getTypeInfo(TemplateType.vec4i),
            "vec4h": this.getTypeInfo(TemplateType.vec4h),
            "mat2x2f": this.getTypeInfo(TemplateType.mat2x2f),
            "mat2x3f": this.getTypeInfo(TemplateType.mat2x3f),
            "mat2x4f": this.getTypeInfo(TemplateType.mat2x4f),
            "mat3x2f": this.getTypeInfo(TemplateType.mat3x2f),
            "mat3x3f": this.getTypeInfo(TemplateType.mat3x3f),
            "mat3x4f": this.getTypeInfo(TemplateType.mat3x4f),
            "mat4x2f": this.getTypeInfo(TemplateType.mat4x2f),
            "mat4x3f": this.getTypeInfo(TemplateType.mat4x3f),
            "mat4x4f": this.getTypeInfo(TemplateType.mat4x4f),
        };
    }

    getVariableValue(name: string): number | number[] | null {
        const v = this.context.getVariable(name)?.value ?? null;
        if (v === null) {
            return null;
        }
        if (v instanceof ScalarData) {
            return v.value;
        }
        if (v instanceof VectorData) {
            return Array.from(v.data);
        }
        if (v instanceof MatrixData) {
            return Array.from(v.data);
        }
        if (v instanceof TypedData) {
            if (v.typeInfo instanceof ArrayInfo) {
                const formatName = this._resolveAtomicType(v.typeInfo.format).name;
                if (formatName === "u32") {
                    return Array.from(new Uint32Array(v.buffer, v.offset, v.typeInfo.count));
                } else if (formatName === "i32") {
                    return Array.from(new Int32Array(v.buffer, v.offset, v.typeInfo.count));
                } else if (formatName === "f32") {
                    return Array.from(new Float32Array(v.buffer, v.offset, v.typeInfo.count));
                }
            }
        }
        console.error(`Unsupported return variable type ${v.typeInfo.name}`);
        return null;
    }

    _initModule(context: ExecContext): void {
        for (const node of orderedConstants(this.ast)) this.execStatement(node, context);
        for (const node of this.ast) {
            if (!(node instanceof Const || node instanceof Override)) this.execStatement(node, context);
        }
    }

    execute(config?: Object): void {
        config = config ?? {};
        if (config["constants"]) {
            this._setOverrides(config["constants"], this.context);
        }

        this._initModule(this.context);
    }

    // Binds the per-dispatch resources given in the config: immediate data and
    // the bindless resource table.
    _bindConfigResources(config: Object | undefined, context: ExecContext): void {
        this._bindImmediates(config, context);
        this._bindPixelLocal(config, context);
        this.resourceTable = config?.["resourceTable"] ?? [];
    }

    // Binds config.pixelLocal, the pixel local storage of the fragment being
    // shaded, to the module's var<pixel_local> variable. It's read and written
    // in place.
    _bindPixelLocal(config: Object | undefined, context: ExecContext): void {
        const data = config?.["pixelLocal"];
        if (!data) {
            return;
        }
        for (const info of this.reflection.pixelLocal) {
            const v = context.getVariable(info.name);
            if (v !== null) {
                v.value = new TypedData(data, info.type);
            }
        }
    }

    // Binds config.immediates, the data a pipeline sets with setImmediates, to the
    // module's var<immediate> variables. Each one reads it starting at byte 0.
    _bindImmediates(config: Object | undefined, context: ExecContext): void {
        const data = config?.["immediates"];
        if (!data) {
            return;
        }
        for (const info of this.reflection.immediates) {
            const v = context.getVariable(info.name);
            if (v !== null) {
                v.value = new TypedData(data, info.type);
            }
        }
    }

    private _privateVars: Var[] = [];
    private _workgroupVars: Var[] = [];

    _initWorkgroup(context: ExecContext) {
        for (const node of this._workgroupVars) this._var(node, context);
    }

    _invocationContext(base: ExecContext): ExecContext {
        if (!this._privateVars.length) return base.clone();
        const globals = base.clone();
        globals.module = globals;
        for (const node of this._privateVars) this._var(node, globals);
        return globals.clone();
    }

    _bindResources(bindGroups: Object, fn: FunctionInfo, context: ExecContext) {
        for (const resource of fn.resources) {
            const entry = bindGroups[resource.group]?.[resource.binding];
            if (entry === undefined) continue;
            const v = context.getVariable(resource.name);
            if (v) v.value = makeResourceValue(resource.type, entry) ?? makeBufferValue(resource.type, entry);
        }
    }

    private _constants(context: ExecContext) {
        return { get: (name: string) => {
            const v = context.getVariableValue(name);
            return v instanceof ScalarData ? v.value : this.reflection._constValues.get(name);
        }};
    }

    _workgroupSize(f: FunctionRef, context: ExecContext) {
        const size = workgroupSizeOf(f.node, this._constants(context)) ?? [1, 1, 1];
        if (size.some(n => !Number.isSafeInteger(n) || n < 1)) throw new RangeError("Invalid workgroup size");
        return size;
    }

    dispatchWorkgroups(kernel: string, dispatchCount: number | number[], bindGroups: Object, config?: Object): void {
        const context = this.context.clone();
        context.module = context;

        config = config ?? {};
        if (config["constants"]) {
            this._setOverrides(config["constants"], context);
        }

        this._initModule(context);
        this._bindConfigResources(config, context);

        const f = context.getFunction(kernel);
        if (!f) {
            console.error(`Function ${kernel} not found`);
            return;
        }

        if (typeof dispatchCount === "number") {
            dispatchCount = [dispatchCount, 1, 1];
        } else if (dispatchCount.length === 0) {
            console.error(`Invalid dispatch count`);
            return;
        } else if (dispatchCount.length === 1) {
            dispatchCount = [dispatchCount[0], 1, 1];
        } else if (dispatchCount.length === 2) {
            dispatchCount = [dispatchCount[0], dispatchCount[1], 1];
        } else if (dispatchCount.length > 3) {
            dispatchCount = [dispatchCount[0], dispatchCount[1], dispatchCount[2]];
        }

        const width = dispatchCount[0];
        const height = dispatchCount[1];
        const depth = dispatchCount[2];

        const vec3u = this.getTypeInfo("vec3u");
        context.setVariable("@num_workgroups", new VectorData(dispatchCount, vec3u));

        const kernelRefl = this.reflection.getFunctionInfo(kernel);
        if (kernelRefl === null) {
            console.error(`Function ${kernel} not found in reflection data`);
        }

        this._bindResources(bindGroups, kernelRefl, context);

        const workgroupSize = this._workgroupSize(f, context);
        const workgroupId = new VectorData([0, 0, 0], vec3u);
        const workgroupIndex = new ScalarData(0, this.getTypeInfo("u32"));
        context.setVariable("@workgroup_id", workgroupId);
        context.setVariable("@workgroup_index", workgroupIndex);

        for (let z = 0, wi = 0; z < depth; ++z) {
            for (let y = 0; y < height; ++y) {
                for (let x = 0; x < width; ++x, ++wi) {
                    workgroupId.data[0] = x;
                    workgroupId.data[1] = y;
                    workgroupId.data[2] = z;
                    workgroupIndex.value = wi;
                    this._dispatchWorkgroup(f, [x, y, z], context, workgroupSize);
                }
            }
        }
    }

    static readonly _breakObj = new ControlData(new TypeInfo("BREAK", null), null);
    static readonly _continueObj = new ControlData(new TypeInfo("CONTINUE", null), null);

    execStatement(stmt: Node, context: ExecContext): Data | null {
        if (stmt instanceof Return) {
            const returnType = context.getFunction(context.currentFunctionName)?.node.returnType ?? null;
            if (returnType === null) {
                return this.evalExpression(stmt.value, context);
            }
            this._typeAbstractVectors(stmt.value, returnType, context);
            return this._applyDeclaredType(this.evalExpression(stmt.value, context), returnType);
        } else if (stmt instanceof Break) {
            if (stmt.condition) {
                const c = this.evalExpression(stmt.condition, context);
                if (!(c instanceof ScalarData)) {
                    throw new Error(`Invalid break-if condition`);
                }
                if (!c.value) {
                    return null;
                }
            }
            return WgslExec._breakObj;
        } else if (stmt instanceof Continue) {
            return WgslExec._continueObj;
        } else if (stmt instanceof Let) {
            this._let(stmt, context);
        } else if (stmt instanceof Var) {
            this._var(stmt, context);
        } else if (stmt instanceof Const) {
            this._const(stmt, context);
        } else if (stmt instanceof Override) {
            this._override(stmt, context);
        } else if (stmt instanceof Function) {
            this._function(stmt, context);
        } else if (stmt instanceof If) {
            return this._if(stmt, context);
        } else if (stmt instanceof Switch) {
            return this._switch(stmt, context);
        } else if (stmt instanceof For) {
            return this._for(stmt, context);
        } else if (stmt instanceof While) {
            return this._while(stmt, context);
        } else if (stmt instanceof Loop) {
            return this._loop(stmt, context);
        } else if (stmt instanceof Continuing) {
            const subContext = context.clone();
            subContext.currentFunctionName = context.currentFunctionName;
            return this._execStatements(stmt.body, subContext);
        } else if (stmt instanceof Assign) {
            this._assign(stmt, context);
        } else if (stmt instanceof Increment) {
            this._increment(stmt, context);
        } else if (stmt instanceof Struct) {
            return null;
        } else if (stmt instanceof Call) {
            this._call(stmt, context);
        } else if (stmt instanceof Diagnostic) {
            return null; // Nothing to do here.
        } else if (stmt instanceof Alias) {
            return null; // Nothing to do here.
        } else if (stmt instanceof Enable || stmt instanceof Requires) {
            return null; // Nothing to do here.
        } else {
            console.error(`Invalid statement type.`, stmt, `Line ${stmt.line}`);
        }
        return null;
    }

    evalExpression(node: Node, context: ExecContext): Data | null {
        if (node instanceof BinaryOperator) {
            return this._evalBinaryOp(node, context);
        } else if (node instanceof LiteralExpr) {
            return this._evalLiteral(node, context);
        } else if (node instanceof VariableExpr) {
            return this._evalVariable(node, context);
        } else if (node instanceof CallExpr) {
            return this._evalCall(node, context);
        } else if (node instanceof CreateExpr) {
            return this._evalCreate(node, context);
        } else if (node instanceof ConstExpr) {
            return this._evalConst(node, context);
        } else if (node instanceof BitcastExpr) {
            return this._evalBitcast(node, context);
        } else if (node instanceof UnaryOperator) {
            return this._evalUnaryOp(node, context);
        }
        console.error(`Invalid expression type`, node, `Line ${node.line}`);
        return null;
    }

    getTypeInfo(type: Type | string): TypeInfo | null {
        if (type instanceof Type) {
            const t = this.reflection.getTypeInfo(type as Type);
            if (t !== null) {
                return t;
            }
        }

        let t = this.typeInfo[type as string] ?? null;
        if (t !== null) {
            return t;
        }

        t = this.reflection.getTypeInfoByName(type as string);
        return t;
    }

    getTypeAlign(type: TypeInfo): number {
        return this.reflection._getTypeSize(type)?.align ?? 1;
    }

    _setOverrides(constants: Object, context: ExecContext): void {
        for (const k in constants) {
            const v = constants[k];
            const override = this.reflection.getOverrideInfo(k) ??
                this.reflection.overrides.find(o => o.attributes?.some(a => a.name === "id") && String(o.id) === k) ?? null;
            if (override !== null) {
                if (override.type === null) {
                    context.createVariable(override.name, this._untypedOverrideValue(override.name, v, context));
                } else if (WgslExec._numericScalarTypes.has(override.type.name)) {
                    context.createVariable(override.name, new ScalarData(Number(v), override.type));
                } else if (WgslExec._vectorTypes.has(override.type.name)) {
                    context.createVariable(override.name, new VectorData(v, override.type));
                } else {
                    console.error(`Invalid constant type for ${k}`);
                }
            } else {
                console.error(`Override ${k} does not exist in the shader.`);
            }
        }
    }

    _dispatchWorkgroup(f: FunctionRef, workgroup_id: number[], context: ExecContext,
        workgroupSize = this._workgroupSize(f, context)): void {
        this._initWorkgroup(context);

        const vec3u = this.getTypeInfo("vec3u");
        const u32 = this.getTypeInfo("u32");
        context.setVariable("@workgroup_size", new VectorData(workgroupSize, vec3u));

        const width = workgroupSize[0];
        const height = workgroupSize[1];
        const depth = workgroupSize[2];

        // Reuse single Data instances for the per-invocation builtins; only the
        // values change between invocations. let/var bindings clone, so a kernel
        // that captures a builtin keeps an independent copy.
        const localId = new VectorData([0, 0, 0], vec3u);
        const globalId = new VectorData([0, 0, 0], vec3u);
        const localIndex = new ScalarData(0, u32);
        const globalIndex = new ScalarData(0, u32);
        context.setVariable("@local_invocation_id", localId);
        context.setVariable("@global_invocation_id", globalId);
        context.setVariable("@local_invocation_index", localIndex);
        context.setVariable("@global_invocation_index", globalIndex);
        this._setSubgroupBuiltins(localIndex, width * height * depth, context);

        const numWorkgroups = context.getVariableValue("@num_workgroups");
        const gridWidth = width * (numWorkgroups instanceof VectorData ? numWorkgroups.data[0] : 1);
        const gridHeight = height * (numWorkgroups instanceof VectorData ? numWorkgroups.data[1] : 1);

        for (let z = 0, li = 0; z < depth; ++z) {
            for (let y = 0; y < height; ++y) {
                for (let x = 0; x < width; ++x, ++li) {
                    localId.data[0] = x;
                    localId.data[1] = y;
                    localId.data[2] = z;
                    globalId.data[0] = x + workgroup_id[0] * workgroupSize[0];
                    globalId.data[1] = y + workgroup_id[1] * workgroupSize[1];
                    globalId.data[2] = z + workgroup_id[2] * workgroupSize[2];
                    localIndex.value = li;
                    globalIndex.value = globalId.data[0] + (globalId.data[1] + globalId.data[2] * gridHeight) * gridWidth;

                    this._dispatchExec(f, this._invocationContext(context));
                }
            }
        }
    }

    // Subgroup builtins, following the single-lane subgroup model the subgroup
    // functions use (see BuiltinFunctions): every invocation is its own subgroup.
    _setSubgroupBuiltins(localIndex: ScalarData, workgroupInvocations: number, context: ExecContext): void {
        const u32 = this.getTypeInfo("u32");
        context.createVariable("@subgroup_size", new ScalarData(1, u32));
        context.createVariable("@subgroup_invocation_id", new ScalarData(0, u32));
        context.createVariable("@subgroup_id", localIndex);
        context.createVariable("@num_subgroups", new ScalarData(workgroupInvocations, u32));
    }

    _dispatchExec(f: FunctionRef, context: ExecContext): void {
        this._bindComputeInputs(f, context);
        this._execStatements(f.node.body, context);
    }

    _bindComputeInputs(f: FunctionRef, context: ExecContext) {
        context.currentFunctionName = f.name;
        const builtin = (arg: Argument | Struct["members"][number]) => {
            const attr = arg.attributes?.find(a => a.name === "builtin");
            return attr && context.getVariableValue("@" + attr.value);
        };
        for (const arg of f.node.args) {
            if (arg.type instanceof Struct) {
                const info = this.getTypeInfo(arg.type) as StructInfo;
                const data = new TypedData(new ArrayBuffer(info.size), info);
                arg.type.members.forEach((m, i) => {
                    const value = builtin(m);
                    const member = info.members[i];
                    if (value) data.setData(this, value, member.type, member.offset, context);
                });
                context.createVariable(arg.name, data, arg);
            } else {
                const value = builtin(arg);
                if (value) context.createVariable(arg.name, value, arg);
            }
        }
    }

    getVariableName(node: Node, context: ExecContext): string | null {
        while (node instanceof UnaryOperator) {
            node = node.right;
        }

        if (node instanceof VariableExpr) {
            return (node as VariableExpr).name;
        } else {
            console.error(`Unknown variable type`, node, 'Line', node.line);
        }
        return null;
    }

    _execStatements(statements: Node[], context: ExecContext): Data | null {
        for (const stmt of statements) {
            // Block statements are declared as arrays of statements.
            if (Array.isArray(stmt)) {
                const subContext = context.clone();
                const res = this._execStatements(stmt, subContext);
                if (res) {
                    return res;
                }
                continue;
            }

            const res = this.execStatement(stmt, context);
            if (res) {
                return res;
            }
        }
        return null;
    }

    _call(node: Call, context: ExecContext): void {
        const f = context.getFunction(node.name);
        const subContext = (f ? context.module : context).clone();
        subContext.currentFunctionName = node.name;
        if (!f) {
            if (node.isBuiltin) {
                this._callBuiltinFunction(node, subContext);
            } else {
                const typeInfo = this.getTypeInfo(node.name);
                if (typeInfo) {
                    this._evalCreate(node, context);
                }
            }
            return;
        }

        for (let ai = 0; ai < f.node.args.length; ++ai) {
            const arg = f.node.args[ai];
            const value = this._argumentValue(arg, node.args[ai], context);
            subContext.createVariable(arg.name, value, arg);
        }

        this._execStatements(f.node.body, subContext);
    }

    // The value a function parameter binds to its argument, converted to the type
    // of the parameter. A ptr<AS, buffer<N>> parameter narrows the buffer the
    // argument points to, since bufferLength and buffer views use the smallest
    // buffer size along the call stack.
    _argumentValue(arg: Argument, node: Expression, context: ExecContext): Data | null {
        this._typeAbstractVectors(node, arg.type, context);
        const value = this.evalExpression(node, context);
        const type = arg.type instanceof PointerType ? arg.type.type : null;
        if (value instanceof PointerData && type instanceof BufferType && type.size > 0) {
            const ref = value.reference;
            if (ref instanceof TypedData && ref.typeInfo instanceof BufferInfo &&
                (ref.typeInfo.size === 0 || type.size < ref.typeInfo.size)) {
                return new PointerData(new TypedData(ref.buffer, this.getTypeInfo(type), ref.offset, ref, type.size));
            }
        }
        return this._applyDeclaredType(value, arg.type);
    }

    _increment(node: Increment, context: ExecContext): void {
        const name = this.getVariableName(node.variable, context);
        const v = context.getVariable(name);
        if (!v) {
            console.error(`Variable ${name} not found. Line ${node.line}`);
            return;
        }
        if (node.operator === "++") {
            if (v.value instanceof ScalarData) {
                v.value.value++;
            } else {
                console.error(`Variable ${name} is not a scalar. Line ${node.line}`);
            }
        } else if (node.operator === "--") {
            if (v.value instanceof ScalarData) {
                v.value.value--;
            } else {
                console.error(`Variable ${name} is not a scalar. Line ${node.line}`);
            }
        } else {
            console.error(`Unknown increment operator ${node.operator}. Line ${node.line}`);
        }
    }

    _getVariableData(node: Node, context: ExecContext): Data | null {
        if (node instanceof VariableExpr) {
            const name = this.getVariableName(node, context);
            const _var = context.getVariable(name);
            if (_var === null) {
                console.error(`Variable ${name} not found. Line ${node.line}`);
                return null;
            }
            return _var.value.getSubData(this, node.postfix, context);
        }

        if (node instanceof UnaryOperator) {
            if (node.operator === "*") {
                const refData = this._getVariableData(node.right, context);
                if (!(refData instanceof PointerData)) {
                    console.error(`Variable ${node.right} is not a pointer. Line ${node.line}`);
                    return null;
                }

                return refData.reference.getSubData(this, node.postfix, context);
            } else if (node.operator === "&") {
                const refData = this._getVariableData(node.right, context);
                return new PointerData(refData);
            }
        }

        // A call returning a pointer, as in *bufferView<T>(&b, 0) = value.
        if (node instanceof CallExpr) {
            return this.evalExpression(node, context);
        }

        return null;
    }

    _assign(node: Assign, context: ExecContext): void {
        let v: Data | null = null;
        let name: string = "<var>";

        let postfix: Expression | null = null;

        if (node.variable instanceof UnaryOperator) {
            let assignValue: Data | null = null;
            // (*p).xy = ..., (*p).zw += ...
            if (node.variable.operator === "*" && node.variable.postfix) {
                const ptr = this._getVariableData(node.variable.right, context);
                if (ptr instanceof PointerData) {
                    assignValue = this.evalExpression(node.value, context);
                    if (this._assignVectorComponents(ptr.reference, node.variable.postfix, assignValue, node, context)) {
                        return;
                    }
                }
            }

            const varData = this._getVariableData(node.variable, context);
            assignValue ??= this.evalExpression(node.value, context);
            const op = node.operator;

            if (op === "=") {
                if (varData instanceof ScalarData || varData instanceof VectorData || varData instanceof MatrixData) {
                    if (assignValue instanceof ScalarData || assignValue instanceof VectorData || assignValue instanceof MatrixData &&
                        varData.data.length === assignValue.data.length) {
                        varData.data.set(assignValue.data);
                        return;
                    } else {
                        console.error(`Invalid assignment. Line ${node.line}`);
                    }
                } else if (varData instanceof TypedData && (assignValue instanceof ScalarData ||
                    assignValue instanceof VectorData || assignValue instanceof MatrixData)) {
                    // A pointer into buffer memory, e.g. *bufferView<vec4u>(&b, 0) = v.
                    varData.setDataValue(this, assignValue, null, context);
                    return;
                } else if (varData instanceof TypedData && assignValue instanceof TypedData) {
                    varData.setDataValue(this, assignValue, null, context);
                    return;
                }
                console.error(`Invalid assignment. Line ${node.line}`);
                return null;
            } else if (op === "+=") {
                if (varData instanceof ScalarData || varData instanceof VectorData || varData instanceof MatrixData) {
                    if (assignValue instanceof ScalarData || assignValue instanceof VectorData || assignValue instanceof MatrixData) {
                        varData.data.set(assignValue.data.map((v: number, i: number) => varData.data[i] + v));
                        return;
                    } else {
                        console.error(`Invalid assignment . Line ${node.line}`);
                        return;
                    }
                } else {
                    console.error(`Invalid assignment. Line ${node.line}`);
                    return;
                }
            } else if (op === "-=") {
                if (varData instanceof ScalarData || varData instanceof VectorData || varData instanceof MatrixData) {
                    if (assignValue instanceof ScalarData || assignValue instanceof VectorData || assignValue instanceof MatrixData) {
                        varData.data.set(assignValue.data.map((v: number, i: number) => varData.data[i] - v));
                        return;
                    } else {
                        console.error(`Invalid assignment. Line ${node.line}`);
                        return;
                    }
                } else {
                    console.error(`Invalid assignment. Line ${node.line}`);
                    return;
                }
            }
        }

        if (node.variable instanceof UnaryOperator) {
            if (node.variable.operator === "*") {
                name = this.getVariableName(node.variable.right, context);
                const _var = context.getVariable(name);
                if (_var && _var.value instanceof PointerData) {
                    v = _var.value.reference;
                } else {
                    console.error(`Variable ${name} is not a pointer. Line ${node.line}`);
                    return;
                }

                // The postfix is applied to the pointer's reference below, the same
                // as for a variable, so swizzles and TypedData members write back.
                postfix = node.variable.postfix;
                if (!postfix) {
                    let rNode = node.variable.right;
                    while (rNode instanceof UnaryOperator) {
                        if (rNode.postfix) {
                            postfix = rNode.postfix;
                            break;
                        }
                        rNode = rNode.right;
                    }
                }
            }
        } else if (node.variable instanceof CallExpr) {
            // bufferView<T>(&b, 0).x = ..., through the returned pointer.
            postfix = node.variable.postfix;
            v = this._evalCallValue(node.variable, context);
        } else {
            postfix = node.variable.postfix;
            name = this.getVariableName(node.variable, context);
            const _var = context.getVariable(name);
            if (_var === null) {
                console.error(`Variable ${name} not found. Line ${node.line}`);
                return;
            }
            v = _var.value;
        }

        if (v instanceof PointerData) {
            v = v.reference;
        }

        if (v === null) {
            console.error(`Variable ${name} not found. Line ${node.line}`);
            return;
        }

        const value = this.evalExpression(node.value, context);

        if (postfix && this._assignVectorComponents(v, postfix, value, node, context)) {
            return;
        }

        const op = node.operator;
        if (op !== "=") {
            const currentValue = v.getSubData(this, postfix, context);

            if (currentValue instanceof VectorData && value instanceof ScalarData) {
                const cv = currentValue.data;
                const v = value.value;

                if (op === "+=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] += v;
                    }
                } else if (op === "-=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] -= v;
                    }
                } else if (op === "*=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] *= v;
                    }
                } else if (op === "/=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] /= v;
                    }
                } else if (op === "%=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] %= v;
                    }
                } else if (op === "&=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] &= v;
                    }
                } else if (op === "|=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] |= v;
                    }
                } else if (op === "^=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] ^= v;
                    }
                } else if (op === "<<=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] <<= v;
                    }
                } else if (op === ">>=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] >>= v;
                    }
                } else {
                    console.error(`Invalid operator ${op}. Line ${node.line}`);
                }
            } else if (currentValue instanceof VectorData && value instanceof VectorData) {
                const cv = currentValue.data;
                const v = value.data;
                if (cv.length !== v.length) {
                    console.error(`Vector length mismatch: ${currentValue.typeInfo.getTypeName()}[${cv.length}] '${op}' ${value.typeInfo.getTypeName()}[${v.length}]. Line ${node.line}`);
                    return;
                }

                if (op === "+=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] += v[i];
                    }
                } else if (op === "-=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] -= v[i];
                    }
                } else if (op === "*=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] *= v[i];
                    }
                } else if (op === "/=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] /= v[i];
                    }
                } else if (op === "%=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] %= v[i];
                    }
                } else if (op === "&=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] &= v[i];
                    }
                } else if (op === "|=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] |= v[i];
                    }
                } else if (op === "^=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] ^= v[i];
                    }
                } else if (op === "<<=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] <<= v[i];
                    }
                } else if (op === ">>=") {
                    for (let i = 0; i < cv.length; ++i) {
                        cv[i] >>= v[i];
                    }
                } else {
                    console.error(`Invalid operator ${op}. Line ${node.line}`);
                }
            } else if (currentValue instanceof ScalarData && value instanceof ScalarData) {
                if (op === "+=") {
                    currentValue.value += value.value;
                } else if (op === "-=") {
                    currentValue.value -= value.value;
                } else if (op === "*=") {
                    currentValue.value *= value.value;
                } else if (op === "/=") {
                    currentValue.value /= value.value;
                } else if (op === "%=") {
                    currentValue.value %= value.value;
                } else if (op === "&=") {
                    currentValue.value &= value.value;
                } else if (op === "|=") {
                    currentValue.value |= value.value;
                } else if (op === "^=") {
                    currentValue.value ^= value.value;
                } else if (op === "<<=") {
                    currentValue.value <<= value.value;
                } else if (op === ">>=") {
                    currentValue.value >>= value.value;
                } else {
                    console.error(`Invalid operator ${op}. Line ${node.line}`);
                }
            } else {
                console.error(`Invalid type for ${node.operator} operator. Line ${node.line}`);
                return;
            }

            // If the variable is a TypedData, as in a struct or array, and we're assigning a
            // sub portion of it, set the data in the original buffer.
            if (v instanceof TypedData) {
                v.setDataValue(this, currentValue, postfix, context);
            }

            return;
        }

        if (v instanceof TypedData) {
            v.setDataValue(this, value, postfix, context);
        } else if (postfix) {
            if (!(v instanceof VectorData) && !(v instanceof MatrixData)) {
                console.error(`Variable ${name} is not a vector or matrix. Line ${node.line}`);
                return;
            }

            if (postfix instanceof ArrayIndex) {
                const idx = (this.evalExpression(postfix.index, context) as ScalarData).value;

                if (v instanceof VectorData) {
                    if (value instanceof ScalarData) {
                        v.data[idx] = value.value;
                    } else {
                        console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                        return;
                    }
                } else if (v instanceof MatrixData) {
                    const idx = (this.evalExpression(postfix.index, context) as ScalarData).value;
                    if (idx < 0) {
                        console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                        return;
                    }
                    if (value instanceof VectorData) {
                        const typeName = v.typeInfo.getTypeName();
                        if (typeName === "mat2x2" || typeName === "mat2x2f" || typeName === "mat2x2h") {
                            if (idx < 2 && value.data.length === 2) {
                                v.data[idx * 2] = value.data[0];
                                v.data[idx * 2 + 1] = value.data[1];
                            } else {
                                console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                                return;
                            }
                        } else if (typeName === "mat2x3" || typeName === "mat2x3f" || typeName === "mat2x3h") {
                            if (idx < 2 && value.data.length === 3) {
                                v.data[idx * 3] = value.data[0];
                                v.data[idx * 3 + 1] = value.data[1];
                                v.data[idx * 3 + 2] = value.data[2];
                            } else {
                                console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                                return;
                            }
                        } else if (typeName === "mat2x4" || typeName === "mat2x4f" || typeName === "mat2x4h") {
                            if (idx < 2 && value.data.length === 4) {
                                v.data[idx * 4] = value.data[0];
                                v.data[idx * 4 + 1] = value.data[1];
                                v.data[idx * 4 + 2] = value.data[2];
                                v.data[idx * 4 + 3] = value.data[3];
                            } else {
                                console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                                return;
                            }
                        } else if (typeName === "mat3x2" || typeName === "mat3x2f" || typeName === "mat3x2h") {
                            if (idx < 3 && value.data.length === 2) {
                                v.data[idx * 2] = value.data[0];
                                v.data[idx * 2 + 1] = value.data[1];
                            } else {
                                console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                                return;
                            }
                        } else if (typeName === "mat3x3" || typeName === "mat3x3f" || typeName === "mat3x3h") {
                            if (idx < 3 && value.data.length === 3) {
                                v.data[idx * 3] = value.data[0];
                                v.data[idx * 3 + 1] = value.data[1];
                                v.data[idx * 3 + 2] = value.data[2];
                            } else {
                                console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                                return;
                            }
                        } else if (typeName === "mat3x4" || typeName === "mat3x4f" || typeName === "mat3x4h") {
                            if (idx < 3 && value.data.length === 4) {
                                v.data[idx * 4] = value.data[0];
                                v.data[idx * 4 + 1] = value.data[1];
                                v.data[idx * 4 + 2] = value.data[2];
                                v.data[idx * 4 + 3] = value.data[3];
                            } else {
                                console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                                return;
                            }
                        } else if (typeName === "mat4x2" || typeName === "mat4x2f" || typeName === "mat4x2h") {
                            if (idx < 4 && value.data.length === 2) {
                                v.data[idx * 2] = value.data[0];
                                v.data[idx * 2 + 1] = value.data[1];
                            } else {
                                console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                                return;
                            }
                        } else if (typeName === "mat4x3" || typeName === "mat4x3f" || typeName === "mat4x3h") {
                            if (idx < 4 && value.data.length === 3) {
                                v.data[idx * 3] = value.data[0];
                                v.data[idx * 3 + 1] = value.data[1];
                                v.data[idx * 3 + 2] = value.data[2];
                            } else {
                                console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                                return;
                            }
                        } else if (typeName === "mat4x4" || typeName === "mat4x4f" || typeName === "mat4x4h") {
                            if (idx < 4 && value.data.length === 4) {
                                v.data[idx * 4] = value.data[0];
                                v.data[idx * 4 + 1] = value.data[1];
                                v.data[idx * 4 + 2] = value.data[2];
                                v.data[idx * 4 + 3] = value.data[3];
                            } else {
                                console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                                return;
                            }
                        } else {
                            console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                            return;
                        }
                    } else {
                        console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                        return;
                    }
                } else {
                    console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                    return;
                }
            } else if (postfix instanceof StringExpr) {
                const member = postfix.value;
                if (!(v instanceof VectorData)) {
                    console.error(`Invalid assignment to ${member}. Variable ${name} is not a vector. Line ${node.line}`);
                    return;
                }
                if (value instanceof ScalarData) {
                    if (member.length > 1) {
                        console.error(`Invalid assignment to ${member} for variable ${name}. Line ${node.line}`);
                        return;
                    }
                    if (member === "x") {
                        v.data[0] = value.value;
                    } else if (member === "y") {
                        if (v.data.length < 2) {
                            console.error(`Invalid assignment to ${member} for variable ${name}. Line ${node.line}`);
                            return;
                        }
                        v.data[1] = value.value;
                    } else if (member === "z") {
                        if (v.data.length < 3) {
                            console.error(`Invalid assignment to ${member} for variable ${name}. Line ${node.line}`);
                            return;
                        }
                        v.data[2] = value.value;
                    } else if (member === "w") {
                        if (v.data.length < 4) {
                            console.error(`Invalid assignment to ${member} for variable ${name}. Line ${node.line}`);
                            return;
                        }
                        v.data[3] = value.value;
                    }
                } else if (value instanceof VectorData) {
                    if (member.length !== value.data.length) {
                        console.error(`Invalid assignment to ${member} for variable ${name}. Line ${node.line}`);
                        return;
                    }
                    for (let i = 0; i < member.length; ++i) {
                        const m = member[i];
                        if (m === "x" || m === "r") {
                            v.data[0] = value.data[i];
                        } else if (m === "y" || m === "g") {
                            if (value.data.length < 2) {
                                console.error(`Invalid assignment to ${m} for variable ${name}. Line ${node.line}`);
                                return;
                            }
                            v.data[1] = value.data[i];
                        } else if (m === "z" || m === "b") {
                            if (value.data.length < 3) {
                                console.error(`Invalid assignment to ${m} for variable ${name}. Line ${node.line}`);
                                return;
                            }
                            v.data[2] = value.data[i];
                        } else if (m === "w" || m === "a") {
                            if (value.data.length < 4) {
                                console.error(`Invalid assignment to ${m} for variable ${name}. Line ${node.line}`);
                                return;
                            }
                            v.data[3] = value.data[i];
                        } else {
                            console.error(`Invalid assignment to ${m} for variable ${name}. Line ${node.line}`);
                            return;
                        }
                    }
                } else {
                    console.error(`Invalid assignment to ${name}. Line ${node.line}`);
                    return;
                }
            }
        } else {
            if (v instanceof ScalarData && value instanceof ScalarData) {
                v.value = value.value;
            } else if (v instanceof VectorData && value instanceof VectorData) {
                v.data.set(value.data);
            } else if (v instanceof MatrixData && value instanceof MatrixData) {
                v.data.set(value.data);
            } else if (v instanceof SubgroupMatrixData && value instanceof SubgroupMatrixData) {
                v.setDataValue(this, value, null, context);
            } else {
                console.error(`Invalid assignment to ${name}. Line ${node.line}`);
            }
        }
        return;
    }

    // Assigns through vector component accesses at the end of a postfix chain:
    // v.xy = ..., s.v.zw += ..., m[1].yx = ..., v.wz[0] = ... (swizzle_assignment).
    // The postfix is followed down to the vector in memory, then the swizzles and
    // indices after it are resolved to component indices of that vector, and only
    // those components are written. Returns false, having written nothing, if the
    // postfix doesn't end in a vector component access.
    _assignVectorComponents(target: Data, postfix: Expression, value: Data | null, node: Assign, context: ExecContext): boolean {
        let vec: Data | null = target;
        let tail: Expression | null = postfix;
        while (tail !== null && !(vec instanceof VectorData)) {
            // Step one postfix at a time, since getSubData follows the whole chain.
            // A swizzle is only stepped through for a struct member; on anything
            // else it would produce a copy of the vector rather than a view of it.
            let step: Expression;
            if (tail instanceof StringExpr && vec.typeInfo instanceof StructInfo) {
                step = new StringExpr(tail.value);
            } else if (tail instanceof ArrayIndex && !(vec instanceof ScalarData)) {
                step = new ArrayIndex(tail.index);
            } else {
                return false;
            }
            vec = vec.getSubData(this, step, context);
            if (vec === null) {
                return false;
            }
            tail = tail.postfix;
        }
        if (tail === null || !(vec instanceof VectorData)) {
            return false;
        }

        let indices = Array.from(vec.data.keys());
        for (let p: Expression | null = tail; p !== null; p = p.postfix) {
            if (p instanceof StringExpr) {
                const components: number[] = [];
                for (const c of p.value) {
                    let i = "xyzw".indexOf(c);
                    if (i < 0) {
                        i = "rgba".indexOf(c);
                    }
                    if (i < 0 || i >= indices.length) {
                        console.error(`Invalid swizzle ${p.value}. Line ${node.line}`);
                        return true;
                    }
                    components.push(indices[i]);
                }
                indices = components;
            } else if (p instanceof ArrayIndex) {
                const idx = this.evalExpression(p.index, context);
                if (!(idx instanceof ScalarData) || idx.value < 0 || idx.value >= indices.length) {
                    console.error(`Invalid vector index. Line ${node.line}`);
                    return true;
                }
                indices = [indices[idx.value]];
            } else {
                return false;
            }
        }

        const op = node.operator;
        let rhs: number[] | null = null;
        if (value instanceof ScalarData && (indices.length === 1 || op !== "=")) {
            rhs = indices.map(() => value.value);
        } else if (value instanceof VectorData && value.data.length === indices.length) {
            rhs = Array.from(value.data);
        }
        if (rhs === null) {
            console.error(`Invalid assignment. Line ${node.line}`);
            return true;
        }

        const data = vec.data;
        const unsigned = data instanceof Uint32Array;
        for (let i = 0; i < indices.length; ++i) {
            const k = indices[i];
            data[k] = op === "=" ? rhs[i] : this._compoundAssignOp(op, data[k], rhs[i], unsigned, node);
        }
        if (vec.halfOffset !== undefined && vec.parent instanceof TypedData) {
            vec.parent.setData(this, vec, vec.typeInfo, vec.halfOffset, context);
        }
        return true;
    }

    _compoundAssignOp(op: string, a: number, b: number, unsigned: boolean, node: Node): number {
        switch (op) {
            case "+=": return a + b;
            case "-=": return a - b;
            case "*=": return a * b;
            case "/=": return a / b;
            case "%=": return a % b;
            case "&=": return a & b;
            case "|=": return a | b;
            case "^=": return a ^ b;
            case "<<=": return a << b;
            case ">>=": return unsigned ? a >>> b : a >> b;
        }
        console.error(`Invalid operator ${op}. Line ${node.line}`);
        return a;
    }

    _function(node: Function, context: ExecContext): void {
        const f = new FunctionRef(node);
        context.functions.set(node.name, f);
    }

    _const(node: Const, context: ExecContext): void {
        let value = null;
        if (node.value !== null) {
            // The parser has already evaluated a module-scope const to a literal.
            const isAbstract = node.value instanceof LiteralExpr ?
                node.value.value instanceof VectorData && node.value.value.isAbstractInt :
                node.type === null && this._isAbstractInt(node.value, context);
            this._typeAbstractVectors(node.value, node.type, context);
            value = this.evalExpression(node.value, context);
            if (isAbstract) {
                value = this._makeAbstract(value);
            }
            // The parser gives a literal its declared type. An untyped const
            // stays abstract, so it can still convert to any numeric type.
            if (node.type !== null && node.type.name !== "x32" && !(node.value instanceof LiteralExpr)) {
                value = this._applyDeclaredType(value, node.type);
            }
        }
        context.createVariable(node.name, value, node);
    }

    // The value given for an override declared without a type. Its type is the one
    // of its default value, which might not have been evaluated yet, in which case
    // _override converts it.
    _untypedOverrideValue(name: string, value: number | boolean, context: ExecContext): Data {
        const data = new ScalarData(Number(value), this.getTypeInfo(Type.x32));
        return this._convertScalar(data, context.getVariableValue(name));
    }

    _convertScalar(value: ScalarData, to: Data | null): ScalarData {
        if (!(to instanceof ScalarData)) {
            return value;
        }
        return new ScalarData(to.typeInfo.name === "bool" ? (value.value !== 0 ? 1 : 0) : value.value, to.typeInfo);
    }

    _override(node: Override, context: ExecContext): void {
        // Only set override value if it hasn't been provided as a constant override
        const v = context.getVariable(node.name);
        if (v !== null && node.type === null && node.value !== null &&
            v.value instanceof ScalarData && v.value.typeInfo.name === "x32") {
            v.value = this._convertScalar(v.value,
                this._applyDeclaredType(this.evalExpression(node.value, context), null));
        }
        if (v === null || v.value === null) {
            let value = null;
            if (node.value !== null) {
                this._typeAbstractVectors(node.value, node.type, context);
                value = this._applyDeclaredType(this.evalExpression(node.value, context), node.type);
            }
            context.createVariable(node.name, value, node);
        }
    }

    // Whether an expression is a constant integer expression with no concrete type,
    // such as `1`, `-1 + 2`, or `vec2(1, 2)`. It converts to the numeric type
    // it's used as, and is an i32 if nothing gives it one.
    _isAbstractInt(node: Expression | null, context: ExecContext): boolean {
        if (node instanceof LiteralExpr) {
            return node.type.name === "x32";
        }
        if (node instanceof UnaryOperator) {
            return (node.operator === "-" || node.operator === "~") && this._isAbstractInt(node.right, context);
        }
        if (node instanceof BinaryOperator) {
            return WgslExec._arithmeticOperators.has(node.operator) &&
                this._isAbstractInt(node.left, context) && this._isAbstractInt(node.right, context);
        }
        if (node instanceof CreateExpr) {
            return this._isUntypedVec(node.type) &&
                (node.args ?? []).every((arg) => this._isAbstractInt(arg, context));
        }
        if (node instanceof ConstExpr || node instanceof VariableExpr) {
            const value = context.getVariableValue(node.name);
            return value instanceof VectorData ? value.isAbstractInt :
                value instanceof ScalarData && value.typeInfo.name === "x32" && Number.isInteger(value.value);
        }
        return false;
    }

    // The value of an untyped const with an abstract integer initializer.
    _makeAbstract(value: Data | null): Data | null {
        if (value instanceof VectorData) {
            value = value.clone();
            (value as VectorData).isAbstractInt = true;
        } else if (value instanceof ScalarData && value.typeInfo.name !== "x32") {
            return new ScalarData(value.value, this.getTypeInfo(Type.x32));
        }
        return value;
    }

    // The value a use of an untyped const vector has, f32 if nothing gives it a type.
    _convertAbstractVector(value: Data, format: string | null): Data {
        if (!(value instanceof VectorData) || !value.isAbstractInt) {
            return value;
        }
        const type = WgslExec._vecType(`vec${value.data.length}`, format ?? "f32");
        return new VectorData(Array.from(value.data), this.getTypeInfo(type));
    }

    _isUntypedVec(type: Type | null): boolean {
        return type instanceof TemplateType && type.format === null &&
            (type.name === "vec2" || type.name === "vec3" || type.name === "vec4");
    }

    // Give the untyped vectors of an abstract integer expression the element type
    // of the type the expression is used as, or i32 if it's null.
    _typeAbstractVectors(node: Expression | null, type: Type | null, context: ExecContext): void {
        if (node instanceof LiteralExpr || !this._isAbstractInt(node, context)) {
            return;
        }
        let format = "i32";
        if (type !== null) {
            format = this._elementTypeName(this.getTypeInfo(type));
        }
        if (WgslExec._concreteNumericTypes.has(format)) {
            this._setVectorFormat(node, format);
        }
    }

    _setVectorFormat(node: Expression, format: string): void {
        if (node instanceof CreateExpr) {
            if (this._isUntypedVec(node.type)) {
                node.type = WgslExec._vecType(node.type.name, format);
            }
            for (const arg of node.args ?? []) {
                this._setVectorFormat(arg, format);
            }
        } else if (node instanceof UnaryOperator) {
            this._setVectorFormat(node.right, format);
        } else if (node instanceof BinaryOperator) {
            this._setVectorFormat(node.left, format);
            this._setVectorFormat(node.right, format);
        } else if (node instanceof ConstExpr || node instanceof VariableExpr) {
            node.vectorFormat = format;
        }
    }

    // The name of a scalar type, or of the element type of a vector or matrix.
    _elementTypeName(info: TypeInfo | null | undefined): string {
        if (info instanceof TemplateInfo) {
            return info.format?.name ?? "f32";
        }
        // A type declared as vec2i isn't a template.
        const suffix = info?.name.match(/^vec[234]([iufhb])$/)?.[1];
        return suffix ? { i: "i32", u: "u32", f: "f32", h: "f16", b: "bool" }[suffix] : info?.name ?? "f32";
    }

    static _vecType(name: string, format: string): TemplateType {
        const suffix = { i32: "i", u32: "u", f16: "h", bool: "b" }[format] ?? "f";
        return TemplateType[name + suffix];
    }

    // The element type of an untyped vector constructor, given its arguments. An
    // abstract integer vector that hasn't been given a type is an f32 vector, so
    // that it can be used with one.
    _inferVectorFormat(args: Expression[], argValues: Data[], context: ExecContext): string {
        for (let i = 0; i < args.length; ++i) {
            if (this._isAbstractInt(args[i], context)) {
                continue;
            }
            const value = argValues[i];
            const format = this._elementTypeName(value?.typeInfo);
            // Some builtins label a fractional result with the type of an integer argument.
            if (value instanceof ScalarData && !Number.isInteger(value.value) && format !== "f16") {
                return "f32";
            }
            return format;
        }
        return "f32";
    }

    // A scalar takes the type it is declared with, not the type of the constant
    // expression that initializes it. Without a declared type, an abstract integer
    // becomes an i32.
    _applyDeclaredType(value: Data | null, type: Type | null): Data | null {
        if (!(value instanceof ScalarData)) {
            return value;
        }
        const valueType = value.typeInfo.name;
        if (type === null || type.name === "x32") {
            return valueType === "x32" && Number.isInteger(value.value) ?
                new ScalarData(value.value, this.getTypeInfo("i32")) : value;
        }
        if (type.name === valueType || (valueType !== "x32" && !WgslExec._concreteNumericTypes.has(valueType))) {
            return value;
        }
        const typeInfo = this.getTypeInfo(type);
        if (typeInfo === null || typeInfo.name === valueType || !WgslExec._concreteNumericTypes.has(typeInfo.name)) {
            return value;
        }
        return new ScalarData(value.value, typeInfo);
    }

    _let(node: Let, context: ExecContext): void {
        let value: Data | null = null;
        if (node.value !== null) {
            this._typeAbstractVectors(node.value, node.type, context);
            value = this.evalExpression(node.value, context);
            if (value === null) {
                console.error(`Invalid value for variable ${node.name}. Line ${node.line}`);
                return;
            }
            if (!(node.value instanceof UnaryOperator)) {
                value = value.clone();
            }
            value = this._applyDeclaredType(value, node.type);
        } else {
            const typeName = node.type.name;
            if (WgslExec._defaultableTypes.has(typeName)) {
                const defType = new CreateExpr(node.type, []);
                value = this._evalCreate(defType, context);
            }
        }
        context.createVariable(node.name, value, node);
    }

    _var(node: Var, context: ExecContext): void {
        let value = null;
        if (node.value !== null) {
            this._typeAbstractVectors(node.value, node.type, context);
            value = this.evalExpression(node.value, context);
            if (value === null) {
                console.error(`Invalid value for variable ${node.name}. Line ${node.line}`);
                return;
            }
            if (!(node.value instanceof UnaryOperator)) {
                value = value.clone();
            }
            value = this._applyDeclaredType(value, node.type);
        } else {
            if (node.type === null) {
                console.error(`Variable ${node.name} has no type. Line ${node.line}`);
                return;
            }

            const typeName = node.type.name;
            if (node.storage === "workgroup" && node.type instanceof ArrayType && node.type.countExpression) {
                const base = this.getTypeInfo(node.type) as ArrayInfo;
                const count = constExprValue(node.type.countExpression, this._constants(context)) ?? base.count;
                const info = Object.assign(new ArrayInfo(base.name, base.attributes), base,
                    {count, size: count * base.stride});
                value = new TypedData(new ArrayBuffer(info.size), info);
            } else if (node.type instanceof BindingArrayType) {
                // Filled in when its bind group entry is bound.
                value = new BindingArrayData([], this.getTypeInfo(node.type));
            } else if (WgslExec._defaultableTypes.has(typeName) ||
                node.type instanceof ArrayType || node.type instanceof Struct || node.type instanceof TemplateType ||
                node.type instanceof BufferType || node.type instanceof SubgroupMatrixType) {
                const defType = new CreateExpr(node.type, []);
                value = this._evalCreate(defType, context);
            }
            if (value === null) {
                // Runtime-sized arrays (e.g. `var<storage> x: array<T>`) have
                // size 0 until a binding is supplied, so _evalCreate returns
                // null. Create a zero-byte placeholder so the variable still
                // has a Data with a typeInfo — downstream consumers (the
                // bind-group loop, the watch view) assume value is non-null.
                const typeInfo = this.getTypeInfo(node.type);
                if (typeInfo !== null) {
                    value = new TypedData(new ArrayBuffer(0), typeInfo, 0);
                }
            }
        }

        context.createVariable(node.name, value, node);
    }

    _switch(node: Switch, context: ExecContext) : Data | null {
        context = context.clone();
        const condition = this.evalExpression(node.condition, context);
        if (!(condition instanceof ScalarData)) {
            console.error(`Invalid if condition. Line ${node.line}`);
            return null;
        }

        let defaultCase: SwitchCase | null = null;

        for (const c of node.cases) {
            if (c instanceof Case) {
                for (const selector of c.selectors) {
                    if (selector instanceof DefaultSelector) {
                        defaultCase = c;
                        continue;
                    }

                    const selectorValue = this.evalExpression(selector, context);
                    if (!(selectorValue instanceof ScalarData)) {
                        console.error(`Invalid case selector. Line ${node.line}`);
                        return null;
                    }

                    if (selectorValue.value === condition.value) {
                        return this._execStatements(c.body, context);
                    }
                }
            } else if (c instanceof Default) {
                defaultCase = c;
            }
        }

        if (defaultCase) {
            return this._execStatements(defaultCase.body, context);
        }

        return null;
    }

    _if(node: If, context: ExecContext): Data | null {
        context = context.clone();
        const condition = this.evalExpression(node.condition, context);
        if (!(condition instanceof ScalarData)) {
            console.error(`Invalid if condition. Line ${node.line}`);
            return null;
        }

        if (condition.value) {
            return this._execStatements(node.body, context);
        }

        for (const e of node.elseif) {
            const condition = this.evalExpression(e.condition, context);
            if (!(condition instanceof ScalarData)) {
                console.error(`Invalid if condition. Line ${node.line}`);
                return null;
            }
            if (condition.value) {
                return this._execStatements(e.body, context);
            }
        }

        if (node.else) {
            return this._execStatements(node.else, context);
        }

        return null;
    }

    _getScalarValue(v: Data | null): number {
        if (v instanceof ScalarData) {
            return v.value;
        }
        console.error(`Expected scalar value.`, v);
        return 0;
    }

    _for(node: For, context: ExecContext): Data | null {
        context = context.clone();
        this.execStatement(node.init, context);
        while (this._getScalarValue(this.evalExpression(node.condition, context))) {
            const res = this._execStatements(node.body, context);
            if (res === WgslExec._breakObj) {
                break;
            }
            if (res !== null && res !== WgslExec._continueObj) {
                return res;
            }
            this.execStatement(node.increment, context);
        }

        return null;
    }

    _loop(node: Loop, context: ExecContext): Data | null {
        context = context.clone();

        while (true) {
            const res = this._execStatements(node.body, context);
            if (res === WgslExec._breakObj) {
                break;
            } else if (res === WgslExec._continueObj) {
                if (node.continuing) {
                    const cres = this._execStatements(node.continuing.body, context);
                    if (cres === WgslExec._breakObj) {
                        break;
                    }
                }
            } else if (res !== null) {
                return res;
            }
        }

        return null;
    }

    _while(node: While, context: ExecContext): Data | null {
        context = context.clone();
        while (this._getScalarValue(this.evalExpression(node.condition, context))) {
            const res = this._execStatements(node.body, context);
            if (res === WgslExec._breakObj) {
                break;
            } else if (res === WgslExec._continueObj) {
                continue;
            } else if (res !== null) {
                return res;
            }
        }
        return null;
    }

    _evalBitcast(node: BitcastExpr, context: ExecContext): Data | null {
        const value = this.evalExpression(node.value, context);
        const type = node.type;

        if (value instanceof ScalarData) {
            const v = castScalar(value.value, value.typeInfo.name, type.name);
            return new ScalarData(v, this.getTypeInfo(type));
        }

        if (value instanceof VectorData) {
            const fromType = value.typeInfo.getTypeName();
            let fromCast = "";
            if (fromType.endsWith("f")) {
                fromCast = "f32";
            } else if (fromType.endsWith("i")) {
                fromCast = "i32";
            } else if (fromType.endsWith("u")) {
                fromCast = "u32";
            } else if (fromType.endsWith("b")) {
                fromCast = "bool";
            } else if (fromType.endsWith("h")) {
                fromCast = "f16";
            } else {
                console.error(`Unknown vector type ${fromType}. Line ${node.line}`);
                return null;
            }

            const toType = type.getTypeName();
            let toCast = "";
            if (toType.endsWith("f")) {
                toCast = "f32";
            } else if (toType.endsWith("i")) {
                toCast = "i32";
            } else if (toType.endsWith("u")) {
                toCast = "u32";
            } else if (toType.endsWith("b")) {
                toCast = "bool";
            } else if (toType.endsWith("h")) {
                toCast = "f16";
            } else {
                console.error(`Unknown vector type ${toCast}. Line ${node.line}`);
                return null;
            }

            const v = castVector(Array.from(value.data), fromCast, toCast);
            return new VectorData(v, this.getTypeInfo(type));
        }

        console.error(`TODO: bitcast for ${value.typeInfo.name}. Line ${node.line}`);
        return null;
    }

    _evalConst(node: ConstExpr, context: ExecContext): Data | null {
        const data = this._convertAbstractVector(context.getVariableValue(node.name), node.vectorFormat).clone();
        return data.getSubData(this, node.postfix, context);
    }

    _evalCreate(node: CreateExpr | CallExpr | Call, context: ExecContext): Data | null {
        if (node instanceof CreateExpr) {
            if (node.type === null) {
                return VoidData.void;
            }

            if (node.type instanceof SubgroupMatrixType) {
                return this._createSubgroupMatrix(node, context);
            }

            const typeName = node.type.getTypeName();

            switch (typeName) {
                // Constructor Built-in Functions
                // Value Constructor Built-in Functions
                case "bool":
                case "i32":
                case "u32":
                case "f32":
                case "f16":
                    return this._callConstructorValue(node, context);
                case "atomic<u32>":
                    return new ScalarData(0, this.getTypeInfo("u32"));
                case "atomic<i32>":
                    return new ScalarData(0, this.getTypeInfo("i32"));
                case "atomic<vec2>":
                case "atomic<vec2u>":
                    return new VectorData([0, 0], this.getTypeInfo("vec2u"));
                case "vec2":
                case "vec3":
                case "vec4":
                case "vec2f":
                case "vec3f":
                case "vec4f":
                case "vec2h":
                case "vec3h":
                case "vec4h":
                case "vec2i":
                case "vec3i":
                case "vec4i":
                case "vec2u":
                case "vec3u":
                case "vec4u":
                case "vec2b":
                case "vec3b":
                case "vec4b":
                    return this._callConstructorVec(node, context);
                case "mat2x2":
                case "mat2x2f":
                case "mat2x2h":
                case "mat2x3":
                case "mat2x3f":
                case "mat2x3h":
                case "mat2x4":
                case "mat2x4f":
                case "mat2x4h":
                case "mat3x2":
                case "mat3x2f":
                case "mat3x2h":
                case "mat3x3":
                case "mat3x3f":
                case "mat3x3h":
                case "mat3x4":
                case "mat3x4f":
                case "mat3x4h":
                case "mat4x2":
                case "mat4x2f":
                case "mat4x2h":
                case "mat4x3":
                case "mat4x3f":
                case "mat4x3h":
                case "mat4x4":
                case "mat4x4f":
                case "mat4x4h":
                    return this._callConstructorMatrix(node, context);
            }
        }

        const typeName = (node instanceof CreateExpr) ? node.type.name : node.name;
        const typeInfo = (node instanceof CreateExpr) ? this.getTypeInfo(node.type) : this.getTypeInfo(node.name);
        if (typeInfo === null) {
            console.error(`Unknown type ${typeName}. Line ${node.line}`);
            return null;
        }

        if (typeInfo.size === 0) {
            return null;
        }

        const data = new TypedData(new ArrayBuffer(typeInfo.size), typeInfo, 0);

        // Assign the values in node.args to the data.
        if (typeInfo instanceof StructInfo) {
            if (node.args) {
                for (let i = 0; i < node.args.length; ++i) {
                    const memberInfo = typeInfo.members[i];
                    const arg = node.args[i];
                    const value = this.evalExpression(arg, context);
                    data.setData(this, value, memberInfo.type, memberInfo.offset, context);
                }
            }
        } else if (typeInfo instanceof ArrayInfo) {
            let offset = 0;
            if (node.args) {
                for (let i = 0; i < node.args.length; ++i) {
                    const arg = node.args[i];
                    const value = this.evalExpression(arg, context);
                    if (typeInfo.format === null) {
                        if (value.typeInfo?.name === "x32") {
                            typeInfo.format = this.getTypeInfo("i32");
                        } else {
                            typeInfo.format = value.typeInfo;
                        }
                    }
                    data.setData(this, value, typeInfo.format, offset, context);
                    offset += typeInfo.stride;
                }
            }
        } else if (typeInfo instanceof BufferInfo) {
            // buffer<N> (buffer_view) is zero-initialized and has no constructor.
        } else {
            console.error(`Unknown type "${typeName}". Line ${node.line}`);
        }

        if (node instanceof CreateExpr) {
            return data.getSubData(this, node.postfix, context);
        }

        return data;
    }

    _evalLiteral(node: LiteralExpr, context: ExecContext): Data | null {
        const typeInfo = this.getTypeInfo(node.type);
        const typeName = typeInfo.name;
        if (typeName === "x32" || typeName === "u32" || typeName === "f32" || typeName === "f16" ||
            typeName === "i32" || typeName === "bool") {
            const data = new ScalarData(node.scalarValue, typeInfo);
            return data;
        }
        if (typeName === "vec2" || typeName === "vec3" || typeName === "vec4" ||
            typeName === "vec2f" || typeName === "vec3f" || typeName === "vec4f" ||
            typeName === "vec2h" || typeName === "vec3h" || typeName === "vec4h" ||
            typeName === "vec2i" || typeName === "vec3i" || typeName === "vec4i" ||
            typeName === "vec2u" || typeName === "vec3u" || typeName === "vec4u") {
            return this._callConstructorVec(node, context);
        }
        if (typeName === "mat2x2" || typeName === "mat2x3" || typeName === "mat2x4" ||
            typeName === "mat3x2" || typeName === "mat3x3" || typeName === "mat3x4" ||
            typeName === "mat4x2" || typeName === "mat4x3" || typeName === "mat4x4" ||
            typeName === "mat2x2f" || typeName === "mat2x3f" || typeName === "mat2x4f" ||
            typeName === "mat3x2f" || typeName === "mat3x3f" || typeName === "mat3x4f" ||
            typeName === "mat4x2f" || typeName === "mat4x3f" || typeName === "mat4x4f" ||
            typeName === "mat2x2h" || typeName === "mat2x3h" || typeName === "mat2x4h" ||
            typeName === "mat3x2h" || typeName === "mat3x3h" || typeName === "mat3x4h" ||
            typeName === "mat4x2h" || typeName === "mat4x3h" || typeName === "mat4x4h") {
            return this._callConstructorMatrix(node, context);
        }
        return node.value;
    }

    _evalVariable(node: VariableExpr, context: ExecContext): Data | null {
        const value = context.getVariableValue(node.name);
        if (value === null) {
            return value;
        }
        return this._convertAbstractVector(value, node.vectorFormat).getSubData(this, node.postfix, context);
    }

    static readonly _concreteNumericTypes = new Set(["i32", "u32", "f32", "f16"]);
    static readonly _arithmeticOperators = new Set(["+", "-", "*", "/", "%", "&", "|", "^", "<<", ">>"]);
    // Builtins that only take integers.
    static readonly _integerBuiltins = new Set(["countLeadingZeros", "countOneBits", "countTrailingZeros",
        "extractBits", "firstLeadingBit", "firstTrailingBit", "insertBits", "reverseBits"]);

    static _priority = new Map<string, number>([["f32", 0], ["f16", 1], ["u32", 2], ["i32", 3], ["x32", 3]]);
    _resolveAtomicType(typeInfo: TypeInfo): TypeInfo {
        if (typeInfo instanceof TemplateInfo && typeInfo.name === "atomic" && typeInfo.format) {
            return typeInfo.format;
        }
        return typeInfo;
    }
    _maxFormatTypeInfo(x: TypeInfo[]): TypeInfo | null {
        x = x.map(t => this._resolveAtomicType(t));
        let t = x[0];
        if (t === null || t === undefined) {
            return null;
        }
        if (t.name === "f32") {
            return t;
        }
        for (let i = 1; i < x.length; ++i) {
            const tv = WgslExec._priority.get(t.name);
            const xv = WgslExec._priority.get(x[i].name);
            if (xv < tv) {
                t = x[i];
            }
        }

        return t;
    }

    _evalUnaryOp(node: UnaryOperator, context: ExecContext): Data | null {
        // The postfix is applied to the (possibly parenthesized) expression's
        // result: e.g. the ".x" of `(-v).x`.
        const value = this._evalUnaryOpValue(node, context);
        if (value !== null && node.postfix && node.operator !== "*") {
            return value.getSubData(this, node.postfix, context);
        }
        return value;
    }

    _evalUnaryOpValue(node: UnaryOperator, context: ExecContext): Data | null {
        const _r = this.evalExpression(node.right, context);

        if (node.operator === "&") {
            return new PointerData(_r);
        } else if (node.operator === "*") {
            if (_r instanceof PointerData) {
                return _r.reference.getSubData(this, node.postfix, context);
            }
            console.error(`Invalid dereference. Line ${node.line}`);
            return null;
        }

        const r = _r instanceof ScalarData ? _r.value :
            _r instanceof VectorData ? Array.from(_r.data) :
            _r instanceof MatrixData ? Array.from(_r.data) :
            _r instanceof TypedData ? _r.toArray() :
            null;

        switch (node.operator) {
            case "+": {
                if (isArray(r)) {
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => +x);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_r.typeInfo, _r.typeInfo]);
                return new ScalarData(+rn, t);
            }
            case "-": {
                if (isArray(r)) {
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => -x);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_r.typeInfo, _r.typeInfo]);
                return new ScalarData(-rn, t);
            }
            case "!": {
                if (isArray(r)) {
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => !x ? 1 : 0);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_r.typeInfo, _r.typeInfo]);
                return new ScalarData(!rn ? 1 : 0, t);
            }
            case "~": {
                if (isArray(r)) {
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ~x);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_r.typeInfo, _r.typeInfo]);
                return new ScalarData(~rn, t);
            }
        }
        console.error(`Invalid unary operator ${node.operator}. Line ${node.line}`);
        return null;
    }

    _isMatrixType(data: Data): boolean {
        const typeName = data.typeInfo.getTypeName();
        return typeName.startsWith("mat");
    }

    _isVectorType(data: Data): boolean {
        const typeName = data.typeInfo.getTypeName();
        return typeName.startsWith("vec");
    }

    // Wrap a component-wise operation result in the right Data kind for its
    // type: a matrix-typed result (e.g. mat + mat, or weight * jointMatrix
    // where the matrix came from a buffer as TypedData) must be MatrixData —
    // VectorData rejects matrix types.
    _makeCwiseData(values: number[], typeInfo: TypeInfo): Data {
        if (typeInfo.getTypeName().startsWith("mat")) {
            return new MatrixData(values, typeInfo);
        }
        return new VectorData(values, typeInfo);
    }

    _evalBinaryOp(node: BinaryOperator, context: ExecContext): Data | null {
        // The postfix is applied to the (possibly parenthesized) expression's
        // result: e.g. the ".w" of `(v * 2.0).w`.
        const value = this._evalBinaryOpValue(node, context);
        if (value !== null && node.postfix) {
            return value.getSubData(this, node.postfix, context);
        }
        return value;
    }

    _isIntegerData(value: Data | null): boolean {
        const name = value === null ? "" : this._elementTypeName(value.typeInfo);
        return name === "i32" || name === "u32";
    }

    _typeAbstractOperand(node: Expression, other: Expression, otherValue: Data | null, context: ExecContext): boolean {
        if (!this._isAbstractInt(node, context) || this._isAbstractInt(other, context)) {
            return false;
        }
        const format = this._elementTypeName(otherValue?.typeInfo);
        if (!WgslExec._concreteNumericTypes.has(format)) {
            return false;
        }
        this._setVectorFormat(node, format);
        return true;
    }

    _evalBinaryOpValue(node: BinaryOperator, context: ExecContext): Data | null {
        let _l = this.evalExpression(node.left, context);
        let _r = this.evalExpression(node.right, context);

        // An abstract vector takes the element type of the other operand. The
        // amount of a shift is a u32 whatever the type of the shifted value.
        if (node.operator !== "<<" && node.operator !== ">>") {
            // An f32 can only meet an integer if it's an element of an abstract vector.
            const lf = _l instanceof ScalarData && _l.typeInfo.name === "f32" && this._isIntegerData(_r);
            const rf = _r instanceof ScalarData && _r.typeInfo.name === "f32" && this._isIntegerData(_l);
            if ((lf || _l instanceof VectorData) && this._typeAbstractOperand(node.left, node.right, _r, context)) {
                _l = this.evalExpression(node.left, context);
            } else if ((rf || _r instanceof VectorData) && this._typeAbstractOperand(node.right, node.left, _l, context)) {
                _r = this.evalExpression(node.right, context);
            }
        }

        const l = _l instanceof ScalarData ? _l.value : 
            _l instanceof VectorData ? Array.from(_l.data) :
            _l instanceof MatrixData ? Array.from(_l.data) : 
            _l instanceof TypedData ? _l.toArray() :
            null;
        const r = _r instanceof ScalarData ? _r.value : 
            _r instanceof VectorData ? Array.from(_r.data) : 
            _r instanceof MatrixData ? Array.from(_r.data) :
            _r instanceof TypedData ? _r.toArray() :
            null;

        switch (node.operator) {
            case "+": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x + ra[i]);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x + rn);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln + x);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_l.typeInfo, _r.typeInfo]);
                return new ScalarData(ln + rn, t);
            }
            case "-": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x - ra[i]);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x - rn);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln - x);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_l.typeInfo, _r.typeInfo]);
                return new ScalarData(ln - rn, t);
            }
            case "*": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (this._isMatrixType(_l) && this._isMatrixType(_r)) {
                        const result = matrixMultiply(la, _l.typeInfo, ra, _r.typeInfo);
                        if (result === null) {
                            console.error(`Matrix multiplication failed. Line ${node.line}.`);
                            return null;
                        }
                        const colsB = MatrixTypeSize[_r.typeInfo.name][0];
                        const rowsA = MatrixTypeSize[_l.typeInfo.name][1];
                        const type = this.getTypeInfo(`mat${colsB}x${rowsA}f`);
                        return new MatrixData(result, type);
                    } else if (this._isMatrixType(_l) && this._isVectorType(_r)) {
                        const result = matrixVectorMultiply(la, _l.typeInfo, ra, _r.typeInfo);
                        if (result === null) {
                            console.error(`Matrix vector multiplication failed. Line ${node.line}.`);
                            return null;
                        }
                        return this._makeCwiseData(result, _r.typeInfo);
                    } else if (this._isVectorType(_l) && this._isMatrixType(_r)) {
                        const result = vectorMatrixMultiply(la, _l.typeInfo, ra, _r.typeInfo);
                        if (result === null) {
                            console.error(`Matrix vector multiplication failed. Line ${node.line}.`);
                            return null;
                        }
                        return this._makeCwiseData(result, _l.typeInfo);
                    } else {
                        if (la.length !== ra.length) {
                            console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                            return null;
                        }
                        const result = la.map((x: number, i: number) => x * ra[i]);
                        return this._makeCwiseData(result, _l.typeInfo);
                    }
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x * rn);
                    if (this._isMatrixType(_l)) {
                        return new MatrixData(result, _l.typeInfo);
                    }
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln * x);
                    if (_r instanceof MatrixData) {
                        return new MatrixData(result, _r.typeInfo);
                    }
                    return this._makeCwiseData(result, _r.typeInfo);
                }

                const ln = l as number;
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_l.typeInfo, _r.typeInfo]);
                return new ScalarData(ln * rn, t);
            }
            case "%": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x % ra[i]);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x % rn);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln % x);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_l.typeInfo, _r.typeInfo]);
                return new ScalarData(ln % rn, t);
            }
            case "/": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x / ra[i]);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x / rn);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln / x);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_l.typeInfo, _r.typeInfo]);
                return new ScalarData(t?.name === "x32" ? Math.trunc(ln / rn) : ln / rn, t);
            }
            case "&": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x & ra[i]);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x & rn);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln & x);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_l.typeInfo, _r.typeInfo]);
                return new ScalarData(ln & rn, t);
            }
            case "|": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x | ra[i]);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x | rn);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln | x);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_l.typeInfo, _r.typeInfo]);
                return new ScalarData(ln | rn, t);
            }
            case "^": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x ^ ra[i]);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x ^ rn);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln ^ x);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_l.typeInfo, _r.typeInfo]);
                return new ScalarData(ln ^ rn, t);
            }
            case "<<": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x << ra[i]);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x << rn);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln << x);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_l.typeInfo, _r.typeInfo]);
                return new ScalarData(ln << rn, t);
            }
            case ">>": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x >> ra[i]);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x >> rn);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln >> x);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                const t = this._maxFormatTypeInfo([_l.typeInfo, _r.typeInfo]);
                return new ScalarData(ln >> rn, t);
            }
            case ">": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x > ra[i] ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x > rn ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln > x ? 1 : 0);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                return new ScalarData(ln > rn ? 1 : 0, this.getTypeInfo("bool"));
            }
            case "<":
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x < ra[i] ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x < rn ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln < x ? 1 : 0);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                return new ScalarData(ln < rn ? 1 : 0, this.getTypeInfo("bool"));
            case "==": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x === ra[i] ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x === rn ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln === x ? 1 : 0);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                return new ScalarData(ln === rn ? 1 : 0, this.getTypeInfo("bool"));
            }
            case "!=": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x !== ra[i] ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x !== rn ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln !== x ? 1 : 0);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                return new ScalarData(ln !== rn ? 1 : 0, this.getTypeInfo("bool"));
            }
            case ">=": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x >= ra[i] ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x >= rn ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln >= x ? 1 : 0);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                return new ScalarData(ln >= rn ? 1 : 0, this.getTypeInfo("bool"));
            }
            case "<=": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x <= ra[i] ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x <= rn ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln <= x ? 1 : 0);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                return new ScalarData(ln <= rn ? 1 : 0, this.getTypeInfo("bool"));
            }
            case "&&": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x && ra[i] ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x && rn ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln && x ? 1 : 0);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                return new ScalarData(ln && rn ? 1 : 0, this.getTypeInfo("bool"));
            }
            case "||": {
                if (isArray(l) && isArray(r)) {
                    const la = l as number[];
                    const ra = r as number[];
                    if (la.length !== ra.length) {
                        console.error(`Vector length mismatch: ${_l.typeInfo.getTypeName()}[${la.length}] '${node.operator}' ${_r.typeInfo.getTypeName()}[${ra.length}]. Line ${node.line}.`);
                        return null;
                    }
                    const result = la.map((x: number, i: number) => x || ra[i] ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(l)) {
                    const la = l as number[];
                    const rn = r as number;
                    const result = la.map((x: number, i: number) => x || rn ? 1 : 0);
                    return this._makeCwiseData(result, _l.typeInfo);
                } else if (isArray(r)) {
                    const ln = l as number;
                    const ra = r as number[];
                    const result = ra.map((x: number, i: number) => ln || x ? 1 : 0);
                    return this._makeCwiseData(result, _r.typeInfo);
                }
                const ln = l as number;
                const rn = r as number;
                return new ScalarData(ln || rn ? 1 : 0, this.getTypeInfo("bool"));
            }
        }
        console.error(`Unknown operator ${node.operator}. Line ${node.line}`);
        return null;
    }

    // subgroup_matrix_*<T, C, R>() is a zero matrix, and
    // subgroup_matrix_*<T, C, R>(v) has every element set to v.
    _createSubgroupMatrix(node: CreateExpr, context: ExecContext): Data | null {
        const typeInfo = this.getTypeInfo(node.type);
        if (!(typeInfo instanceof SubgroupMatrixInfo)) {
            return null;
        }
        let value = 0;
        if (node.args && node.args.length > 0) {
            const v = this.evalExpression(node.args[0], context);
            if (!(v instanceof ScalarData)) {
                console.error(`Invalid subgroup matrix constructor argument. Line ${node.line}`);
                return null;
            }
            value = toSubgroupMatrixElement(typeInfo.format.name, v.value);
        }
        return new SubgroupMatrixData(new Array(typeInfo.columns * typeInfo.rows).fill(value), typeInfo);
    }

    _evalCall(node: CallExpr, context: ExecContext): Data | null {
        // The postfix is applied to the call's result: e.g. the ".rgb" of
        // `textureSample(t, s, uv).rgb`. This covers every result path,
        // including a debugger-hoisted call's cachedReturnValue, which is the
        // raw return value.
        const value = this._evalCallValue(node, context);
        if (value !== null && node.postfix) {
            return value.getSubData(this, node.postfix, context);
        }
        return value;
    }

    _evalCallValue(node: CallExpr, context: ExecContext): Data | null {
        if (node.cachedReturnValue !== null) {
            return node.cachedReturnValue as Data;
        }

        const f = context.getFunction(node.name);
        const subContext = (f ? context.module : context).clone();
        subContext.currentFunctionName = node.name;
        if (!f) {
            if (node.isBuiltin) {
                return this._callBuiltinFunction(node, subContext);
            }

            const typeInfo = this.getTypeInfo(node.name);
            if (typeInfo) {
                return this._evalCreate(node, context);
            }

            console.error(`Unknown function "${node.name}". Line ${node.line}`);
            return null;
        }

        for (let ai = 0; ai < f.node.args.length; ++ai) {
            const arg = f.node.args[ai];
            const value = this._argumentValue(arg, node.args[ai], context);
            subContext.createVariable(arg.name, value, arg);
        }

        return this._execStatements(f.node.body, subContext);
    }

    _callBuiltinFunction(node: CallExpr | Call, context: ExecContext): Data | null {
        if (WgslExec._integerBuiltins.has(node.name)) {
            for (const arg of node.args ?? []) {
                this._typeAbstractVectors(arg, null, context);
            }
        }

        switch (node.name) {
            // Logical Built-in Functions
            case "all":
                return this.builtins.All(node, context);
            case "any":
                return this.builtins.Any(node, context);
            case "select":
                return this.builtins.Select(node, context);

            // Array Built-in Functions
            case "arrayLength":
                return this.builtins.ArrayLength(node, context);

            // Numeric Built-in Functions
            case "abs":
                return this.builtins.Abs(node, context);
            case "acos":
                return this.builtins.Acos(node, context);
            case "acosh":
                return this.builtins.Acosh(node, context);
            case "asin":
                return this.builtins.Asin(node, context);
            case "asinh":
                return this.builtins.Asinh(node, context);
            case "atan":
                return this.builtins.Atan(node, context);
            case "atanh":
                return this.builtins.Atanh(node, context);
            case "atan2":
                return this.builtins.Atan2(node, context);
            case "ceil":
                return this.builtins.Ceil(node, context);
            case "clamp":
                return this.builtins.Clamp(node, context);
            case "cos":
                return this.builtins.Cos(node, context);
            case "cosh":
                return this.builtins.Cosh(node, context);
            case "countLeadingZeros":
                return this.builtins.CountLeadingZeros(node, context);
            case "countOneBits":
                return this.builtins.CountOneBits(node, context);
            case "countTrailingZeros":
                return this.builtins.CountTrailingZeros(node, context);
            case "cross":
                return this.builtins.Cross(node, context);
            case "degrees":
                return this.builtins.Degrees(node, context);
            case "determinant":
                return this.builtins.Determinant(node, context);
            case "distance":
                return this.builtins.Distance(node, context);
            case "dot":
                return this.builtins.Dot(node, context);
            case "dot4U8Packed":
                return this.builtins.Dot4U8Packed(node, context);
            case "dot4I8Packed":
                return this.builtins.Dot4I8Packed(node, context);
            case "exp":
                return this.builtins.Exp(node, context);
            case "exp2":
                return this.builtins.Exp2(node, context);
            case "extractBits":
                return this.builtins.ExtractBits(node, context);
            case "faceForward":
                return this.builtins.FaceForward(node, context);
            case "firstLeadingBit":
                return this.builtins.FirstLeadingBit(node, context);
            case "firstTrailingBit":
                return this.builtins.FirstTrailingBit(node, context);
            case "floor":
                return this.builtins.Floor(node, context);
            case "fma":
                return this.builtins.Fma(node, context);
            case "fract":
                return this.builtins.Fract(node, context);
            case "frexp":
                return this.builtins.Frexp(node, context);
            case "insertBits":
                return this.builtins.InsertBits(node, context);
            case "inverseSqrt":
                return this.builtins.InverseSqrt(node, context);
            case "ldexp":
                return this.builtins.Ldexp(node, context);
            case "length":
                return this.builtins.Length(node, context);
            case "log":
                return this.builtins.Log(node, context);
            case "log2":
                return this.builtins.Log2(node, context);
            case "max":
                return this.builtins.Max(node, context);
            case "min":
                return this.builtins.Min(node, context);
            case "mix":
                return this.builtins.Mix(node, context);
            case "modf":
                return this.builtins.Modf(node, context);
            case "normalize":
                return this.builtins.Normalize(node, context);
            case "pow":
                return this.builtins.Pow(node, context);
            case "quantizeToF16":
                return this.builtins.QuantizeToF16(node, context);
            case "radians":
                return this.builtins.Radians(node, context);
            case "reflect":
                return this.builtins.Reflect(node, context);
            case "refract":
                return this.builtins.Refract(node, context);
            case "reverseBits":
                return this.builtins.ReverseBits(node, context);
            case "round":
                return this.builtins.Round(node, context);
            case "saturate":
                return this.builtins.Saturate(node, context);
            case "sign":
                return this.builtins.Sign(node, context);
            case "sin":
                return this.builtins.Sin(node, context);
            case "sinh":
                return this.builtins.Sinh(node, context);
            case "smoothstep":
                return this.builtins.SmoothStep(node, context);
            case "sqrt":
                return this.builtins.Sqrt(node, context);
            case "step":
                return this.builtins.Step(node, context);
            case "tan":
                return this.builtins.Tan(node, context);
            case "tanh":
                return this.builtins.Tanh(node, context);
            case "transpose":
                return this.builtins.Transpose(node, context);
            case "trunc":
                return this.builtins.Trunc(node, context);

            // Derivative Built-in Functions
            case "dpdx":
                return this.builtins.Dpdx(node, context);
            case "dpdxCoarse":
                return this.builtins.DpdxCoarse(node, context);
            case "dpdxFine":
                return this.builtins.DpdxFine(node, context);
            case "dpdy":
                return this.builtins.Dpdy(node, context);
            case "dpdyCoarse":
                return this.builtins.DpdyCoarse(node, context);
            case "dpdyFine":
                return this.builtins.DpdyFine(node, context);
            case "fwidth":
                return this.builtins.Fwidth(node, context);
            case "fwidthCoarse":
                return this.builtins.FwidthCoarse(node, context);
            case "fwidthFine":
                return this.builtins.FwidthFine(node, context);

            // Texture Built-in Functions
            case "textureDimensions":
                return this.builtins.TextureDimensions(node, context);
            case "textureGather":
                return this.builtins.TextureGather(node, context);
            case "textureGatherCompare":
                return this.builtins.TextureGatherCompare(node, context);
            case "textureLoad":
                return this.builtins.TextureLoad(node, context);
            case "textureNumLayers":
                return this.builtins.TextureNumLayers(node, context);
            case "textureNumLevels":
                return this.builtins.TextureNumLevels(node, context);
            case "textureNumSamples":
                return this.builtins.TextureNumSamples(node, context);
            case "textureSample":
                return this.builtins.TextureSample(node, context);
            case "textureSampleBias":
                return this.builtins.TextureSampleBias(node, context);
            case "textureSampleCompare":
                return this.builtins.TextureSampleCompare(node, context);
            case "textureSampleCompareLevel":
                return this.builtins.TextureSampleCompareLevel(node, context);
            case "textureSampleGrad":
                return this.builtins.TextureSampleGrad(node, context);
            case "textureSampleLevel":
                return this.builtins.TextureSampleLevel(node, context);
            case "textureSampleBaseClampToEdge":
                return this.builtins.TextureSampleBaseClampToEdge(node, context);
            case "textureStore":
                return this.builtins.TextureStore(node, context);

            // Atomic Built-in Functions
            case "atomicLoad":
                return this.builtins.AtomicLoad(node, context);
            case "atomicStore":
                return this.builtins.AtomicStore(node, context);
            case "atomicAdd":
                return this.builtins.AtomicAdd(node, context);
            case "atomicSub":
                return this.builtins.AtomicSub(node, context);
            case "atomicMax":
                return this.builtins.AtomicMax(node, context);
            case "atomicMin":
                return this.builtins.AtomicMin(node, context);
            case "atomicAnd":
                return this.builtins.AtomicAnd(node, context);
            case "atomicOr":
                return this.builtins.AtomicOr(node, context);
            case "atomicXor":
                return this.builtins.AtomicXor(node, context);
            case "atomicExchange":
                return this.builtins.AtomicExchange(node, context);
            case "atomicCompareExchangeWeak":
                return this.builtins.AtomicCompareExchangeWeak(node, context);
            case "atomicStoreMin":
                return this.builtins.AtomicStoreMin(node, context);
            case "atomicStoreMax":
                return this.builtins.AtomicStoreMax(node, context);

            // Buffer View Built-in Functions
            case "bufferView":
                return this.builtins.BufferView(node, context);
            case "bufferArrayView":
                return this.builtins.BufferArrayView(node, context);
            case "bufferLength":
                return this.builtins.BufferLength(node, context);

            // Subgroup Matrix Built-in Functions
            case "subgroupMatrixLoad":
                return this.builtins.SubgroupMatrixLoad(node, context);
            case "subgroupMatrixStore":
                return this.builtins.SubgroupMatrixStore(node, context);
            case "subgroupMatrixMultiply":
                return this.builtins.SubgroupMatrixMultiply(node, context);
            case "subgroupMatrixMultiplyAccumulate":
                return this.builtins.SubgroupMatrixMultiplyAccumulate(node, context);
            case "subgroupMatrixScalarAdd":
                return this.builtins.SubgroupMatrixScalarAdd(node, context);
            case "subgroupMatrixScalarSubtract":
                return this.builtins.SubgroupMatrixScalarSubtract(node, context);
            case "subgroupMatrixScalarMultiply":
                return this.builtins.SubgroupMatrixScalarMultiply(node, context);

            // Input Attachment Built-in Functions
            case "inputAttachmentLoad":
                return this.builtins.InputAttachmentLoad(node, context);

            // Resource Table Built-in Functions
            case "getResource":
                return this.builtins.GetResource(node, context);
            case "hasResource":
                return this.builtins.HasResource(node, context);

            // Data Packing Built-in Functions
            case "pack4x8snorm":
                return this.builtins.Pack4x8snorm(node, context);
            case "pack4x8unorm":
                return this.builtins.Pack4x8unorm(node, context);
            case "pack4xI8":
                return this.builtins.Pack4xI8(node, context);
            case "pack4xU8":
                return this.builtins.Pack4xU8(node, context);
            case "pack4x8Clamp":
                return this.builtins.Pack4x8Clamp(node, context);
            case "pack4xU8Clamp":
                return this.builtins.Pack4xU8Clamp(node, context);
            case "pack2x16snorm":
                return this.builtins.Pack2x16snorm(node, context);
            case "pack2x16unorm":
                return this.builtins.Pack2x16unorm(node, context);
            case "pack2x16float":
                return this.builtins.Pack2x16float(node, context);

            // Data Unpacking Built-in Functions
            case "unpack4x8snorm":
                return this.builtins.Unpack4x8snorm(node, context);
            case "unpack4x8unorm":
                return this.builtins.Unpack4x8unorm(node, context);
            case "unpack4xI8":
                return this.builtins.Unpack4xI8(node, context);
            case "unpack4xU8":
                return this.builtins.Unpack4xU8(node, context);
            case "unpack2x16snorm":
                return this.builtins.Unpack2x16snorm(node, context);
            case "unpack2x16unorm":
                return this.builtins.Unpack2x16unorm(node, context);
            case "unpack2x16float":
                return this.builtins.Unpack2x16float(node, context);

            // Synchronization Built-in Functions
            case "storageBarrier":
                return this.builtins.StorageBarrier(node, context);
            case "textureBarrier":
                return this.builtins.TextureBarrier(node, context);
            case "workgroupBarrier":
                return this.builtins.WorkgroupBarrier(node, context);
            case "workgroupUniformLoad":
                return this.builtins.WorkgroupUniformLoad(node, context);

            // Subgroup Built-in Functions
            case "subgroupAdd":
                return this.builtins.SubgroupAdd(node, context);
            case "subgroupExclusiveAdd":
                return this.builtins.SubgroupExclusiveAdd(node, context);
            case "subgroupInclusiveAdd":
                return this.builtins.SubgroupInclusiveAdd(node, context);
            case "subgroupAll":
                return this.builtins.SubgroupAll(node, context);
            case "subgroupAnd":
                return this.builtins.SubgroupAnd(node, context);
            case "subgroupAny":
                return this.builtins.SubgroupAny(node, context);
            case "subgroupBallot":
                return this.builtins.SubgroupBallot(node, context);
            case "subgroupBroadcast":
                return this.builtins.SubgroupBroadcast(node, context);
            case "subgroupBroadcastFirst":
                return this.builtins.SubgroupBroadcastFirst(node, context);
            case "subgroupElect":
                return this.builtins.SubgroupElect(node, context);
            case "subgroupMax":
                return this.builtins.SubgroupMax(node, context);
            case "subgroupMin":
                return this.builtins.SubgroupMin(node, context);
            case "subgroupMul":
                return this.builtins.SubgroupMul(node, context);
            case "subgroupExclusiveMul":
                return this.builtins.SubgroupExclusiveMul(node, context);
            case "subgroupInclusiveMul":
                return this.builtins.SubgroupInclusiveMul(node, context);
            case "subgroupOr":
                return this.builtins.SubgroupOr(node, context);
            case "subgroupShuffle":
                return this.builtins.SubgroupShuffle(node, context);
            case "subgroupShuffleDown":
                return this.builtins.SubgroupShuffleDown(node, context);
            case "subgroupShuffleUp":
                return this.builtins.SubgroupShuffleUp(node, context);
            case "subgroupShuffleXor":
                return this.builtins.SubgroupShuffleXor(node, context);
            case "subgroupXor":
                return this.builtins.SubgroupXor(node, context);

            // Quad Operations
            case "quadBroadcast":
                return this.builtins.QuadBroadcast(node, context);
            case "quadSwapDiagonal":
                return this.builtins.QuadSwapDiagonal(node, context);
            case "quadSwapX":
                return this.builtins.QuadSwapX(node, context);
            case "quadSwapY":
                return this.builtins.QuadSwapY(node, context);
        }

        const f = context.getFunction(node.name);
        if (f) {
            const subContext = context.module.clone();
            subContext.currentFunctionName = node.name;
            for (let ai = 0; ai < f.node.args.length; ++ai) {
                const arg = f.node.args[ai];
                const value = this._argumentValue(arg, node.args[ai], context);
                subContext.createVariable(arg.name, value, arg);
            }
            return this._execStatements(f.node.body, subContext);
        }

        //console.error(`Function ${node.name} not found. Line ${node.line}`);
        return null;
    }

    _callConstructorValue(node: CreateExpr, context: ExecContext): Data | null {
        const typeInfo = this.getTypeInfo(node.type);
        if (!node.args || node.args.length === 0) {
            return new ScalarData(0, typeInfo);
        }
        const v = this.evalExpression(node.args[0], context);
        // A scalar value constructor converts its argument to the target type,
        // it does not reinterpret it: i32(2.7) is 2 and u32(-1.5) wraps the
        // truncated value, which is what storing into the target type's typed
        // array does. bool(x) is an "is not zero" test. Relabeling the type
        // without converting would leave u32(0.5) holding 0.5, so an index
        // computed that way would silently address the wrong element.
        if (v instanceof ScalarData) {
            const value = typeInfo?.name === "bool" ? (v.value !== 0 ? 1 : 0) : v.value;
            return new ScalarData(value, typeInfo).getSubData(this, node.postfix, context);
        }
        v.typeInfo = typeInfo;
        return v.getSubData(this, node.postfix, context).clone();
    }

    _callConstructorVec(node: CreateExpr | LiteralExpr, context: ExecContext): Data | null {
        let typeInfo = this.getTypeInfo(node.type);
        const typeName = node.type.getTypeName();

        const count = VectorTypeSize[typeName];
        if (count === undefined) {
            console.error(`Invalid vec constructor ${typeName}. Line ${node.line}`);
            return null;
        }

        const values: number[] = [];
        const argValues: Data[] = [];
        if (node instanceof LiteralExpr) {
            if (node.isVector) {
                const a = node.vectorValue;
                for (const v of a) {
                    values.push(v);
                }
            } else {
                values.push(node.scalarValue);
            }
        } else {
            if (node.args) {
                for (const arg of node.args) {
                    const argValue = this.evalExpression(arg, context) ;
                    argValues.push(argValue);
                    if (argValue instanceof VectorData) {
                        const vd = argValue.data;
                        for (let i = 0; i < vd.length; ++i) {
                            let e = vd[i];
                            values.push(e);
                        }
                    } else if (argValue instanceof ScalarData) {
                        let v = argValue.value;
                        values.push(v);
                    }
                }
            }
        }

        if (this._isUntypedVec(node.type)) {
            const args = node instanceof CreateExpr ? node.args ?? [] : [];
            typeInfo = this.getTypeInfo(WgslExec._vecType(node.type.name, this._inferVectorFormat(args, argValues, context)));
        }

        if (values.length === 0) {
            const values = new Array(count).fill(0);
            return new VectorData(values, typeInfo).getSubData(this, node.postfix, context);
        }

        if (values.length === 1) {
            while (values.length < count) {
                values.push(values[0]);
            }
        }

        if (values.length < count) {
            console.error(`Invalid vec constructor. Line ${node.line}`);
            return null;
        }

        const data = new VectorData(values.length > count ? values.slice(0, count) : values, typeInfo);
        return data.getSubData(this, node.postfix, context);
    }

    _callConstructorMatrix(node: CreateExpr | LiteralExpr, context: ExecContext): Data | null {
        const typeInfo = this.getTypeInfo(node.type);
        const typeName = node.type.getTypeName();

        const count = MatrixTypeSize[typeName];
        if (count === undefined) {
            console.error(`Invalid matrix constructor ${typeName}. Line ${node.line}`);
            return null;
        }

        const values = [];
        if (node instanceof LiteralExpr) {
            if (node.isVector) {
                const a = node.vectorValue;
                for (const v of a) {
                    values.push(v);
                }
            } else {
                values.push(node.scalarValue);
            }
        } else {
            if (node.args) {
                for (const arg of node.args) {
                    const argValue = this.evalExpression(arg, context) ;
                    if (argValue instanceof VectorData) {
                        values.push(...argValue.data);
                    } else if (argValue instanceof ScalarData) {
                        values.push(argValue.value);
                    } else if (argValue instanceof MatrixData) {
                        values.push(...argValue.data);
                    }
                }
            }
        }

        if ((typeInfo instanceof TemplateInfo) && typeInfo.format === null) {
            typeInfo.format = this.getTypeInfo("f32");
        }

        if (values.length === 0) {
            const values = new Array(count[2]).fill(0);
            return new MatrixData(values, typeInfo).getSubData(this, node.postfix, context);
        }

        if (values.length !== count[2]) {
            console.error(`Invalid matrix constructor. Line ${node.line}`);
            return null;
        }

        return new MatrixData(values, typeInfo).getSubData(this, node.postfix, context);
    }
}
