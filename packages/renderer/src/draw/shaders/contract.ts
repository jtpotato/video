/** @layout Typed shader interface contracts checked against .glsl declarations by lint:shaders */

export type GlslPrecision = 'lowp' | 'mediump' | 'highp';

export type GlslBasicType =
  | 'float'
  | 'int'
  | 'uint'
  | 'bool'
  | 'vec2'
  | 'vec3'
  | 'vec4'
  | 'ivec2'
  | 'ivec3'
  | 'ivec4'
  | 'uvec2'
  | 'uvec3'
  | 'uvec4'
  | 'mat2'
  | 'mat3'
  | 'mat4'
  | 'sampler2D'
  | 'sampler2DShadow'
  | 'samplerCube';

type GlslArraySuffix = '' | `[${number}]`;
type GlslTypeBase = `${GlslBasicType}${GlslArraySuffix}`;
export type GlslType = GlslTypeBase | `${GlslPrecision} ${GlslTypeBase}`;

export type GlslInterface = Readonly<Record<string, GlslType>>;

export interface ShaderContract {
  readonly uniforms?: GlslInterface;
  readonly inputs?: GlslInterface;
  readonly outputs?: GlslInterface;
}

export type ShaderContracts = Readonly<Record<string, ShaderContract>>;

export type UniformNames<C extends ShaderContract> = Extract<
  keyof NonNullable<C['uniforms']>,
  string
>;

export type UniformLookup<C extends ShaderContract> = UniformNames<C> | `${UniformNames<C>}[0]`;

export function uniformNames(contract: ShaderContract): string[] {
  return Object.keys(contract.uniforms ?? {});
}

export function inputNames(contract: ShaderContract): string[] {
  return Object.keys(contract.inputs ?? {});
}
