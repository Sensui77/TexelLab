const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
const srgbByte = v => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));

function spans(side, size) {
  return Array.from({ length: size }, (_, i) => {
    if (side < size) {
      const center = Math.max(0, Math.min(side - 1, (i + 0.5) * side / size - 0.5));
      const start = Math.floor(center), mix = center - start;
      return { start, weights: mix ? [1 - mix, mix] : [1] };
    }
    // Express footprint edges in integer units of 1/size source pixels.
    const lo = i * side, hi = lo + side;
    const start = Math.floor(lo / size), end = Math.ceil(hi / size);
    const weights = Array.from({ length: end - start }, (_, j) => {
      const src = (start + j) * size;
      return (Math.min(hi, src + size) - Math.max(lo, src)) / side;
    });
    return { start, weights };
  });
}

// Area reduction (bilinear for enlargement) on alpha-weighted linear RGB.
export function resampleLinearRgba(rgba, width, { left, top, side }, size) {
  const out = new Uint8ClampedArray(size * size * 4);
  if (side === size) {
    for (let y = 0; y < size; y++) {
      const offset = ((top + y) * width + left) * 4;
      out.set(rgba.subarray(offset, offset + size * 4), y * size * 4);
    }
    return out;
  }

  const axis = spans(side, size);
  for (let y = 0; y < size; y++) {
    const ys = axis[y];
    for (let x = 0; x < size; x++) {
      const xs = axis[x];
      let r = 0, g = 0, b = 0, alpha = 0;
      for (let j = 0; j < ys.weights.length; j++) {
        let src = ((top + ys.start + j) * width + left + xs.start) * 4;
        for (let i = 0; i < xs.weights.length; i++, src += 4) {
          const a = rgba[src + 3] * xs.weights[i] * ys.weights[j];
          r += linear[rgba[src]] * a;
          g += linear[rgba[src + 1]] * a;
          b += linear[rgba[src + 2]] * a;
          alpha += a;
        }
      }
      const dst = (y * size + x) * 4;
      if (alpha > 0) {
        out[dst] = srgbByte(r / alpha);
        out[dst + 1] = srgbByte(g / alpha);
        out[dst + 2] = srgbByte(b / alpha);
      }
      out[dst + 3] = Math.round(alpha);
    }
  }
  return out;
}