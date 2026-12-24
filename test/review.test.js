import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { WgslDebug, WgslExec, WgslReflect, WgslParser, detectRaces } from "../wgsl_reflect.module.js";

const main = "@compute @workgroup_size(1) fn main()";
const storage = "@group(0) @binding(0) var<storage,read_write> dst:array<u32>;";
function run(code, out = new Uint32Array(2), groups = 1, config = {}) {
  new WgslExec(WgslParser.Parse(code)).dispatchWorkgroups("main", groups, {0:{0:out}}, config);
  return [...out];
}

test("ESM and CommonJS package entry points", async () => {
  assert.equal((await import("wgsl_reflect")).WgslReflect, WgslReflect);
  assert.equal(typeof createRequire(import.meta.url)("wgsl_reflect").WgslReflect, "function");
  assert.equal((await import("wgsl_reflect/wgsl_reflect.module.js")).WgslReflect, WgslReflect);
});

test("shared callees are analyzed once", () => {
  const source = "@group(0) @binding(0) var t:texture_2d<f32>; @group(0) @binding(1) var s:sampler;" +
    "fn step0()->vec4f{return textureSample(t,s,vec2f());}" +
    Array.from({length:18},(_,i)=>`fn step${i+1}()->vec4f{return step${i}()+step${i}();}`).join("") +
    "@fragment fn main()->@location(0) vec4f{return step18();}";
  const r = new WgslReflect(source);
  assert.deepEqual(r.textures[0].relations, [r.samplers[0]]);
  assert.deepEqual(r.samplers[0].relations, [r.textures[0]]);
  assert.equal(r.functions.every(f => f.inUse), true);
  assert.equal(r.entry.fragment[0].resources.length, 2);
});

test("static access, shadowing and chained postfix", () => {
  const header = "@group(0) @binding(0) var<storage> key:u32; fn foo(key:u32)->u32{return key;}";
  const uses = body => new WgslReflect(header+main+"{"+body+"}").entry.compute[0].resources.map(r=>r.name);
  for (const body of ["switch key {default:{}}","let key=key;", "let x=vec2u()[key];",
    "let x=array<vec2u,1>()[0][key];","loop {continuing {break if key==1u;}}"]) {
    assert.deepEqual(uses(body), ["key"],body);
  }
  for (const body of ["let key=1u; if true {let x=key;}","let x=foo(1u);"]) assert.deepEqual(uses(body), []);
});

test("transitive overrides, immediate data and resource table", () => {
  const r = new WgslReflect(`enable resource_table;
    override N:u32=4; override K:u32=2; var<workgroup> tile:array<u32,N>;
    var<immediate> a:u32; var<immediate> b:u32;
    @compute @workgroup_size(K*2) fn main(){helper();}
    fn helper(){tile[0]=a; switch u32(hasResource<sampler>(0u)){default:{}}}`);
  const f = r.entry.compute[0];
  assert.deepEqual(f.overrides.map(x=>x.name).sort(), ["K","N"]);
  assert.deepEqual(f.immediates.map(x=>x.name), ["a"]);
  assert.deepEqual(f.workgroupSize,[4,1,1]);
  assert.equal(f.usesResourceTable,true);
  assert.deepEqual(f.resourceTableTypes.map(x=>x.name),["sampler"]);
  assert.equal(new WgslReflect("fn getResource(i:u32)->u32{return i;}"+main+"{let x=getResource(0u);}").entry.compute[0].usesResourceTable,false);
});

