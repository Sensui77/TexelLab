// Shared by the CLI and the browser worker. Missing paint controls always mean bypass.
export const ENGINE_VERSION = '2.3';

const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const x = i / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
});
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const percent = v => { const x = Number(v); return Number.isFinite(x) ? clamp(x, 0, 100) : 0; };
const fraction = v => { const x = v == null ? NaN : Number(v); return Number.isFinite(x) ? clamp(x) : 0.5; };
const splitRamp = profile => profile === 'metal' || profile === 'stone';

// Fills every optional field. `delight: true` from 2.0 recipes equals 55.
export function normalizeRecipe(recipe) {
  const cut = recipe.splitAt, rest = recipe.palette?.length - cut;
  return {
    ...recipe,
    simplify: recipe.simplify ?? 72, relief: recipe.relief ?? 48, dither: recipe.dither ?? 18,
    delight: recipe.delight === true ? 55 : percent(recipe.delight),
    calm: percent(recipe.calm), grain: percent(recipe.grain), grout: percent(recipe.grout),
    brush: percent(recipe.brush), ao: percent(recipe.ao),
    strokes: percent(recipe.strokes), ink: percent(recipe.ink), volume: percent(recipe.volume),
    splitAt: splitRamp(recipe.profile) && Number.isInteger(cut) && cut >= 2 && cut <= 8 && rest >= 2 && rest <= 8 ? cut : 0,
    grainAxis: ['x', 'y', 'local'].includes(recipe.grainAxis) ? recipe.grainAxis : 'auto',
    zoom: [2, 4].includes(Number(recipe.zoom)) ? Number(recipe.zoom) : 1,
    cropX: fraction(recipe.cropX), cropY: fraction(recipe.cropY),
    seamless: Boolean(recipe.seamless),
  };
}

// The engine still accepts shorter legacy ramps. The editor creates 8..16 swatches.
export function isPalette(colors) {
  return Array.isArray(colors) && colors.length >= 4 && colors.length <= 16 &&
    colors.every(c => typeof c === 'string' && /^#[a-f0-9]{6}$/i.test(c));
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

// Insert into the largest gap; when shrinking, drop the least distinct interior stop.
// Never interpolate across the stone/moss or metal/rust boundary.
export function resizePalette(recipe, count) {
  const { palette, profile, splitAt } = normalizeRecipe(recipe);
  if (!isPalette(palette) || !Number.isInteger(count) || count < 8 || count > 16) throw Error('Invalid palette size');
  const distance = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  function resize(stops, size) {
    const colors = stops.map(rgb);
    while (colors.length < size) {
      let gap = -1, at = 1;
      for (let i = 1; i < colors.length; i++) {
        const d = distance(colors[i - 1], colors[i]);
        if (d > gap) { gap = d; at = i; }
      }
      colors.splice(at, 0, colors[at].map((c, k) => Math.round((c + colors[at - 1][k]) / 2)));
    }
    while (colors.length > size) {
      let loss = Infinity, at = 1;
      for (let i = 1; i < colors.length - 1; i++) {
        const d = distance(colors[i - 1], colors[i]) + distance(colors[i], colors[i + 1]);
        if (d < loss) { loss = d; at = i; }
      }
      colors.splice(at, 1);
    }
    return colors.map(c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join(''));
  }
  if (!splitRamp(profile)) return { palette: resize(palette, count), splitAt: 0 };
  const old = splitAt || Math.floor(palette.length / 2), next = Math.floor(count / 2);
  return { palette: [...resize(palette.slice(0, old), next), ...resize(palette.slice(old), count - next)], splitAt: next };
}

// The square of the source that becomes the tile. Zoom 2 keeps half of the side, zoom 4 a quarter.
export function cropRect(width, height, recipe = {}) {
  const { zoom, cropX, cropY } = normalizeRecipe(recipe);
  const side = Math.max(1, Math.round(Math.min(width, height) / zoom));
  return { left: Math.round((width - side) * cropX), top: Math.round((height - side) * cropY), side };
}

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

function down2(input, n) {
  const out = new Float32Array(n * n), w = n * 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = 2 * y * w + 2 * x;
    out[y * n + x] = (input[i] + input[i + 1] + input[i + w] + input[i + w + 1]) * 0.25;
  }
  return out;
}

// Integral images make four chroma-aware Kuwahara windows constant-cost per pixel.
// The windows are rx by ry: equal radii give the classic square quadrants,
// a long radius along the fiber turns blotches into veins.
function simplifyPlanes(channels, n, rx, ry, fidelity) {
  const sx = n + 2 * rx + 1, sy = n + 2 * ry + 1;
  const sums = Array.from({ length: 4 }, () => new Float64Array(sx * sy));
  for (let y = 1; y < sy; y++) {
    const row = ((y - 1 - ry + n) % n) * n;
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
    for (let x = 1; x < sx; x++) {
      const p = row + (x - 1 - rx + n) % n, i = y * sx + x;
      const l = channels[0][p], a = channels[1][p], b = channels[2][p];
      s0 += l; s1 += a; s2 += b; s3 += l * l + a * a + b * b;
      sums[0][i] = sums[0][i - sx] + s0;
      sums[1][i] = sums[1][i - sx] + s1;
      sums[2][i] = sums[2][i - sx] + s2;
      sums[3][i] = sums[3][i - sx] + s3;
    }
  }
  const out = channels.map(() => new Float32Array(n * n));
  const wx = rx + 1, wy = ry + 1, den = 1 / (wx * wy), offsets = [0, rx, ry * sx, ry * sx + rx];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const pixel = y * n + x;
    let best = Infinity;
    for (const off of offsets) {
      const tl = y * sx + x + off, tr = tl + wx, bl = tl + wy * sx, br = bl + wx;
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

// Fibers run along the axis where lightness changes the least.
function grainAxis(lightness, n) {
  const soft = blur(lightness, n, Math.max(1, Math.round(n / 256)));
  let across = 0, along = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = soft[y * n + x];
    across += (soft[y * n + (x + 1) % n] - v) ** 2;
    along += (soft[((y + 1) % n) * n + x] - v) ** 2;
  }
  return across > along ? 'y' : 'x';
}

// The small eigenvector of the OKLab structure tensor follows the edge, not its normal.
// Average products rather than angles so opposing gradients reinforce the same stroke.
function tangents(planes, n) {
  const mask = n - 1, total = n * n;
  const xx = new Float32Array(total), xy = new Float32Array(total), yy = new Float32Array(total);
  const radius = Math.max(1, Math.round(n / 128));
  for (let c = 0; c < 3; c++) {
    const p = blur(down2(planes[c], n), n, Math.max(1, Math.round(n / 320)));
    const weight = c === 0 ? 1 : 2;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const dx = p[y * n + ((x + 1) & mask)] - p[y * n + ((x - 1) & mask)];
      const dy = p[((y + 1) & mask) * n + x] - p[((y - 1) & mask) * n + x];
      xx[i] += weight * dx * dx; xy[i] += weight * dx * dy; yy[i] += weight * dy * dy;
    }
  }
  const [a, b, c] = [xx, xy, yy].map(p => blur(blur(p, n, radius), n, radius));
  const tx = new Float32Array(total), ty = new Float32Array(total), coherence = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const u = c[i] - a[i], v = -2 * b[i];
    const confidence = Math.sqrt(u * u + v * v) / (a[i] + c[i] + 1e-7);
    const angle = confidence > 0.05 ? Math.atan2(v, u) * 0.5 : 0;
    tx[i] = Math.cos(angle); ty[i] = Math.sin(angle);
    coherence[i] = smoothstep(0.05, 0.85, confidence);
  }
  return { tx, ty, coherence };
}

