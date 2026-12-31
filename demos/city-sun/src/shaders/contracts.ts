/** @layout City-sun GLSL stage interfaces, checked against .glsl declarations by lint:shaders */

import type {
  ShaderContracts,
  UniformLookup,
} from '../../../../packages/renderer/src/draw/shaders/contract.ts';

export const SHADER_CONTRACTS = {
  'city-shadow.frag.glsl': {
    outputs: {
      o: 'vec4',
    },
  },
  'city-shadow.vert.glsl': {
    uniforms: {
      uLightViewProjection: 'mat4',
    },
    inputs: {
      aPosition: 'vec3',
    },
  },
  'city.frag.glsl': {
    uniforms: {
      uSunDir: 'vec3',
      uSunColor: 'vec3',
      uSkyColor: 'vec3',
      uBounceColor: 'vec3',
      uHazeColor: 'vec3',
      uWarmColor: 'vec3',
      uWarmAlt: 'vec3',
      uWarmDim: 'vec3',
      uEye: 'vec3',
      uAmbient: 'float',
      uBounceAmount: 'float',
      uSunGain: 'float',
      uRoofLambert: 'float',
      uFogNear: 'float',
      uFogFar: 'float',
      uFogStrength: 'float',
      uLightViewProjection: 'mat4',
      uShadowMap: 'highp sampler2DShadow',
      uShadowBias: 'float',
    },
    inputs: {
      vWorld: 'vec3',
      vNormal: 'vec3',
      vFacade: 'vec2',
      vParams: 'vec4',
      vGrid: 'vec2',
      vPane: 'vec4',
      vWall: 'vec3',
      vGlass: 'vec3',
      vRoof: 'vec3',
    },
    outputs: {
      fragColor: 'vec4',
    },
  },
  'city.vert.glsl': {
    uniforms: {
      uViewProjection: 'mat4',
      uOrigin: 'vec3',
    },
    inputs: {
      aPosition: 'vec3',
      aNormal: 'vec3',
      aFacade: 'vec2',
      aParams: 'vec4',
      aGrid: 'vec2',
      aPane: 'vec4',
      aWall: 'vec3',
      aGlass: 'vec3',
      aRoof: 'vec3',
    },
    outputs: {
      vWorld: 'vec3',
      vNormal: 'vec3',
      vFacade: 'vec2',
      vParams: 'vec4',
      vGrid: 'vec2',
      vPane: 'vec4',
      vWall: 'vec3',
      vGlass: 'vec3',
      vRoof: 'vec3',
    },
  },
} as const satisfies ShaderContracts;

export type CityUniform =
  | UniformLookup<(typeof SHADER_CONTRACTS)['city.vert.glsl']>
  | UniformLookup<(typeof SHADER_CONTRACTS)['city.frag.glsl']>;
export type CityShadowUniform = UniformLookup<(typeof SHADER_CONTRACTS)['city-shadow.vert.glsl']>;

export type CityInput = keyof (typeof SHADER_CONTRACTS)['city.vert.glsl']['inputs'];
