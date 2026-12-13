const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const x = i / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
});
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function range(values, low = 0.025, high = 0.975) {
  const sorted = values.slice().sort();
  const min = sorted[Math.floor(low * (sorted.length - 1))];
  return [min, Math.max(0.0001, sorted[Math.floor(high * (sorted.length - 1))] - min)];
}

// A periodic box filter has no clamped-edge halo at the tile boundary.
function blur(input, n, radius) {
  const temp = new Float32Array(n * n), out = new Float32Array(n * n);
  const width = 2 * radius + 1;
  for (let y = 0; y < n; y++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += input[y * n + (k + n) % n];
    for (let x = 0; x < n; x++) {
      temp[y * n + x] = sum / width;
      sum += input[y * n + (x + radius + 1) % n] - input[y * n + (x - radius + n) % n];
    }
  }
  for (let x = 0; x < n; x++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += temp[((k + n) % n) * n + x];
    for (let y = 0; y < n; y++) {
      out[y * n + x] = sum / width;
      sum += temp[((y + radius + 1) % n) * n + x] - temp[((y - radius + n) % n) * n + x];
    }
  }
  return out;
}

function closeEdges(channel, n) {
  const w = Math.max(2, Math.round(n * 0.06));
  for (let axis = 0; axis < 2; axis++) for (let y = 0; y < n; y++) {
    for (let x = 0; x < w; x++) {
      const i = axis ? x * n + y : y * n + x;
      const j = axis ? (n - 1 - x) * n + y : y * n + n - 1 - x;
      const v = (channel[j] - channel[i]) * 0.5 * (1 - x / w) ** 2;
      channel[i] += v; channel[j] -= v;
    }
  }
}

// Integral images make four chroma-aware Kuwahara windows constant-cost per pixel.
function simplifyPlanes(channels, n, r, fidelity) {
  const side = n + 2 * r + 1;
  const sums = Array.from({ length: 4 }, () => new Float64Array(side * side));
  for (let y = 1; y < side; y++) {
    const row = ((y - 1 - r + n) % n) * n;
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
    for (let x = 1; x < side; x++) {
      const p = row + (x - 1 - r + n) % n, i = y * side + x;
      const l = channels[0][p], a = channels[1][p], b = channels[2][p];
      s0 += l; s1 += a; s2 += b; s3 += l * l + a * a + b * b;
      sums[0][i] = sums[0][i - side] + s0;
      sums[1][i] = sums[1][i - side] + s1;
      sums[2][i] = sums[2][i - side] + s2;
      sums[3][i] = sums[3][i - side] + s3;
    }
  }
  const out = channels.map(() => new Float32Array(n * n));
  const w = r + 1, den = 1 / (w * w), offsets = [0, r, r * side, r * side + r];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const pixel = y * n + x;
    let best = Infinity;
    for (const off of offsets) {
      const tl = y * side + x + off, tr = tl + w, bl = tl + w * side, br = bl + w;
      const avg = k => (sums[k][br] - sums[k][bl] - sums[k][tr] + sums[k][tl]) * den;
      const l = avg(0), a = avg(1), b = avg(2);
      // A center-color penalty keeps a narrow painted motif from borrowing its background.
      const delta = (l - channels[0][pixel]) ** 2 + (a - channels[1][pixel]) ** 2 + (b - channels[2][pixel]) ** 2;
      const v = avg(3) - l * l - a * a - b * b + fidelity * delta;
      if (v < best) { best = v; out[0][pixel] = l; out[1][pixel] = a; out[2][pixel] = b; }
    }
  }
  return out;
}

function down2(input, n) {
  const out = new Float32Array(n * n), w = n * 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = 2 * y * w + 2 * x;
    out[y * n + x] = (input[i] + input[i + 1] + input[i + w] + input[i + w + 1]) * 0.25;
  }
  return out;
}