// For rotated quadrants, integrate a 2x2 footprint at each tap on the 2x source.
// Bound the tap count even at 512 px; the axis-aligned path still uses integral images.
function localKuwahara(planes, n, radius, strength, fidelity, flow) {
  const w = 2 * n, mask = w - 1;
  const [L, A, B] = planes.map(p => {
    const samples = new Float32Array(w * w);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      const next = (x + 1) & mask, row = y * w, below = ((y + 1) & mask) * w;
      samples[row + x] = (p[row + x] + p[row + next] + p[below + x] + p[below + next]) * 0.25;
    }
    return samples;
  });
  const out = planes.map(() => new Float32Array(n * n));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, center = 2 * (y * w + x), stretch = strength * flow.coherence[i];
    const tx = flow.tx[i], ty = flow.ty[i];
    const along = radius * (1 + 4 * stretch), across = Math.max(1, radius * (1 - 0.8 * stretch));
    const nu = Math.min(12, Math.round(along)), nv = Math.min(6, Math.round(across));
    const den = 1 / ((nu + 1) * (nv + 1));
    let best = Infinity;
    for (let q = 0; q < 4; q++) {
      const du = (q & 1 ? -along : along) / nu, dv = (q & 2 ? -across : across) / nv;
      let l = 0, a = 0, b = 0, sum2 = 0;
      for (let v = 0; v <= nv; v++) for (let u = 0; u <= nu; u++) {
        const sx = (2 * x + Math.round(tx * u * du - ty * v * dv)) & mask;
        const sy = (2 * y + Math.round(ty * u * du + tx * v * dv)) & mask;
        const p = sy * w + sx, dl = L[p], da = A[p], db = B[p];
        l += dl; a += da; b += db; sum2 += dl * dl + da * da + db * db;
      }
      l *= den; a *= den; b *= den;
      const delta = (l - L[center]) ** 2 + (a - A[center]) ** 2 + (b - B[center]) ** 2;
      const score = sum2 * den - l * l - a * a - b * b + fidelity * delta;
      if (score < best) { best = score; out[0][i] = l; out[1][i] = a; out[2][i] = b; }
    }
  }
  return out;
}

// Wrap the lattice, not a rotated coordinate system. All tile sizes are powers of two.
function periodicNoise(n, seed) {
  const mask = n - 1, grid = new Float32Array(n * n);
  for (let i = 0; i < grid.length; i++) {
    let h = i ^ seed;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    grid[i] = ((h ^ (h >>> 16)) >>> 0) / 4294967296 - 0.5;
  }
  return (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const x0 = ix & mask, x1 = (ix + 1) & mask, y0 = (iy & mask) * n, y1 = ((iy + 1) & mask) * n;
    return (grid[y0 + x0] * (1 - fx) + grid[y0 + x1] * fx) * (1 - fy) +
           (grid[y1 + x0] * (1 - fx) + grid[y1 + x1] * fx) * fy;
  };
}

function charcoalMask(n, flow) {
  const hairs = periodicNoise(n, 0x2d89), tufts = periodicNoise(n / 2, 0x7c15);
  const radius = Math.max(3, Math.round(n / 48)), scale = 1 / Math.sqrt(2 * radius + 1);
  return (x, y, i) => {
    const dx = flow.tx[i], dy = flow.ty[i];
    let thin = 0, broad = 0;
    // Symmetric line integrals are invariant to the tangent flipping sign. A little
    // unfiltered tooth breaks the long marks into dry streaks, not a global noise pass.
    for (let k = -radius; k <= radius; k++) {
      thin += hairs(x + dx * k, y + dy * k);
      broad += tufts(x * 0.5 + dx * k, y * 0.5 + dy * k);
    }
    const grain = (0.84 * thin + 0.46 * broad) * scale + 0.24 * hairs(x + 31, y + 17);
    return smoothstep(-0.5, 0.5, grain);
  };
}

// Positive curvature at a medium scale, feathered across the shoulders of a hollow.
function ambientOcclusion(height, n, span) {
  const radius = Math.max(3, Math.round(n / 28));
  const near = blur(blur(height, n, 1), n, Math.max(1, Math.round(radius / 5)));
  const surround = blur(blur(near, n, radius), n, radius);
  // Use unclipped heights: a small pit can fall entirely below the relief percentile.
  const scale = Math.max(4 / 255, span);
  for (let i = 0; i < near.length; i++) near[i] = smoothstep(0.01, 0.4, (surround[i] - near[i]) / scale);
  return blur(near, n, Math.max(1, Math.round(radius / 3)));
}

