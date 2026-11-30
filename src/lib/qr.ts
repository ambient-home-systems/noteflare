/**
 * QR codes for shared links (docs/PLAN.md section 19a), made in the browser: the link is never sent
 * anywhere to draw it. Always black on white with the four-module quiet border scanners need, in dark
 * theme too (phones read light-on-dark codes badly). Loaded with the dialog that shows one.
 */
import { encode } from 'uqr'

/** The code's modules, border included: `true` is black. */
export function qrModules(text: string): boolean[][] {
  // M: some damage (a crease, a smudge on paper) still scans, and a long link stays a usable size.
  return encode(text, { ecc: 'M', border: 4 }).data
}

/** One SVG path drawing every black module, in module units (a `viewBox` of 0 0 size size). */
export function qrPath(modules: boolean[][]): string {
  const parts: string[] = []
  modules.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue
      // A run of black modules is one rectangle.
      let end = x
      while (end + 1 < row.length && row[end + 1]) end++
      parts.push(`M${x} ${y}h${end - x + 1}v1h-${end - x + 1}z`)
      x = end
    }
  })
  return parts.join('')
}

/** The code as a PNG, `scale` pixels a module, for saving or printing. */
export async function qrPng(modules: boolean[][], scale = 12): Promise<Blob> {
  const size = modules.length * scale
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, size, size)
  ctx.fillStyle = '#000'
  modules.forEach((row, y) => row.forEach((on, x) => on && ctx.fillRect(x * scale, y * scale, scale, scale)))
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), 'image/png'))
}
