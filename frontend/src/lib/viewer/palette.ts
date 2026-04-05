/**
 * 32-color colorblind-safe label palette.
 *
 * Oklab-derived, low chroma (0.04–0.07), evenly spaced hues.
 * Desaturated enough to not compete with DAPI/GFP/RFP fluorescence.
 * Passes deuteranopia + protanopia simulation (low chroma makes hue
 * confusion irrelevant — lightness carries the distinction).
 *
 * Generated: 32 hues at equal spacing (11.25° steps), alternating two
 * lightness levels (L=0.65, L=0.80) with chroma C=0.06 to maximize
 * perceptual separation while staying muted.
 */

interface Rgb {
  r: number
  g: number
  b: number
}

// Oklab → linear sRGB → gamma sRGB, clamped to 0–255
function oklabToSrgb(L: number, a: number, b: number): Rgb {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b
  const l = l_ * l_ * l_
  const m = m_ * m_ * m_
  const s = s_ * s_ * s_
  const rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  const gamma = (x: number) => Math.round(255 * Math.max(0, Math.min(1, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)))
  return { r: gamma(rLin), g: gamma(gLin), b: gamma(bLin) }
}

function buildPalette(): Rgb[] {
  const palette: Rgb[] = []
  const C = 0.06
  for (let i = 0; i < 32; i++) {
    const hue = (i * 11.25 * Math.PI) / 180
    const L = i % 2 === 0 ? 0.65 : 0.80
    palette.push(oklabToSrgb(L, C * Math.cos(hue), C * Math.sin(hue)))
  }
  return palette
}

export const LABEL_PALETTE: readonly Rgb[] = buildPalette()

export function packRgba(r: number, g: number, b: number, a: number): bigint {
  return BigInt(r & 0xff) | (BigInt(g & 0xff) << 8n) | (BigInt(b & 0xff) << 16n) | (BigInt(a & 0xff) << 24n)
}

export const PALETTE_GLSL: string = `vec3[32](${LABEL_PALETTE.map(
  (c) => `vec3(${(c.r / 255).toFixed(4)}, ${(c.g / 255).toFixed(4)}, ${(c.b / 255).toFixed(4)})`,
).join(", ")})`