// Dead zone. A periodic bilateral grid (x, y, lightness) finds the regional dominant color
// without mixing a chip into the wall around it. Pixels closer to that color than the threshold
// collapse onto it; a real change of color or height keeps its own value.
function flattenCalm(planes, elevation, w, amount) {
  const count = w * w, threshold = 0.1 * amount, sigma = Math.max(0.012, threshold);
  const soften = Math.max(1, Math.round(w / 256));
  const guide = planes.map(p => blur(p, w, soften));
  const fields = [null, ...planes];
  let relief = null, reliefWeight = 0;
  if (elevation) {
    relief = blur(elevation, w, soften);
    const sample = new Float32Array(Math.ceil(count / 7));
    for (let i = 0; i < sample.length; i++) sample[i] = relief[Math.min(count - 1, i * 7)];
    reliefWeight = Math.min(1, 0.25 / range(sample, 0.035, 0.965)[1]);
    fields.push(relief);
  }
  const cells = 12, cell = w / cells, depth = Math.ceil(1 / sigma) + 2, slab = cells * cells * depth;
  let grid = fields.map(() => new Float64Array(slab));
  for (let y = 0; y < w; y++) {
    const row = Math.min(cells - 1, Math.floor(y / cell)) * cells;
    for (let x = 0; x < w; x++) {
      const i = y * w + x, z = clamp(guide[0][i]) / sigma, z0 = Math.floor(z), far = z - z0, near = 1 - far;
      const node = (row + Math.min(cells - 1, Math.floor(x / cell))) * depth + z0;
      grid[0][node] += near; grid[0][node + 1] += far;
      for (let k = 1; k < fields.length; k++) {
        const v = fields[k][i];
        grid[k][node] += v * near; grid[k][node + 1] += v * far;
      }
    }
  }
  const at = (cx, cy) => (((cy + cells) % cells) * cells + (cx + cells) % cells) * depth;
  grid = grid.map(source => {
    let a = source, b = new Float64Array(slab);
    for (let pass = 0; pass < 4; pass++) {
      const dx = pass % 2 ? 0 : 1, dy = pass % 2;
      for (let cy = 0; cy < cells; cy++) for (let cx = 0; cx < cells; cx++) {
        const o = at(cx, cy), p = at(cx - dx, cy - dy), q = at(cx + dx, cy + dy);
        for (let z = 0; z < depth; z++) b[o + z] = (a[p + z] + 2 * a[o + z] + a[q + z]) * 0.25;
      }
      [a, b] = [b, a];
    }
    for (let o = 0; o < slab; o += depth) for (let z = 0; z < depth; z++)
      b[o + z] = (a[o + Math.max(0, z - 1)] + 2 * a[o + z] + a[o + Math.min(depth - 1, z + 1)]) * 0.25;
    return b;
  });
  const out = planes.map(() => new Float32Array(count)), calm = new Float32Array(count);
  let n00 = 0, n01 = 0, n10 = 0, n11 = 0, w00 = 0, w01 = 0, w10 = 0, w11 = 0, far = 0;
  const read = g => (g[n00] * w00 + g[n01] * w01 + g[n10] * w10 + g[n11] * w11) * (1 - far) +
    (g[n00 + 1] * w00 + g[n01 + 1] * w01 + g[n10 + 1] * w10 + g[n11 + 1] * w11) * far;
  for (let y = 0; y < w; y++) {
    const gy = (y + 0.5) / cell - 0.5, y0 = Math.floor(gy), fy = gy - y0;
    for (let x = 0; x < w; x++) {
      const gx = (x + 0.5) / cell - 0.5, x0 = Math.floor(gx), fx = gx - x0;
      const i = y * w + x, z = clamp(guide[0][i]) / sigma, z0 = Math.floor(z);
      far = z - z0;
      n00 = at(x0, y0) + z0; n01 = at(x0 + 1, y0) + z0; n10 = at(x0, y0 + 1) + z0; n11 = at(x0 + 1, y0 + 1) + z0;
      w00 = (1 - fx) * (1 - fy); w01 = fx * (1 - fy); w10 = (1 - fx) * fy; w11 = fx * fy;
      const weight = read(grid[0]);
      if (weight < 1e-9) { for (let c = 0; c < 3; c++) out[c][i] = planes[c][i]; continue; }
      const l = read(grid[1]) / weight, a = read(grid[2]) / weight, b = read(grid[3]) / weight;
      let distance = (guide[0][i] - l) ** 2 + 4 * ((guide[1][i] - a) ** 2 + (guide[2][i] - b) ** 2);
      if (relief) distance += ((relief[i] - read(grid[4]) / weight) * reliefWeight) ** 2;
      const keep = smoothstep(threshold, 2 * threshold, Math.sqrt(distance));
      out[0][i] = l + (planes[0][i] - l) * keep;
      out[1][i] = a + (planes[1][i] - a) * keep;
      out[2][i] = b + (planes[2][i] - b) * keep;
      calm[i] = 1 - keep;
    }
  }
  return { planes: out, calm, guide: guide[0] };
}

