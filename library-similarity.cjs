'use strict'

// Keep a small luma map so cropped and mirrored comparisons survive restarts.
const SIDE = 32

async function fingerprint(image) {
  const rgb = await image
    .clone()
    .flatten({ background: 'white' })
    .resize(SIDE, SIDE, { fit: 'fill' })
    .toColourspace('srgb')
    .raw()
    .toBuffer()
  const gray = Buffer.alloc(SIDE * SIDE)
  const color = [0, 0, 0]
  for (let i = 0; i < gray.length; i++) {
    const r = rgb[3 * i],
      g = rgb[3 * i + 1],
      b = rgb[3 * i + 2]
    gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b)
    color[0] += r
    color[1] += g
    color[2] += b
  }
  return { luma: gray.toString('base64'), color: color.map((c) => Math.round(c / gray.length)) }
}

function sample(gray, scale, offsetX, offsetY, mirror) {
  const values = new Float32Array(64)
  let mean = 0
  for (let row = 0; row < 8; row++) {
    const y = Math.round(offsetY + (row + 0.5) * scale * 4 - 1)
    for (let col = 0; col < 8; col++) {
      const x = Math.round(offsetX + ((mirror ? 7 - col : col) + 0.5) * scale * 4 - 1)
      const i = y * SIDE + x
      const value = (gray[i] + gray[i + 1] + gray[i + SIDE] + gray[i + SIDE + 1]) / 4
      values[row * 8 + col] = value
      mean += value / 64
    }
  }

  let low = 0,
    high = 0,
    energy = 0
  for (let i = 0; i < values.length; i++) {
    const diff = values[i] - mean
    values[i] = diff
    energy += diff * diff
    if (diff > 0) {
      if (i < 32) low |= 1 << i
      else high |= 1 << (i - 32)
    }
  }
  return { low, high, values, norm: Math.sqrt(energy) }
}

function prepare(signature) {
  const gray = Buffer.from(signature.luma, 'base64')
  const probes = []
  for (const scale of [1, 0.9, 0.8, 0.7, 0.6]) {
    const margin = SIDE * (1 - scale)
    const offsets = scale === 1 ? [0] : [margin * 0.2, margin * 0.5, margin * 0.8]
    for (const x of offsets) {
      for (const y of offsets) {
        for (const mirror of [false, true]) probes.push(sample(gray, scale, x, y, mirror))
      }
    }
  }
  return { probes, color: signature.color }
}

function bits(x) {
  x = x - ((x >>> 1) & 0x55555555)
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

function match(probe, other, threshold) {
  const distance = bits(probe.low ^ other.low) + bits(probe.high ^ other.high)
  if (distance > 14 || other.norm < 12) return false
  let product = 0
  for (let i = 0; i < 64; i++) product += probe.values[i] * other.values[i]
  return product > threshold * probe.norm * other.norm
}

function similar(a, b, sharedSource) {
  const left = a.probes[0],
    right = b.probes[0]
  const colorDiff = Math.max(...a.color.map((value, i) => Math.abs(value - b.color[i])))
  if (left.norm < 12 || right.norm < 12) return left.norm < 12 && right.norm < 12 && colorDiff <= 3
  if (colorDiff > 72) return false
  const threshold = sharedSource ? 0.91 : 0.945
  if (match(left, right, threshold) || match(left, b.probes[1], threshold)) return true
  // Check both directions because a tighter crop may have been imported first.
  for (let i = 2; i < a.probes.length; i++) {
    if (match(left, b.probes[i], threshold) || match(right, a.probes[i], threshold)) return true
  }
  return false
}

module.exports = { fingerprint, prepare, similar }
