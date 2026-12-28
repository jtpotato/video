/** @layout Skip system font enumeration at startup unless explicitly enabled */

/**
 * Import this module before `@napi-rs/canvas` in headless hosts.
 *
 * `@napi-rs/canvas` enumerates every installed system font when it loads (~45 ms
 * per process on macOS). Headless rendering uses the bundled Noto fonts, so the
 * enumeration is skipped by default; set `RENDERER_SYSTEM_FONTS=1` to keep system
 * font fallback.
 */
if (
  process.env.RENDERER_SYSTEM_FONTS !== '1' &&
  process.env.DISABLE_SYSTEM_FONTS_LOAD === undefined
) {
  process.env.DISABLE_SYSTEM_FONTS_LOAD = '1';
}