// A flattened surface must land on the center of one tone, not on the frontier between two.
// The tone axis is warped so that every populated mode sits on an integer level.
function centerModes(band, groups, ids, tops) {
  const total = band.length;
  for (const id of ids) {
    const levels = tops[id] + 1, bins = (levels - 1) * 8 + 1;
    const hist = new Float64Array(bins);
    let members = 0;
    for (let i = 0; i < total; i++) if (groups[i] === id) { hist[Math.round(band[i] * 8)]++; members++; }
    if (members < total * 0.02) continue;
    const soft = hist.map((v, k) => (2 * v + (hist[k - 1] || 0) + (hist[k + 1] || 0)) / 4);
    const modes = [];
    for (let k = 0; k < bins; k++) {
      let peak = soft[k] > 0, mass = 0, moment = 0;
      for (let j = Math.max(0, k - 5); j <= Math.min(bins - 1, k + 5) && peak; j++)
        if (soft[j] > soft[k] || (soft[j] === soft[k] && j < k)) peak = false;
      if (!peak) continue;
      for (let j = Math.max(0, k - 3); j <= Math.min(bins - 1, k + 3); j++) { mass += hist[j]; moment += hist[j] * j; }
      if (mass >= members * 0.07) modes.push(moment / mass / 8);
    }
    if (!modes.length || modes.length > levels) continue;
    const targets = modes.map(m => Math.round(m));
    for (let j = 1; j < targets.length; j++) if (targets[j] <= targets[j - 1]) targets[j] = targets[j - 1] + 1;
    for (let j = targets.length - 1; j >= 0; j--) targets[j] = Math.min(targets[j], levels - 1 - (targets.length - 1 - j));
    const xs = [0, ...modes, levels - 1], ys = [0, ...targets, levels - 1];
    for (let i = 0; i < total; i++) if (groups[i] === id) {
      const v = band[i];
      let s = 1;
      while (s < xs.length - 1 && v > xs[s]) s++;
      const from = xs[s - 1], to = xs[s];
      band[i] = to - from < 1e-6 ? ys[s] : ys[s - 1] + (ys[s] - ys[s - 1]) * (v - from) / (to - from);
    }
  }
}

// Joints, right before quantization.
// 1. Ink line: a valley at most two pixels wide becomes one solid darker pixel and its shoulders
//    return to the face they belong to.
// 2. Edge snap: a pixel caught halfway up a steep ramp moves to the closer side (ties go to the joint).
function reinforceJoints(band, groups, n, tops, strength) {
  const total = n * n, at = (x, y) => ((y + n) % n) * n + (x + n) % n;
  const pull = clamp(strength * 1.6);
  const axes = [[1, 0], [0, 1], [1, 1], [1, -1]];
  const rise = new Float32Array(total), across = new Uint8Array(total), mark = new Uint8Array(total);
  const along = new Float32Array(total), depth = new Float32Array(total);
  axes.forEach(([dx, dy], axis) => {
    // Averaging along the joint keeps the line in one column instead of following the noise.
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      let sum = 0, weight = 0;
      for (let k = -2; k <= 2; k++) {
        const q = at(x - dy * k, y + dx * k);
        if (groups[q] === groups[i]) { sum += band[q]; weight++; }
      }
      along[i] = sum / weight;
    }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, v = along[i], group = groups[i];
      const a1 = at(x - dx, y - dy), b1 = at(x + dx, y + dy);
      // The first pixel after a clear step down, unless the next one is clearly deeper:
      // a joint that straddles two pixels always inks the same one, whatever the noise says.
      if (groups[a1] !== group || groups[b1] !== group || along[a1] - v < 0.5 || along[b1] - v <= -0.5) continue;
      const a2 = at(x - 2 * dx, y - 2 * dy), b2 = at(x + 2 * dx, y + 2 * dy);
      const before = Math.max(along[a1], groups[a2] === group ? along[a2] : 0);
      const after = Math.max(along[b1], groups[b2] === group ? along[b2] : 0);
      const height = Math.min(before, after) - v;
      // The average finds where the line runs; the pixel itself must still be a real valley,
      // otherwise the line would grow past the tip of every dark shape.
      const own = Math.min(Math.max(band[a1], groups[a2] === group ? band[a2] : 0), Math.max(band[b1], groups[b2] === group ? band[b2] : 0)) - band[i];
      if (own >= 0.4 && height > rise[i]) { rise[i] = height; across[i] = axis; depth[i] = Math.min(v, along[b1]); }
    }
  });
  for (let i = 0; i < total; i++) mark[i] = rise[i] >= 0.9 ? 2 : rise[i] >= 0.4 ? 1 : 0;
  // Hysteresis keeps a line continuous where the joint fades for a pixel or two.
  for (let pass = 0; pass < 2; pass++) {
    const grown = mark.slice();
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (mark[i] !== 1) continue;
      for (let j = -1; j <= 1 && grown[i] === 1; j++) for (let k = -1; k <= 1; k++)
        if (mark[at(x + k, y + j)] === 2) { grown[i] = 2; break; }
    }
    mark.set(grown);
  }
  // A joint is a line. A short mark is only the tip of a larger shape and keeps its form.
  const shortest = Math.max(4, Math.round(n / 20)), queue = new Int32Array(total), seen = new Uint8Array(total);
  for (let start = 0; start < total; start++) {
    if (mark[start] !== 2 || seen[start]) continue;
    let size = 0, head = 0;
    queue[size++] = start; seen[start] = 1;
    while (head < size) {
      const i = queue[head++], x = i % n, y = (i - x) / n;
      for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        const q = at(x + k, y + j);
        if (mark[q] === 2 && !seen[q]) { seen[q] = 1; queue[size++] = q; }
      }
    }
    if (size < shortest) for (let k = 0; k < size; k++) mark[queue[k]] = 0;
  }
  const next = band.slice();
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x;
    if (mark[i] !== 2) continue;
    const [dx, dy] = axes[across[i]];
    for (let side = -1; side <= 1; side += 2) {
      const q = at(x + side * dx, y + side * dy), outer = at(x + 2 * side * dx, y + 2 * side * dy);
      if (groups[q] !== groups[i]) continue;
      if (mark[q] !== 2 && groups[outer] === groups[i] && band[outer] - band[q] >= 0.4)
        next[q] = band[q] + (band[outer] - band[q]) * pull;
    }
    // Rounded to a whole tone: an ink line is solid, the dithering never hatches it.
    next[i] = Math.round(Math.min(depth[i] - strength, depth[i] * (1 - strength * (0.6 + 0.4 * clamp(rise[i] / 2)))));
  }
  const rays = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
  const need = 2.4 - strength, gap = 0.6 - 0.25 * strength;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, v = next[i], group = groups[i];
    let contrast = 0, target = v;
    if (mark[i] !== 2) for (const [dx, dy] of rays) {
      let lo = v, hi = v;
      for (let s = 1; s <= 2; s++) {
        const q = at(x - dx * s, y - dy * s);
        if (groups[q] !== group || next[q] > lo - 0.05) break;
        lo = next[q];
      }
      for (let s = 1; s <= 2; s++) {
        const q = at(x + dx * s, y + dy * s);
        if (groups[q] !== group || next[q] < hi + 0.05) break;
        hi = next[q];
      }
      if (v - lo >= gap && hi - v >= gap && hi - lo >= need && hi - lo > contrast) {
        contrast = hi - lo;
        target = v - lo <= contrast * 0.5 ? lo : hi;
      }
    }
    band[i] = clamp(v + (target - v) * pull, 0, tops[group]);
  }
  return mark;
}