test("forward references and parser reuse", () => {
  const p = new WgslParser();
  p.parse("const N=4;");
  assert.equal(p.parse("struct S{x:array<u32,N>} const N=7;")[0].members[0].type.count,7);
  const r = new WgslReflect(`struct A{x:array<u32,N+1,>,y:u32}
    @group(0) @binding(N+1) var t:binding_array<texture_2d<f32>,N+1>;
    @group(0) @binding(0) var<storage> buf:buffer<N*4>;
    const N=M+1; const M=2;`);
  assert.deepEqual([r.structs[0].size,r.structs[0].members[1].offset,r.textures[0].binding,r.textures[0].count,r.storage[0].size],[20,16,4,4,12]);
});
test("scanner and syntax", () => {
  assert.throws(()=>WgslParser.Parse("fn a(){} junk fn b(){}"));
  assert.throws(()=>WgslParser.Parse("fn a(){} /*"));
  const r = new WgslReflect("enable f16, subgroups; // comment\r struct A{x:array<u32,(8 >> 1)>}");
  assert.equal(r.structs[0].members[0].type.count,4);
  assert.deepEqual(run(storage+main+"{dst[0]=u32(0x1.8p+1); dst[1]=dst[0]-1u;}"), [3,2]);
});
test("dispatch dimensions, resolved bindings and struct inputs", () => {
  for (const size of ["64","64u","SIZE","SIZE * 1,","8*8"]) {
    const code = `const B=0;override SIZE=2u; @group(0u) @binding(B) var<storage,read_write> dst:array<u32>;
      struct Input{@builtin(local_invocation_index) i:u32}
      @compute @workgroup_size(${size}) fn main(v:Input){dst[v.i]=1u;}`;
    assert.deepEqual(run(code,new Uint32Array(64),1,{constants:{SIZE:64}}),Array(64).fill(1));
  }
});
test("private and workgroup lifetimes", () => {
  for(const [space,size,groups] of [["private",2,1],["workgroup",1,2]]) {
    assert.deepEqual(run(storage+`var<${space}> p:u32; @compute @workgroup_size(${size})
      fn main(@builtin(global_invocation_id) id:vec3u){p+=1u;dst[id.x]=p;}`,undefined,groups),[1,1]);
  }
});
test("function argument evaluation and lexical scopes", () => {
  assert.deepEqual(run(storage+"fn take(x:u32){} fn second(x:u32,y:u32)->u32{return y;}"+main+
    "{let x=7u;take(2u);dst[0]=x;dst[1]=second(3u,x);}"),[7,7]);
});
test("bound ranges and composite assignments", () => {
  const data = new Uint32Array(4);
  run(storage+main+"{dst[0]=arrayLength(&dst);}",data.subarray(1,3));
  assert.deepEqual([...data],[0,2,0,0]);
  assert.deepEqual(run("struct S{x:u32}"+storage.replace("array<u32>","array<S>")+main+
    "{dst[1]=dst[0];}",new Uint32Array([3,0])),[3,3]);
});
test("half precision buffer layout", () => {
  assert.deepEqual(run("enable f16;"+storage.replace("array<u32>","array<f16>")+main+
    "{dst[0]=1h;dst[1]=dst[0]+1h;}",new Uint16Array(2)),[0x3c00,0x4000]);
});

test("bindless defaults, filtering and texture view subresources", () => {
  const code = `enable resource_table;
    @group(0) @binding(0) var<storage, read_write> dst:array<f32>;
    @compute @workgroup_size(1) fn main(){
      let t=getResource<texture_2d<f32>>(0u);
      let s=getResource<sampler>(1u);
      dst[0]=textureSampleLevel(t,s,vec2f(0.375,0.5),0.0).r;
      dst[1]=textureLoad(t,vec2u(0),0).r;
      dst[2]=f32(textureDimensions(t).x);
      dst[3]=f32(textureNumLevels(t));
    }`;
  const tex = {texture:new Uint8Array([0,0,0,255,255,0,0,255]),
    descriptor:{size:[2,1,1],format:"rgba8unorm"}};
  const sample = (...resourceTable) => run(code, new Float32Array(4), 1, {resourceTable});
  assert.deepEqual(sample(tex),[0,0,2,1]);
  assert.deepEqual(sample(tex,{sampler:{}}),[0,0,2,1]);
  const linear = {sampler:{magFilter:"linear"}};
  assert.equal(sample(tex,linear)[0],0.25);
  const fp = {texture:new Float32Array([1,0]),descriptor:{size:[2,1],format:"r32float"}};
  assert.deepEqual(sample(fp,linear),[0,1,2,1]);
  assert.deepEqual(sample({...fp,filterable:true},linear),[0.75,1,2,1]);
  assert.deepEqual(sample({texture:[tex.texture,new Uint8Array([255,0,0,255])],
    descriptor:{...tex.descriptor,mipLevelCount:2},view:{baseMipLevel:1}}),[1,1,1,1]);
  assert.deepEqual(sample({...tex,descriptor:{...tex.descriptor,size:[1,1,2]},
    view:{dimension:"2d",baseArrayLayer:1,arrayLayerCount:1}}),[1,1,1,1]);
});

test("formatless storage texture matches by channel type and stores only in the view", () => {
  const code = `enable resource_table; ${storage} ${main}{
    dst[0]=u32(hasResource<texture_storage_2d<f32>>(0));
    dst[1]=u32(hasResource<texture_storage_2d<u32>>(0));
    textureStore(getResource<texture_storage_2d<f32>>(0),vec2u(),vec4f(1.0));
  }`;
  const texture = new Uint8Array(8);
  const entry = {texture,descriptor:{size:[1,1,2],format:"rgba8unorm",usage:8},
    view:{dimension:"2d",baseArrayLayer:1}};
  assert.deepEqual(run(code,undefined,1,{resourceTable:[entry]}),[1,0]);
  assert.deepEqual([...texture],[0,0,0,0,255,255,255,255]);
});

