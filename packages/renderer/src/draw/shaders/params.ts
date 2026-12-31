/** @layout Numeric constants shared by GLSL placeholders, the earth shader mirror, and JS buffers */

export { SHUTTER_SAMPLE_COUNT } from '../../core/photo.ts';

export const DOF_SAMPLE_COUNT = 25;

export const PI = Math.PI;
export const TAU = Math.PI * 2;
export const GLOW_LOD = 4;
export const HALO_PAD = 1.5;
export const HALO_MIN_WIDTH = 1;
export const SUN_DIR_MIN = 0.001;
export const DIRECT_POWER = 0.78;
export const DAY_SOFT_END = 1.8;
export const NIGHT_SOFT_START = 2.2;
export const NIGHT_SOFT_END = 0.4;
export const WARM_SPAN = 3;
export const TWILIGHT_BUMP = 4;
export const TWILIGHT_GAIN = 0.14;
export const TWILIGHT_COLOR: readonly [number, number, number] = [1.15, 0.55, 0.32];
export const GLOW_GAIN = 0.85;
export const HAZE_TAU = 0.085;
export const HAZE_OFFSET = 0.12;
export const HAZE_GAIN = 0.5;
export const PHASE_GAIN = 0.75;
export const ATMO_SOFT_START = 2;
export const ATMO_SOFT_END = 2.4;
export const GLINT_POWER = 48;
export const GLINT_OCEAN_GAIN = 3;
export const GLINT_LOW = 0.12;
export const GLINT_GAIN: readonly [number, number, number] = [1.25, 1.16, 0.98];
export const HALO_GAIN = 0.2;
export const HALO_GATE_LOW = -0.2;
export const HALO_GATE_HIGH = 0.35;
export const HALO_LIT_LOW = 0.35;
export const HALO_LIT_HIGH = 0.65;
export const HALO_SUN_LOW = -0.35;
export const HALO_SUN_HIGH = 0.25;
export const LIMB_POWER = 2;