// Paint on the continuous tone of each sub-ramp. Keep a separate, unpainted guide:
// neither dither nor a brush mark should be detected as a new block or contour.
function paintGuide(L, height, mapped, profile, lo, span, hlo, hspan) {
  // Sparse joints may be outside both percentiles. A constant channel has no structure.
  function normalize(p, low, width) {
    if (width < 0.001) {
      const high = p.reduce((a, v) => Math.max(a, v), -Infinity);
      low = p.reduce((a, v) => Math.min(a, v), Infinity);
      width = high - low;
    }
    return width < 0.001 ? null : p.map(v => clamp((v - low) / width));
  }
  const light = normalize(L, lo, span), depth = mapped && normalize(height, hlo, hspan);
  if (!depth) return light || new Float32Array(L.length);
  if (!light || profile === 'brick' || profile === 'wood' || profile === 'tile') return depth;

  // Some scans encode the recesses of stone as white rather than black.
  let sumL = 0, sumH = 0, product = 0;
  for (let i = 0; i < L.length; i++) {
    sumL += light[i]; sumH += depth[i]; product += light[i] * depth[i];
  }
  const inverted = profile === 'stone' && product < sumL * sumH / L.length;
  const weight = profile === 'stone' ? 0.65 : 0.32;
  for (let i = 0; i < L.length; i++) depth[i] = (1 - weight) * light[i] + weight * (inverted ? 1 - depth[i] : depth[i]);
  return depth;
}

// With no displacement map, a white mortar line can masquerade as a raised brick.
// Compare narrow peaks and valleys, not the overall brightness of the photograph.
function brightMortar(guide, n) {
  const mask = n - 1, step = Math.max(2, Math.round(n / 35));
  const sample = (x, y) => guide[(y & mask) * n + (x & mask)];
  let peaks = 0, valleys = 0;
  for (const [dx, dy] of [[step, 0], [0, step]]) {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const v = sample(x, y), a = sample(x - dx, y - dy) - v, b = sample(x + dx, y + dy) - v;
      peaks += Math.max(0, Math.min(-a, -b)) ** 2;
      valleys += Math.max(0, Math.min(a, b)) ** 2;
    }
  }
  return peaks > Math.max(valleys * 1.55, n * n * 0.004);
}

// Flood the faces between recesses, across tile boundaries. Unwrapped coordinates
// give each piece its own center, even when half of it is on the opposite edge.
function shadeBlocks({ n, guide, band, groups, tops, joints }, strength, profile, mapped) {
  const total = n * n, mask = n - 1;
  const mortar = !mapped && profile === 'brick' && brightMortar(guide, n);
  if (mortar) for (let i = 0; i < total; i++) guide[i] = 1 - guide[i];
  const local = blur(guide, n, Math.max(3, Math.round(n / 24)));
  const label = new Int32Array(total), xPos = new Int16Array(total), yPos = new Int16Array(total);
  const queue = new Int32Array(total), rim = new Int32Array(total), distance = new Uint16Array(total);
  const dx = [-1, 1, 0, 0], dy = [0, 0, -1, 1];
  const at = (x, y) => (y & mask) * n + (x & mask);
  for (let i = 0; i < total; i++) {
    if (joints?.[i] === 2) { label[i] = -1; continue; }
    if (guide[i] < local[i] - 0.075) label[i] = -1;
    if (mortar) {
      const face = smoothstep(0.06, 0.37, guide[i]);
      band[i] += strength * (tops[0] * (0.045 + face * (0.72 - 0.32 * guide[i])) - band[i]);
    } else if (mapped && profile === 'stone' && groups[i] === 0) {
      band[i] += strength * 0.58 * (tops[0] * (0.07 + 0.83 * guide[i]) - band[i]);
    }
  }
  for (let start = 0; start < total; start++) {
    if (label[start]) continue;
    const id = start + 1, group = groups[start];
    let size = 1, border = 0, sumX = 0, sumY = 0, mean = 0;
    let x0 = 0, x1 = 0, y0 = 0, y1 = 0, wrapX = false, wrapY = false;
    label[start] = id; queue[0] = start;
    for (let head = 0; head < size; head++) {
      const i = queue[head], x = i & mask, y = (i - x) / n, u = xPos[i], v = yPos[i];
      sumX += u; sumY += v; mean += band[i];
      x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
      let edge = false;
      for (let k = 0; k < 4; k++) {
        const q = at(x + dx[k], y + dy[k]);
        if (label[q] < 0 || groups[q] !== group || Math.abs(guide[q] - guide[i]) > 0.19) {
          edge = true; continue;
        }
        if (!label[q]) {
          label[q] = id; queue[size++] = q; xPos[q] = u + dx[k]; yPos[q] = v + dy[k];
        } else if (label[q] === id) {
          if (xPos[q] !== u + dx[k]) wrapX = true;
          if (yPos[q] !== v + dy[k]) wrapY = true;
        }
      }
      if (edge) { rim[border++] = i; distance[i] = 1; }
    }
    if (!border || (wrapX && wrapY) || size < Math.max(12, total / 2200) || x1 - x0 < 3 || y1 - y0 < 3) continue;

    // Inward wavefront from the actual silhouette, not a grid or a global emboss.
    let radius = 1;
    for (let head = 0; head < border; head++) {
      const i = rim[head], x = i & mask, y = (i - x) / n;
      for (let k = 0; k < 4; k++) {
        const q = at(x + dx[k], y + dy[k]);
        if (label[q] === id && !distance[q]) {
          distance[q] = radius = distance[i] + 1; rim[border++] = q;
        }
      }
    }
    if (radius < 2) continue;
    const cx = sumX / size, cy = sumY / size, top = tops[group];
    const sx = wrapX ? 0 : 2 / (x1 - x0), sy = wrapY ? 0 : 2 / (y1 - y0);
    const depth = q => label[q] === id ? distance[q] : 0;
    const reach = Math.max(1, Math.round(radius * 0.35));
    // Leave headroom for both light and shadow on otherwise clipped faces.
    mean = clamp(mean / size, 0.27 * top, 0.84 * top);
    for (let k = 0; k < size; k++) {
      const i = queue[k], x = i & mask, y = (i - x) / n;
      const nx = depth(at(x + reach, y)) - depth(at(x - reach, y));
      const ny = depth(at(x, y + reach)) - depth(at(x, y - reach));
      const bevel = (0.56 * nx + 0.83 * ny) / Math.max(reach, Math.sqrt(nx * nx + ny * ny));
      const slope = 0.58 * (cx - xPos[i]) * sx + 0.82 * (cy - yPos[i]) * sy;
      const edge = 1 - smoothstep(0.04, 0.72, (distance[i] - 0.5) / radius);
      const light = 0.135 * slope + 0.19 * edge * bevel + 0.035 - 0.064 * edge;
      band[i] = clamp(band[i] + strength * (light * top + 0.27 * (mean - band[i])), 0, top);
    }
  }
}

