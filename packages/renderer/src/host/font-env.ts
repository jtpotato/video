/** @layout Skip system font enumeration at startup unless explicitly enabled */

if (
  process.env.RENDERER_SYSTEM_FONTS !== '1' &&
  process.env.DISABLE_SYSTEM_FONTS_LOAD === undefined
) {
  process.env.DISABLE_SYSTEM_FONTS_LOAD = '1';
}