export function stylize(rgba, heightRgba, recipe) {
  const { size: n, profile, palette, simplify = 72, relief = 48, dither = 18,
    delight = false, seamless = false } = recipe;
  if (![64, 128, 256, 512].includes(n) || rgba.length !== n * n * 16) throw Error('Invalid input dimensions');
  if (palette.length < 4 || palette.length > 16 || palette.some(c => !/^#[a-f0-9]{6}$/i.test(c))) throw Error('Invalid palette');
  const w = n * 2, count = w * w;
  let planes = Array.from({ length: 3 }, () => new Float32Array(count));
  for (let i = 0; i < count; i++) {
    const r = linear[rgba[i * 4]], g = linear[rgba[i * 4 + 1]], b = linear[rgba[i * 4 + 2]];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    planes[0][i] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    planes[1][i] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    planes[2][i] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  }
  if (seamless) planes.forEach(p => closeEdges(p, w));
  if (delight) {
    const light = blur(blur(planes[0], w, Math.round(w / 12)), w, Math.round(w / 12));
    const mean = light.reduce((a, b) => a + b, 0) / count;
    for (let i = 0; i < count; i++) planes[0][i] *= clamp((mean / Math.max(0.02, light[i])) ** 0.55, 0.82, 1.22);
  }
  const radius = Math.max(1, Math.round((1 + simplify * 0.075) * n / 256 * (profile === 'tile' ? 0.42 : 1)));
  planes = simplifyPlanes(planes, w, radius, profile === 'tile' ? 0.85 : 0.12).map(p => down2(p, n));
  const [L, A, B] = planes, total = n * n;
  const [lo, span] = range(L);
  let height = new Float32Array(total);
  if (heightRgba) {
    const hi = new Float32Array(count);
    for (let i = 0; i < count; i++) hi[i] = heightRgba[i * 4] / 255;
    if (seamless) closeEdges(hi, w);
    height = down2(hi, n);
  } else height = L.slice();
  const [hlo, hspan] = range(height, 0.035, 0.965);
  for (let i = 0; i < total; i++) height[i] = clamp((height[i] - hlo) / hspan);
  const form = blur(height, n, 1), macro = blur(form, n, Math.max(2, Math.round(n / 64)));
  const band = new Float32Array(total), groups = new Uint8Array(total);
  const indices = new Uint8Array(total);
  const split = profile === 'metal' || profile === 'stone';
  const levels = split ? Math.floor(palette.length / 2) : palette.length;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, h = form[i], value = clamp((L[i] - lo) / span);
    const dx = form[y * n + (x + 1) % n] - form[y * n + (x + n - 1) % n];
    const dy = form[((y + 1) % n) * n + x] - form[((y + n - 1) % n) * n + x];
    const edge = Math.abs(dx) + Math.abs(dy);
    let t = 0.08 + value * 0.82;
    if (profile === 'brick' && heightRgba) {
      const face = clamp((h - 0.13) / 0.26);
      t = 0.055 + face * (0.24 + 0.39 * value + 0.18 * h);
    } else if (profile === 'stone') {
      groups[i] = (B[i] > 0.038 && A[i] < 0.005 && value < 0.52) ? levels : 0;
      t = 0.06 + 0.66 * value + 0.22 * h;
    } else if (profile === 'metal') {
      groups[i] = A[i] > 0.015 && B[i] > 0.018 ? levels : 0;
      t = groups[i] ? clamp(value * 2.7 + 0.15) : clamp((value - 0.36) * 1.55);
    } else if (profile === 'tile') t = clamp((L[i] - A[i] * 1.65 - lo) / span);
    else if (profile === 'wood') t = value * 0.7 + h * 0.20 + 0.035;
    const bevel = edge > 0.075 ? clamp((dx + dy) * 1.05, -0.28, 0.25) : 0;
    const crease = Math.min(0, h - macro[i] + 0.065);
    t += (bevel + crease * 0.7) * (relief / 65) * (heightRgba ? 1 : 0.38);
    band[i] = clamp(t) * (levels - 1);
    indices[i] = groups[i] + Math.round(band[i]);
  }
  // Clean isolated clusters before dithering, never erase the intentional hatch.
  const clean = indices.slice();
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, counts = new Uint8Array(palette.length);
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) if (j || k)
      counts[indices[((y + j + n) % n) * n + (x + k + n) % n]]++;
    if (counts[indices[i]] <= 1) {
      let winner = indices[i];
      for (let k = 0; k < counts.length; k++) if (counts[k] > counts[winner]) winner = k;
      if (counts[winner] >= 4) clean[i] = winner;
    }
    const v = band[i], fraction = v - Math.floor(v), width = dither / 100 * 0.48;
    if (clean[i] === indices[i] && width > 0 && Math.abs(fraction - 0.5) < width) {
      const threshold = (bayer[(y % 4) * 4 + x % 4] + 0.5) / 16;
      clean[i] = groups[i] + Math.floor(v) + Number((fraction - 0.5 + width) / (2 * width) > threshold);
    }
  }
  if (seamless) {
    for (let y = 0; y < n; y++) clean[y * n + n - 1] = clean[y * n];
    clean.set(clean.slice(0, n), (n - 1) * n);
  }
  const colors = palette.map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
  const pixels = new Uint8ClampedArray(total * 4), used = new Set();
  for (let i = 0; i < total; i++) {
    const c = colors[clean[i]]; used.add(palette[clean[i]].toLowerCase());
    pixels[i * 4] = c[0]; pixels[i * 4 + 1] = c[1]; pixels[i * 4 + 2] = c[2]; pixels[i * 4 + 3] = 255;
  }
  return { pixels, indices: clean, usedColors: used.size };
}

export function gpl(palette, name = 'TexelLab') {
  return `GIMP Palette\nName: ${name}\nColumns: ${palette.length}\n# TexelLab 2.0\n` +
    palette.map((c, i) => [1, 3, 5].map(k => String(parseInt(c.slice(k, k + 2), 16)).padStart(3)).join(' ') + `\tCor ${i + 1}`).join('\n') + '\n';
}