// Each mark has one pigment pickup, a pair of curved half-paths and a tapered
// footprint. Lay down the broad masses first, then shorter, drier accents.
function paintStrokes({ n, guide, band, groups, tops, joints }, source, flow, strength, axis, grain) {
  const mask = n - 1, scale = Math.max(0.56, n / 256);
  const fiber = axis ? grain / 100 : 0;
  const at = (x, y) => (y & mask) * n + (x & mask);
  const coverage = new Float32Array(band.length), pigment = new Float32Array(band.length);
  const touched = new Int32Array(band.length);
  const drift = periodicNoise(8, 0x578d);
  let seed = 0x2c9277b5;
  const random = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  for (const fine of [false, true]) {
    const cells = Math.round(n / (scale * (fine ? 4.7 : 6.5)));
    for (let cell = 0; cell < cells * cells; cell++) {
      const x0 = Math.floor((cell % cells + random()) * n / cells);
      const y0 = Math.floor((Math.floor(cell / cells) + random()) * n / cells);
      const i = at(x0, y0), top = tops[groups[i]], base = source[i];
      const radius = scale * (fine ? 1.05 : 2.65) * (0.7 + random() * 0.6) * (1 - 0.36 * fiber);
      const length = scale * (fine ? 5.6 : 10.5) * (0.7 + random() * 0.65) * (1 + 0.7 * fiber);
      const tilt = random() - 0.5, bend = (random() - 0.5) * 0.09;
      const load = (random() - 0.48) * (fine ? 3.5 : 2.5) * Math.min(1, top / 6);
      const dry = random(), slant = random() - 0.5;
      if (joints?.[i] === 2) continue;
      let count = 0;
      const freeAngle = -0.38 + drift(x0 * 8 / n, y0 * 8 / n) * 1.45;
      const angle = (axis === 'y' ? Math.PI / 2 : 0) + freeAngle * (1 - fiber);
      const trust = flow.coherence[i] * (1 - 0.66 * fiber);
      let ax = Math.cos(angle), ay = Math.sin(angle);
      const sign = ax * flow.tx[i] + ay * flow.ty[i] < 0 ? -1 : 1;
      ax += (flow.tx[i] * sign - ax) * trust; ay += (flow.ty[i] * sign - ay) * trust;
      const turn = tilt * (0.76 - 0.56 * trust) * (1 - fiber), inv = 1 / Math.sqrt((ax * ax + ay * ay) * (1 + turn * turn));
      const vx = (ax - ay * turn) * inv, vy = (ay + ax * turn) * inv;
      for (const side of [-1, 1]) {
        let x = x0, y = y0, tx = vx * side, ty = vy * side;
        const steps = Math.max(2, Math.ceil(length * (1 + slant * side)));
        for (let s = 0; s < steps; s++) {
          const px = Math.round(x), py = Math.round(y), p = at(px, py);
          if (groups[p] !== groups[i] || joints?.[p] === 2 || Math.abs(guide[p] - guide[i]) > 0.23 || Math.abs(source[p] - base) > top * 0.28) break;
          // Resolve the sign ambiguity of the tensor at every step; momentum limits tight turns.
          const dir = flow.tx[p] * tx + flow.ty[p] * ty < 0 ? -1 : 1;
          const follow = (flow.ty[p] * tx - flow.tx[p] * ty) * dir * flow.coherence[p];
          const steer = (1 - fiber) * (clamp(follow * 0.4, -0.18, 0.18) + bend * side / scale);
          const norm = 1 / Math.sqrt(1 + steer * steer), nx = (tx - steer * ty) * norm;
          ty = (ty + steer * tx) * norm; tx = nx;
          const t = s / steps, pressure = 1 - smoothstep(side < 0 ? 0.48 : 0.08, 1, t);
          const width = radius * (0.2 + 0.8 * pressure), extent = Math.ceil(width + 0.6);
          for (let yy = py - extent; yy <= py + extent; yy++) for (let xx = px - extent; xx <= px + extent; xx++) {
            const u = (xx - x) * tx + (yy - y) * ty, v = ((yy - y) * tx - (xx - x) * ty) * side;
            if (Math.abs(u) > 1.25 || Math.abs(v) > width + 0.45) continue;
            const q = at(xx, yy);
            if (groups[q] !== groups[i] || joints?.[q] === 2) continue;
            const jump = Math.max(Math.abs(guide[i] - guide[q]), Math.abs(source[q] - base) / top);
            const tooth = 0.5 + 0.5 * Math.sin(4.7 * v / scale + 17 * dry);
            const alpha = clamp(width + 0.45 - Math.abs(v)) * clamp(1.5 - Math.abs(u)) *
              (1 - smoothstep(0.12, 0.3, jump)) * (0.92 - dry * tooth * 0.38) * (0.45 + 0.55 * pressure);
            if (alpha <= coverage[q]) continue;
            if (!coverage[q]) touched[count++] = q;
            coverage[q] = alpha;
            pigment[q] = clamp(base + load + 0.46 * (tooth - 0.5) - 0.28 * v / radius, 0, top);
          }
          x += tx; y += ty;
        }
      }
      // Composite once per stroke, so overlapping dabs do not leave a chain of dots.
      for (let k = 0; k < count; k++) {
        const q = touched[k];
        band[q] += coverage[q] * (pigment[q] - band[q]); coverage[q] = 0;
      }
    }
  }
  for (let i = 0; i < band.length; i++) band[i] = source[i] + strength * (band[i] - source[i]);
}

