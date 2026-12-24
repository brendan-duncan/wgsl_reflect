# Changelog

## Unreleased

### Added
- Comments are attached to AST nodes (`leadingComments`, `trailingComments`) and reflection info (`comment`) ([#101](https://github.com/brendan-duncan/wgsl_reflect/issues/101)).
- `sized_binding_array`: `binding_array<T, N>` of textures and samplers, bound with an array of entries.
- `texel_buffers`: `texel_buffer<F, A>` types (`Reflect.texelBuffers`) with `textureLoad`, `textureStore`, and `textureDimensions`.
- `multisampled_array_textures`: `texture_multisampled_2d_array<T>`.
- `resource_table` (bindless): `getResource<T>` and `hasResource<T>`, `FunctionInfo.usesResourceTable`, and `config.resourceTable` for execution.
- `chromium_experimental_subgroup_matrix`: `subgroup_matrix_left/right/result` types (`SubgroupMatrixInfo`) and the `subgroupMatrix*` builtins.
- `chromium_experimental_pixel_local`: `var<pixel_local>` (`Reflect.pixelLocal`), bound with `config.pixelLocal` when debugging.
- `chromium_experimental_framebuffer_fetch`: `@color(N)` fragment inputs, given to the debugger as `color<N>`.
- `chromium_internal_input_attachments`: `input_attachment<T>` (`Reflect.inputAttachments`) and `inputAttachmentLoad`.

### Changed
- Reflection analyzes the call graph once per module and deduplicates texture and sampler relationships.
- Numeric attributes retain their source tokens in `value` and expose parsed `expressions`. The scanner emits minus as a separate token. Forward array counts are numbers.
- Entry points report transitive overrides and `immediates`. Outputs expose `depthMode` and `blendSrc`.
- Node.js package imports select the ESM or CommonJS bundle automatically. The CommonJS file now uses the `.cjs` extension.

### Fixed
- Resolve lexical scopes, forward constant expressions, chained indexing, switch selectors, and resource table usage. Reject unexpected module tokens and unterminated block comments.
- Parse numeric attribute expressions, extension lists, trailing commas, hexadecimal floats, WGSL line breaks, and nested template delimiters.
- Share binding and workgroup-size resolution across execution, debugging, and race detection. Support compute input structs and isolate private, workgroup, and function state.
- Respect typed-array binding ranges, copy only the assigned composite value, and use binary16 storage for half-precision data.
- Honor texture view subresources and sampler defaults. Support draft formatless storage texture lookups and bindless filterability checks.
- Execution of integer built-ins: `countOneBits` no longer hangs when the top bit is set, and `firstLeadingBit`, `firstTrailingBit`, `extractBits`, and `insertBits` follow the WGSL spec.
- Execution of scalars used the type of the initializing literal instead of the declared type.
- Execution of untyped vector constructors such as `vec2(1, 2)`, and consts of them, always made an `f32` vector.
- Values given for an `override` with no declared type were truncated to `u32`.
- `textureStore` on an array texture wrote to the mip level given by `array_index` instead of that layer.
- `textureLoad` failed on 1d textures and returned a `vec4f` for depth and integer textures.
- `@size`/`@align` on a struct-typed member were ignored when its struct was nested in another struct ([#102](https://github.com/brendan-duncan/wgsl_reflect/issues/102)).

## 1.7.0

### Added
- `texture_formats_tier1` storage texel formats (`rgba16unorm`, `r16snorm`, `rgb10a2uint`, ...).
- `swizzle_assignment`: chained, indexed, and compound swizzle assignments (`v.wz[0] = x`, `v.zw += y`).
- `WgslExec`/`WgslDebug` set the `global_invocation_index`, `workgroup_index`, `subgroup_id`, `num_subgroups`, `subgroup_size`, and `subgroup_invocation_id` builtins.
- `buffer_view`: `buffer`/`buffer<N>` types (`BufferInfo`) and the `bufferView`, `bufferArrayView`, and `bufferLength` builtins.
- `atomic_vec2u_min_max`: `atomic<vec2<u32>>` layout and the `atomicStoreMin`/`atomicStoreMax` builtins.
- Immediate data for `var<immediate>`, passed as `config.immediates` when executing or debugging.
- Reading and writing `r16unorm`, `rgba16snorm`, `rgb10a2unorm`, `rgb10a2uint`, and other 16-bit normalized texture formats; writing `rg11b10ufloat`.

### Fixed
- The `rg11b10ufloat` texel format was spelled `rg11b10float`.
- Swizzle writes to struct members, array elements, matrix columns, and through `(*p)` were lost.
- `WgslExec` logged an error for `enable` and `requires` directives.
- Integer vectors lost precision above 2^24 (`vec2u(16777217u)`).
- Atomic builtins on a module-scope `atomic<u32>` or `atomic<i32>` variable had no effect.
- `snorm`, `sint`, and `32uint` texels were decoded incorrectly, and `unorm`/`snorm` writes weren't rounded or clamped.
- `rg11b10ufloat` decoded zero, denormals, and infinity incorrectly.
- Texture mip data given as a typed array was copied, so texture writes were lost.
- `arrayLength` counted the bytes before a struct's runtime-sized array member.

## 1.6.0

### Added
- `FunctionInfo.workgroupSize` reflects `@workgroup_size`, resolving consts and override defaults.
- `FunctionInfo.overrides` lists the overrides referenced by a function's attributes.
- Attribute values are evaluated as const expressions.
- Static shader cost model (`buildShaderCostTree`) for flame-graph style per-invocation cost estimates.
- GPU ground-truth tests comparing vertex, fragment, and texture results against WebGPU.

### Fixed
- `WgslDebug` now unwinds on a bare `return;` instead of continuing past it (#99).
- A `return` inside a function called as a statement no longer unwinds the whole entry point.
- `WgslExec.dispatchWorkgroups` binds `{ sampler: descriptor }` entries like `WgslDebug` (#100).
- Struct attributes were dropped by the parser and missing from reflection.
- Texture loads honor the texture view swizzle (#95).
- `discard` demotes the invocation to a helper instead of ending it, keeping quad derivatives correct.
- Resuming from a breakpoint no longer stops on the same line again; loop breakpoints still hit each iteration.
- Vertex stage debugging: uniform bindings, override constants, and `vertex_index` / `instance_index` in input structs.
- Fragment stage debugging: uniform bindings, `frag_depth` output, and `sample_index`.
- Texture builtins: `textureGather` footprint order, cube array face selection, 2d array mip selection, 3d `addressModeW` and depth filtering.

## 1.5.0

- Changelog starts at 1.6.0.