test("fragment depth mode and dual-source metadata", () => {
  const r = new WgslReflect(`requires fragment_depth;
    @fragment fn main()->@builtin(frag_depth, greater) f32{return 1.0;}`);
  assert.equal(r.entry.fragment[0].outputs[0].depthMode,"greater");
  const dual = new WgslReflect(`enable dual_source_blending;
    struct Out { @location(0) @blend_src(0) a:vec4f, @location(0) @blend_src(1) b:vec4f }
    @fragment fn main()->Out{return Out();}`);
  assert.deepEqual(dual.entry.fragment[0].outputs.map(o=>o.blendSrc),[0,1]);
});

test("half vectors, swizzles and padded matrix columns", () => {
  const code = "enable f16;"+storage.replace("array<u32>","array<vec2h>")+main+
    "{dst[0]=vec2h(1h,2h);dst[0].x=3h;dst[1]=dst[0].yx;}";
  assert.deepEqual(run(code,new Uint16Array(4)), [0x4200,0x4000,0x4000,0x4200]);
  const mat = "enable f16;"+storage.replace("array<u32>","array<mat2x3h>")+main+
    "{dst[0]=mat2x3h(1h,2h,3h,4h,5h,6h);}";
  assert.deepEqual(run(mat,new Uint16Array(8)),[0x3c00,0x4000,0x4200,0,0x4400,0x4500,0x4600,0]);
});

test("debugger and race detector share dispatch binding and input resolution", () => {
  const code = `const B=0u; @group(0) @binding(B) var<storage,read_write> dst: array<u32>;
    struct Inputs { @builtin(local_invocation_index) i:u32 }
    @compute @workgroup_size(4*2) fn main(v:Inputs){dst[v.i]=v.i+1u;}`;
  const out = new Uint32Array(8);
  const bg = {0:{0:out}};
  const debug = new WgslDebug(code);
  assert.equal(debug.debugWorkgroup("main",[7,0,0],1,bg),true);
  while (debug.stepNext()) {}
  assert.deepEqual([...out],[0,0,0,0,0,0,0,8]);
  const results = detectRaces(code,"main",[1],bg);
  assert.deepEqual(results.errors,[]);
  assert.deepEqual(results.races,[]);
  assert.deepEqual([...out],[1,2,3,4,5,6,7,8]);
  const conflict = storage.replace("array<u32>", "u32") +
    "@compute @workgroup_size(2) fn main(){dst=1u;}";
  assert.equal(detectRaces(conflict,"main",[1],bg).races.length,1);
});

test("forward references execute in dependency order and support pipeline IDs", () => {
  const code = `const N=M+1; const M=2; @id(5) override WIDTH=1u;
    var<workgroup> tile:array<u32,WIDTH>;
    ${storage} @compute @workgroup_size(WIDTH) fn main(@builtin(local_invocation_index) i:u32) {
      tile[i]=N; dst[i]=tile[i];
    }`;
  assert.deepEqual(run(code,new Uint32Array(4),1,{constants:{5:4}}),[3,3,3,3]);
});

test("buffer views respect the end of a typed array", () => {
  const data = new Uint32Array([9,0,0,9]);
  const view = data.subarray(1,3);
  assert.throws(()=>run(storage+main+"{dst[2]=42u;}",view),RangeError);
  assert.deepEqual([...data],[9,0,0,9]);
  const src = "requires buffer_view;"+storage.replace("array<u32>","buffer")+main+
    "{*bufferView<u32>(&dst,0)=bufferLength(&dst);}";
  run(src,view);
  assert.deepEqual([...data],[9,8,0,9]);
});

test("deep templates, trailing separators and incomplete source", () => {
  const src = "struct A{x:array<array<u32,1+2+3+4+5+6+7+8+9>>}";
  assert.equal(new WgslReflect(src).structs[0].members[0].type.format.count,45);
  assert.deepEqual(WgslParser.Parse("enable f16,subgroups,;")[0].extensions,["f16","subgroups"]);
  assert.throws(()=>WgslParser.Parse("fn a(){} @compute"));
  assert.throws(()=>WgslParser.Parse("fn a(){"));
  assert.deepEqual(new WgslReflect("@compute @workgroup_size(7/2,0x2i,) fn main(){}")
    .entry.compute[0].workgroupSize,[3,2,1]);
});

test("direct call links and nested helpers use invocation globals", () => {
  const source = storage+`var<private> p:u32;
    @compute @workgroup_size(2) fn main(@builtin(local_invocation_index) i:u32){
      p=i; dst[i]=readP();
    }
    fn readP()->u32{return nested();}
    fn nested()->u32{ return p; }`;
  const ast = WgslParser.Parse(source);
  assert.deepEqual([...ast[2].calls].map(f=>f.name),["readP"]);
  assert.deepEqual(run(source),[0,1]);
});