// Trace only local maxima across a real edge. Pressure varies more slowly than
// the tip's sideways wobble; shadow contours and broken lit lips are asymmetric.
function drawInk({ n, guide, band, groups, tops, joints }, base, strength) {
  const mask = n - 1, scale = Math.max(0.7, n / 256), radius = Math.ceil(2 * scale);
  const at = (x, y) => (y & mask) * n + (x & mask);
  const steps = Math.min(n / 2, 64);
  const pressure = periodicNoise(16, 0x34a9), wobble = periodicNoise(steps, 0x457a);
  const dark = new Float32Array(band.length), gleam = new Float32Array(band.length);
  const line = new Float32Array(band.length);
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, q = at(x + dx, y + dy);
      const step = base[q] / tops[groups[q]] - base[i] / tops[groups[i]], h = guide[q] - guide[i];
      line[i] = groups[i] !== groups[q] ? (h >= 0 ? 0.45 : -0.45) : Math.abs(step) > Math.abs(h) ? step : h;
    }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, edge = Math.abs(line[i]), side = Math.sign(line[i]);
      if (edge < 0.085 || edge < side * line[at(x - dx, y - dy)] || edge <= side * line[at(x + dx, y + dy)]) continue;
      const jitter = wobble(x * steps / n, y * steps / n);
      const force = smoothstep(-0.3, 0.23, pressure(x * 16 / n, y * 16 / n) + 0.42 * jitter);
      const weight = smoothstep(0.085, 0.4, edge) * (0.2 + 0.8 * force);
      const width = (0.38 + 0.66 * force) * scale;
      for (let k = 1 - radius; k <= radius; k++) {
        const q = at(x + dx * k, y + dy * k);
        const u = (k - 0.5) * side - 1.5 * scale * jitter;
        const shadow = weight * clamp(width + 0.55 - Math.abs(u + 0.36 * scale));
        dark[q] = Math.max(dark[q], shadow * (side < 0 ? 1 : 0.63));
        if (side > 0) gleam[q] = Math.max(gleam[q], weight * clamp(0.64 * scale + 0.6 - Math.abs(u - scale)));
      }
    }
  }
  for (let i = 0; i < band.length; i++) if (joints?.[i] !== 2) {
    const top = tops[groups[i]];
    band[i] = clamp(band[i] + strength * top * (0.24 * gleam[i] - 0.34 * dark[i]), 0, top);
  }
}

