/** @layout GLSL stage interfaces, checked against .glsl declarations by lint:shaders */

import type { ShaderContracts } from './contract.ts';

export const SHADER_CONTRACTS = {
  'dof-composite.frag.glsl': {
    uniforms: {
      uSrc: 'sampler2D',
      uBokeh: 'sampler2D',
      uFull: 'vec2',
      uWeave: 'vec2',
    },
    outputs: {
      o: 'vec4',
    },
  },
  'dof-gather.frag.glsl': {
    uniforms: {
      uSrc: 'sampler2D',
      uDepth: 'highp sampler2D',
      uFull: 'vec2',
      uWeave: 'vec2',
      uFocus: 'float',
      uMaxBlur: 'float',
      uTerm: 'float',
      uMaxRadius: 'float',
      uPattern: 'vec2[25]',
      uDirs: 'vec2[8]',
    },
    outputs: {
      o: 'vec4',
    },
  },
  'earth.frag.glsl': {
    uniforms: {
      uRes: 'vec2',
      uCenter: 'vec2',
      uFocal: 'float',
      uDist: 'float',
      uCenterLon: 'float',
      uCenterLat: 'vec2',
      uTilt: 'vec2',
      uSun: 'vec3',
      uSunColor: 'vec3',
      uSunWarm: 'vec3',
      uAir: 'vec3',
      uNightTint: 'vec3',
      uDay: 'sampler2D',
      uNight: 'sampler2D',
      uDayGain: 'float',
      uNightGain: 'float',
      uAmbient: 'float',
      uAtmosphere: 'float',
      uLimb: 'float',
      uHalo: 'float',
      uSoft: 'float',
      uGlint: 'float',
      uBloom: 'float',
    },
    outputs: {
      o: 'vec4',
    },
  },
  'fullscreen.vert.glsl': {},
  'glow.frag.glsl': {
    uniforms: {
      uSrc: 'sampler2D',
      uSmall: 'vec2',
      uBloomThreshold: 'float',
      uHalationThreshold: 'float',
      uBloomAmt: 'float',
      uHalationAmt: 'float',
      uDiffusion: 'float',
    },
    outputs: {
      o: 'vec4',
    },
  },
  'brdf-lut.frag.glsl': {
    uniforms: {
      uSize: 'vec2',
    },
    outputs: {
      o: 'vec4',
    },
  },
  'env.frag.glsl': {
    uniforms: {
      uSize: 'vec2',
      uSky: 'vec3',
      uGround: 'vec3',
      uIntensity: 'float',
      uSunDir: 'vec3',
      uSunColor: 'vec3',
      uRoughness: 'float',
      uMode: 'int',
    },
    outputs: {
      o: 'vec4',
    },
  },
  'gbuffer.frag.glsl': {
    uniforms: {
      uView: 'mat4',
      uBaseColor: 'vec3',
      uRoughness: 'float',
      uMetalness: 'float',
      uEmissive: 'vec3',
      uNormalMap: 'highp sampler2D',
      uNormalStrength: 'float',
      uUvScale: 'float',
    },
    inputs: {
      vWorldPos: 'vec3',
      vNormal: 'vec3',
      vUv: 'vec2',
    },
    outputs: {
      oAlbedoMetal: 'vec4',
      oNormalRough: 'vec4',
      oEmissive: 'vec4',
    },
  },
  'gbuffer.vert.glsl': {
    uniforms: {
      uModel: 'mat4',
      uViewProjection: 'mat4',
      uNormalMatrix: 'mat3',
    },
    inputs: {
      aPosition: 'vec3',
      aNormal: 'vec3',
      aUv: 'vec2',
    },
    outputs: {
      vWorldPos: 'vec3',
      vNormal: 'vec3',
      vUv: 'vec2',
    },
  },
  'lighting.frag.glsl': {
    uniforms: {
      uAlbedoMetal: 'sampler2D',
      uNormalRough: 'sampler2D',
      uEmissiveTex: 'sampler2D',
      uDepth: 'highp sampler2D',
      uResolution: 'vec2',
      uCameraPos: 'vec3',
      uInvViewProjection: 'mat4',
      uViewInverse: 'mat4',
      uLightDir: 'vec3[4]',
      uLightColor: 'vec3[4]',
      uDirCount: 'int',
      uPointPos: 'vec3[4]',
      uPointColor: 'vec3[4]',
      uPointCount: 'int',
      uShadowViewProjection: 'mat4[2]',
      uShadowMap0: 'highp sampler2D',
      uShadowMap1: 'highp sampler2D',
      uShadowCount: 'int',
      uShadowTexel: 'float',
      uShadowNormalOffset: 'float',
      uIrradiance: 'sampler2D',
      uEnvIntensity: 'float',
    },
    outputs: {
      o: 'vec4',
    },
  },
  'screen-space.frag.glsl': {
    uniforms: {
      uLit: 'sampler2D',
      uAlbedoMetal: 'sampler2D',
      uNormalRough: 'sampler2D',
      uDepth: 'highp sampler2D',
      uPrefilter: 'sampler2D',
      uBrdfLut: 'sampler2D',
      uResolution: 'vec2',
      uProjection: 'mat4',
      uInvProjection: 'mat4',
      uCameraToWorld: 'mat4',
      uEnvMaxLod: 'float',
      uSsrStrength: 'float',
      uSsgiStrength: 'float',
      uAoStrength: 'float',
    },
    outputs: {
      o: 'vec4',
    },
  },
  'shadow.frag.glsl': {
    outputs: {
      o: 'vec4',
    },
  },
  'shadow.vert.glsl': {
    uniforms: {
      uModel: 'mat4',
      uShadowViewProjection: 'mat4',
    },
    inputs: {
      aPosition: 'vec3',
    },
  },
  'mid.frag.glsl': {
    uniforms: {
      uGlow: 'sampler2D',
      uMid: 'vec2',
    },
    outputs: {
      o: 'vec4',
    },
  },
  'optics.frag.glsl': {
    uniforms: {
      uSrc: 'sampler2D',
      uGlow: 'sampler2D',
      uSize: 'vec2',
      uMid: 'vec2',
      uWeave: 'vec2',
      uContrastAmt: 'float',
      uVignette: 'float',
      uLift: 'float',
      uTint: 'vec3',
    },
    outputs: {
      o: 'vec4',
    },
  },
  'overlay.frag.glsl': {
    uniforms: {
      uSrc: 'sampler2D',
      uSize: 'vec2',
      uWeave: 'vec2',
      uDistortion: 'float',
    },
    outputs: {
      o: 'vec4',
    },
  },
  'pixels.frag.glsl': {
    uniforms: {
      uSrc: 'sampler2D',
      uSize: 'vec2',
      uDistortion: 'float',
      uCA: 'float',
      uSoft: 'float',
      uCornerOn: 'float',
      uSat: 'float',
      uGrain: 'float',
      uChroma: 'float',
      uFlicker: 'float',
      uScale: 'float',
      uFlipY: 'float',
      uSeed: 'uint',
    },
    outputs: {
      o: 'vec4',
    },
  },
  'shutter.frag.glsl': {
    uniforms: {
      uSrc: 'sampler2D',
      uDepth: 'highp sampler2D',
      uSize: 'vec2',
      uWeave: 'vec2',
      uDepthScale: 'float',
      uMode: 'float',
      uMapA: 'vec4[8]',
      uMapT: 'vec4[8]',
      uCenterFwd: 'vec4',
      uCenterRight: 'vec4',
      uCenterUp: 'vec4',
      uCenterTarget: 'vec4',
      uSampFwd: 'vec4[8]',
      uSampRight: 'vec4[8]',
      uSampUp: 'vec4[8]',
      uSampTarget: 'vec4[8]',
    },
    outputs: {
      o: 'vec4',
    },
  },
} as const satisfies ShaderContracts;