export function stylize(rgba, heightRgba, input) {
  const recipe = normalizeRecipe(input);
  const { size: n, profile, palette, simplify, relief, dither, delight, calm, grain, grout, brush, ao, seamless } = recipe;
  if (![64, 128, 256, 512].includes(n) || rgba.length !== n * n * 16) throw Error('Invalid input dimensions');
  if (heightRgba && heightRgba.length !== rgba.length) throw Error('Invalid height dimensions');
  if (!isPalette(palette)) throw Error('Invalid palette');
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
  let elevation = null;
  if (heightRgba) {
    elevation = new Float32Array(count);
    for (let i = 0; i < count; i++) elevation[i] = heightRgba[i * 4] / 255;
    if (seamless) closeEdges(elevation, w);
  }

  // Delight: a soft high-pass with a large radius. Up to 55 only the strength grows;
  // above it the radius also tightens to reach a single darker brick or stain.
  if (delight > 0) {
    const amount = delight / 100, tight = clamp((amount - 0.55) / 0.45);
    const reach = Math.max(1, Math.round(w / (12 + 12 * tight)));
    const light = blur(blur(planes[0], w, reach), w, reach);
    const mean = light.reduce((a, b) => a + b, 0) / count;
    const floor = 1 - amount * 0.18 / 0.55, ceiling = 1 + amount * 0.4;
    for (let i = 0; i < count; i++) planes[0][i] *= clamp((mean / Math.max(0.02, light[i])) ** amount, floor, ceiling);
  }

  // Dead zone before Kuwahara: flatten what is calm.
  let calmMap = null, toneGuide = null;
  if (calm > 0) {
    const flat = flattenCalm(planes, elevation, w, calm / 100);
    planes = flat.planes; calmMap = down2(flat.calm, n); toneGuide = down2(flat.guide, n);
  }

  const radius = Math.max(1, Math.round((1 + simplify * 0.075) * n / 256 * (profile === 'tile' ? 0.42 : 1)));
  const fidelity = profile === 'tile' ? 0.85 : 0.12;
  const local = grain > 0 && recipe.grainAxis === 'local', charcoal = brush > 0 && dither > 0;
  const painting = recipe.strokes > 0 || recipe.ink > 0 || recipe.volume > 0;
  const flow = local || charcoal || recipe.strokes > 0 ? tangents(planes, n) : null;
  let axis = null;
  if (local) {
    planes = localKuwahara(planes, n, radius, grain / 100, fidelity, flow);
  } else {
    let rx = radius, ry = radius;
    if (grain > 0) {
      axis = recipe.grainAxis === 'auto' ? grainAxis(planes[0], w) : recipe.grainAxis;
      const long = Math.max(radius, Math.round(radius * (1 + 4 * grain / 100)));
      const short = Math.max(1, Math.round(radius * (1 - 0.8 * grain / 100)));
      if (axis === 'x') { rx = long; ry = short; } else { rx = short; ry = long; }
    }
    planes = simplifyPlanes(planes, w, rx, ry, fidelity).map(p => down2(p, n));
  }

  const [L, A, B] = planes, total = n * n;
  // With a dead zone the tone range comes from the surface before flattening,
  // so the dominant color keeps its natural place on the ramp.
  const [lo, span] = range(toneGuide || L);
  const height = elevation ? down2(elevation, n) : L.slice();
  const [hlo, hspan] = range(height, 0.035, 0.965);
  const guide = painting ? paintGuide(L, height, Boolean(elevation), profile, lo, span, hlo, hspan) : null;
  const shadow = ao > 0 ? ambientOcclusion(height, n, hspan) : null;
  for (let i = 0; i < total; i++) height[i] = clamp((height[i] - hlo) / hspan);
  const form = blur(height, n, 1), macro = blur(form, n, Math.max(2, Math.round(n / 64)));
  const band = new Float32Array(total), groups = new Uint8Array(total);
  const indices = new Uint8Array(total);
  const split = splitRamp(profile);
  const levels = split ? recipe.splitAt || Math.floor(palette.length / 2) : palette.length;
  // Old hand-authored odd palettes used two floor(N/2) ramps. Only an explicit split
  // assigns the extra swatch, so resizing can use all colors without changing old renders.
  const tops = new Uint8Array(palette.length);
  tops[0] = levels - 1;
  if (split) tops[levels] = (recipe.splitAt ? palette.length - levels : levels) - 1;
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
    const shade = (bevel + crease * 0.7) * (relief / 65) * (heightRgba ? 1 : 0.38);
    // Inside a calm area the relief would only redraw the grain that was just flattened.
    t += calmMap ? shade * (1 - 0.9 * calmMap[i]) : shade;
    band[i] = clamp(t) * tops[groups[i]];
    indices[i] = groups[i] + Math.round(band[i]);
  }
  let joints = null;
  if (calmMap || grout > 0 || ao > 0) {
    if (calmMap) centerModes(band, groups, split ? [0, levels] : [0], tops);
    if (grout > 0) joints = reinforceJoints(band, groups, n, tops, grout / 100);
    // Do not feed the soft shadow into line detection or dither a solid ink pixel.
    const strength = ao / 100 * (elevation ? 0.34 : 0.2);
    for (let i = 0; i < total; i++) {
      if (shadow && joints?.[i] !== 2) {
        const depth = shadow[i] * strength * (calmMap ? 1 - 0.65 * calmMap[i] : 1);
        band[i] = Math.max(0, band[i] - depth * tops[groups[i]]);
      }
      indices[i] = groups[i] + Math.round(band[i]);
    }
  }
  if (painting) {
    const surface = { n, guide, band, groups, tops, joints };
    if (recipe.volume > 0) shadeBlocks(surface, recipe.volume / 100, profile, Boolean(elevation));
    const base = recipe.strokes > 0 ? band.slice() : band;
    if (recipe.strokes > 0) paintStrokes(surface, base, flow, recipe.strokes / 100, axis, grain);
    if (recipe.ink > 0) drawInk(surface, base, recipe.ink / 100);
    for (let i = 0; i < total; i++) indices[i] = groups[i] + Math.round(band[i]);
  }
  // Clean isolated clusters before dithering, never erase the intentional hatch.
  const clean = indices.slice();
  const bristles = charcoal ? charcoalMask(n, flow) : null;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, counts = new Uint8Array(palette.length);
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) if (j || k)
      counts[indices[((y + j + n) % n) * n + (x + k + n) % n]]++;
    if (counts[indices[i]] <= 1 && joints?.[i] !== 2) {
      let winner = indices[i];
      for (let k = 0; k < counts.length; k++) if (counts[k] > counts[winner]) winner = k;
      if (counts[winner] >= 4 && (!painting || (winner >= groups[i] && winner <= groups[i] + tops[groups[i]]))) clean[i] = winner;
    }
    const v = band[i], part = v - Math.floor(v), width = dither / 100 * 0.48;
    if (clean[i] === indices[i] && width > 0 && Math.abs(part - 0.5) < width) {
      let threshold = (bayer[(y % 4) * 4 + x % 4] + 0.5) / 16;
      if (bristles) threshold += (bristles(x, y, i) - threshold) * (brush / 100);
      clean[i] = groups[i] + Math.floor(v) + Number((part - 0.5 + width) / (2 * width) > threshold);
    }
  }
  if (seamless) {
    for (let y = 0; y < n; y++) clean[y * n + n - 1] = clean[y * n];
    clean.set(clean.slice(0, n), (n - 1) * n);
  }
  const colors = palette.map(rgb);
  const pixels = new Uint8ClampedArray(total * 4), used = new Set();
  for (let i = 0; i < total; i++) {
    const c = colors[clean[i]]; used.add(palette[clean[i]].toLowerCase());
    pixels[i * 4] = c[0]; pixels[i * 4 + 1] = c[1]; pixels[i * 4 + 2] = c[2]; pixels[i * 4 + 3] = 255;
  }
  return { pixels, indices: clean, usedColors: used.size };
}

export function gpl(palette, name = 'TexelLab') {
  return `GIMP Palette\nName: ${name}\nColumns: ${palette.length}\n# TexelLab ${ENGINE_VERSION}\n` +
    palette.map((c, i) => [1, 3, 5].map(k => String(parseInt(c.slice(k, k + 2), 16)).padStart(3)).join(' ') + `\tCor ${i + 1}`).join('\n') + '\n';
}
