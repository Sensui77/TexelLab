// Shared by the CLI and the browser worker.
export const ENGINE_VERSION = '2.6';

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
const LIGHT_X = 0.56, LIGHT_Y = 0.83; // Magnitudes for a light at the top left.

export const supportsPieceVariation = profile => profile === 'brick' || profile === 'stone' || profile === 'wood';

// [ink, dither] of the guache shortcut. Any other profile uses [44, 8].
const GUACHE_INK_DITHER = { brick: [48, 9], stone: [46, 12], wood: [42, 8], metal: [37, 8], tile: [32, 0], plaster: [36, 4] };

export function artStylePatch({ profile, paletteMode }, style) {
  const extract = paletteMode === 'extract';
  switch (style) {
    case 'quake': return {
      ink: 48, dither: 14, kuwaharaMode: 'soft4', heightPolarity: 'auto', unifiedLight: true,
      edgeWear: 15, pieceVariation: 0, ...(extract && { hueShift: 25 }),
    };
    case 'bof3': return { ink: 32, dither: 0, kuwaharaMode: 'legacy', edgeWear: 0, pieceVariation: 0 };
    case 'warcraft3': return {
      ink: 42, dither: 8, kuwaharaMode: 'soft4', heightPolarity: 'auto', unifiedLight: true,
      flatBrickFallback: true, seamlessMode: 'periodic', brickToneMode: 'balanced', smoothNoise: true,
      edgeWear: 45, pieceVariation: profile === 'wood' ? 25 : 40, pieceVariationRamps: 4,
      ...(extract && { hueShift: 65 }),
    };
    case 'guache': {
      const [ink, dither] = GUACHE_INK_DITHER[profile] ?? [44, 8];
      return {
        ink, dither, kuwaharaMode: 'soft4', brushMode: 'residual', valueGrouping: 50, heightPolarity: 'auto', unifiedLight: true,
        flatBrickFallback: true, seamlessMode: 'periodic', smoothNoise: true, edgeWear: 20, pieceVariation: 0,
        // The only shortcut that replaces the ramp. Extracted ramps and profiles without a painted one keep theirs.
        ...(!extract && PAINTED_PALETTES[profile] && paletteVariantPatch(profile, 'painted')),
      };
    }
    default: throw Error('Invalid --style: expected quake, bof3, warcraft3 or guache');
  }
}

// Fills defaults. `delight: true` from 2.0 recipes equals 55.
export function normalizeRecipe(recipe) {
  const cut = recipe.splitAt, rest = recipe.palette?.length - cut;
  const paletteMode = recipe.paletteMode === 'extract' ? 'extract' : 'profile';
  const hueShift = recipe.hueShift === undefined ? (paletteMode === 'extract' ? 50 : undefined)
    : (typeof recipe.hueShift === 'number' && Number.isFinite(recipe.hueShift) ? clamp(recipe.hueShift, 0, 100) : undefined);
  const splitMode = ['legacy', 'single', 'kmeans2'].includes(recipe.splitMode) ? recipe.splitMode : 'legacy';
  const minSpan = typeof recipe.minSpan === 'number' && Number.isFinite(recipe.minSpan) ? clamp(recipe.minSpan, 0, 1) : 0;
  const brickToneMode = recipe.brickToneMode === 'balanced' ? 'balanced' : 'legacy';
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
    heightPolarity: ['auto', 'normal', 'inverted'].includes(recipe.heightPolarity) ? recipe.heightPolarity : undefined,
    unifiedLight: recipe.unifiedLight === true,
    flatBrickFallback: recipe.flatBrickFallback === true,
    seamlessMode: recipe.seamlessMode === 'periodic' ? 'periodic' : 'legacy',
    paintingMode: ['on', 'off'].includes(recipe.paintingMode) ? recipe.paintingMode : 'auto',
    paletteMode,
    hueShift,
    delightUniform: recipe.delightUniform === true,
    splitMode,
    minSpan,
    brickToneMode,
    oklabPaletteResize: recipe.oklabPaletteResize === true,
    smoothNoise: recipe.smoothNoise === true,
    edgeWear: percent(recipe.edgeWear),
    pieceVariation: percent(recipe.pieceVariation),
    pieceVariationRamps: recipe.pieceVariationRamps === 2 ? 2 : 4,
    kuwaharaMode: recipe.kuwaharaMode === 'soft4' ? 'soft4' : 'legacy',
    brushMode: recipe.brushMode === 'residual' ? 'residual' : 'legacy',
    valueGrouping: percent(recipe.valueGrouping),
  };
}

// Optional hand-authored high-contrast ramps with a cool-shadow / warm-light hue shift.
// Never applied by a preset: choosing one copies the hexes into recipe.palette with
// paletteMode "profile" (and the usual splitAt), so recipe.json needs no new palette mode.
export const PAINTED_PALETTES = Object.freeze({
  brick: Object.freeze(['#241e32', '#3b2236', '#5c293b', '#78303a', '#963938', '#b34935', '#c95a37', '#d97545', '#ea9055', '#f4af6a', '#fed994', '#ffefc0']),
  stone: Object.freeze(['#181f30', '#2a3443', '#435163', '#617078', '#8a948b', '#b1af90', '#daca98', '#fff0b3',
    '#122526', '#1d3c32', '#335834', '#517234', '#779338', '#a5b939', '#cdda57', '#f7ec91']),
  wood: Object.freeze(['#211b2b', '#362231', '#502c32', '#663331', '#83452f', '#9b5933', '#b47138', '#c98946', '#dca358', '#edbd71', '#f4d694', '#ffe7b3']),
  tile: Object.freeze(['#152841', '#23446b', '#2e708c', '#52a1ab', '#a4ccc2', '#d1d6b8', '#f3e6c1', '#fff6d7']),
  metal: Object.freeze(['#192835', '#25434c', '#3e696e', '#609396', '#95bdb0', '#d3dfc1', '#40222f', '#6e2f30', '#a5482d', '#cf6b35', '#ee9746', '#ffcc74']),
  plaster: Object.freeze(['#39323e', '#5b4844', '#866848', '#ab895f', '#c7ad7b', '#e0c594', '#f1deb3', '#fff1ce']),
});
export const PAINTED_SPLIT_AT = Object.freeze({ stone: 8, metal: 6 });

// Recipe patch for a palette variant. "default" returns null: the caller keeps its own ramp.
export function paletteVariantPatch(profile, variant) {
  if (variant === 'default') return null;
  if (variant !== 'painted') throw Error('Invalid --palette-variant: expected default or painted.');
  const palette = PAINTED_PALETTES[profile];
  if (!palette) throw Error(`Invalid --palette-variant: no painted palette for profile ${profile}.`);
  return { palette: [...palette], splitAt: PAINTED_SPLIT_AT[profile] ?? 0, paletteMode: 'profile' };
}

// The engine still accepts shorter legacy ramps. The editor creates 8..16 swatches.
export function isPalette(colors) {
  return Array.isArray(colors) && colors.length >= 4 && colors.length <= 16 &&
    colors.every(c => typeof c === 'string' && /^#[a-f0-9]{6}$/i.test(c));
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

function rgbToOklab(rByte, gByte, bByte) {
  const r = linear[Math.round(clamp(rByte, 0, 255))];
  const g = linear[Math.round(clamp(gByte, 0, 255))];
  const b = linear[Math.round(clamp(bByte, 0, 255))];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

// Insert into the largest gap; when shrinking, drop the least distinct interior stop.
// Never interpolate across the stone/moss or metal/rust boundary.
export function resizePalette(recipe, count) {
  const { palette, profile, splitAt, oklabPaletteResize } = normalizeRecipe(recipe);
  if (!isPalette(palette) || !Number.isInteger(count) || count < 8 || count > 16) throw Error('Invalid palette size');
  const distance = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  function resizeSrgb(stops, size) {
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
  function resizeOklab(stops, size) {
    const entries = stops.map(hex => {
      const [r, g, b] = rgb(hex);
      return { hex, lab: rgbToOklab(r, g, b) };
    });
    while (entries.length < size) {
      let gap = -1, at = 1;
      for (let i = 1; i < entries.length; i++) {
        const d = distance(entries[i - 1].lab, entries[i].lab);
        if (d > gap) { gap = d; at = i; }
      }
      const prev = entries[at - 1].lab, next = entries[at].lab;
      const hex = oklabToHex(
        0.5 * (prev[0] + next[0]),
        0.5 * (prev[1] + next[1]),
        0.5 * (prev[2] + next[2]),
      );
      const [r, g, b] = rgb(hex);
      entries.splice(at, 0, { hex, lab: rgbToOklab(r, g, b) });
    }
    while (entries.length > size) {
      let loss = Infinity, at = 1;
      for (let i = 1; i < entries.length - 1; i++) {
        const d = distance(entries[i - 1].lab, entries[i].lab) + distance(entries[i].lab, entries[i + 1].lab);
        if (d < loss) { loss = d; at = i; }
      }
      entries.splice(at, 1);
    }
    return entries.map(e => e.hex);
  }
  const resize = oklabPaletteResize ? resizeOklab : resizeSrgb;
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

function range(values, low = 0.025, high = 0.975, minSpan = 0) {
  const sorted = values.slice().sort();
  const min = sorted[Math.floor(low * (sorted.length - 1))];
  const max = sorted[Math.floor(high * (sorted.length - 1))];
  const rawSpan = max - min;
  if (minSpan > 0 && rawSpan < minSpan) {
    const mid = 0.5 * (min + max);
    return [mid - 0.5 * minSpan, minSpan];
  }
  return [min, Math.max(0.0001, rawSpan)];
}

function oklabToLinearRgb(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

function linearToSrgbByte(x) {
  const c = clamp(x, 0, 1);
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * (c ** (1 / 2.4)) - 0.055;
  return Math.round(clamp(s, 0, 1) * 255);
}

// Gamut-preserving OKLab -> sRGB hex conversion: scales chroma radially at fixed L and hue.
function oklabToHex(L, a, b) {
  const lc = Number.isFinite(L) ? clamp(L, 0, 1) : 0;
  const ac = Number.isFinite(a) ? a : 0;
  const bc = Number.isFinite(b) ? b : 0;
  const inGamut = c => c[0] >= 0 && c[0] <= 1 && c[1] >= 0 && c[1] <= 1 && c[2] >= 0 && c[2] <= 1;
  let rgbLin = oklabToLinearRgb(lc, ac, bc);
  if (!inGamut(rgbLin)) {
    let lo = 0, hi = 1;
    for (let k = 0; k < 14; k++) {
      const mid = 0.5 * (lo + hi);
      const cand = oklabToLinearRgb(lc, ac * mid, bc * mid);
      if (inGamut(cand)) { lo = mid; rgbLin = cand; }
      else hi = mid;
    }
    rgbLin = oklabToLinearRgb(lc, ac * lo, bc * lo);
  }
  return '#' + rgbLin.map(v => linearToSrgbByte(v).toString(16).padStart(2, '0')).join('');
}

// Shift chroma at fixed lightness, including on neutral stone. Keep shadows and
// highlights in the same family by easing the shift near black and white.
function sisterPalette(palette, count, amount, profile) {
  const strength = amount / 100 * (profile === 'wood' ? 0.78 : 1);
  const labs = palette.map(hex => rgbToOklab(...rgb(hex)));
  const warm = [], cool = [], muted = [];
  for (const [l, a, b] of labs) {
    const t = strength * smoothstep(0, 0.32, Math.min(l, 1 - l));
    warm.push(oklabToHex(l, a + 0.018 * t, b + 0.040 * t));
    if (count === 2) continue;
    cool.push(oklabToHex(l, a - 0.012 * t, b - 0.038 * t));
    const ash = 1 - smoothstep(0, 0.035, Math.hypot(a, b));
    muted.push(oklabToHex(l, a * (1 - 0.46 * t) + 0.006 * ash * t, b * (1 - 0.46 * t) + 0.008 * ash * t));
  }
  return [...palette, ...warm, ...cool, ...muted];
}

const H_COOL = -1.48; // ~ -85 deg in OKLab (indigo-blue; prevents dark blues from shifting teal/green)
const H_WARM = 1.54;  // ~ +88 deg in OKLab (sunlit warm gold)

// Extract a ramp of `count` colors for one group using real per-band OKLab chroma.
// Gently opens contrast without crushing to pure black/white, and attenuates hue shift
// and chroma gain for near-neutral grays so slate/gray never drifts warm/brown.
function extractGroupRamp(L, A, B, groups, groupId, count, groupLo, groupSpan, hueShift) {
  const total = L.length;
  const hs = clamp(hueShift ?? 50, 0, 100) / 100;
  const binA = new Float64Array(count), binB = new Float64Array(count), binL = new Float64Array(count);
  const binCount = new Float64Array(count);
  let sumA = 0, sumB = 0, sumL = 0, members = 0;
  const invSpan = 1 / Math.max(0.0001, groupSpan);
  for (let i = 0; i < total; i++) {
    if (groups[i] !== groupId) continue;
    const u = clamp((L[i] - groupLo) * invSpan);
    const bin = Math.min(count - 1, Math.floor(u * count));
    binA[bin] += A[i]; binB[bin] += B[i]; binL[bin] += L[i]; binCount[bin]++;
    sumA += A[i]; sumB += B[i]; sumL += L[i]; members++;
  }
  if (!members) {
    return Array.from({ length: count }, (_, k) => {
      const pos = count > 1 ? k / (count - 1) : 0.5;
      return oklabToHex(0.2 + pos * 0.65, 0, 0);
    });
  }
  const meanA = sumA / members, meanB = sumB / members, meanL = sumL / members;
  const baseLo = clamp(groupLo, 0.08, 0.92);
  const baseHi = clamp(groupLo + groupSpan, 0.08, 0.92);
  const midL = 0.5 * (baseLo + baseHi);
  const half = Math.max(0.04, 0.5 * (baseHi - baseLo) * 1.14);
  const minL = Math.max(0.12, Math.min(0.86, midL - half));
  const maxL = Math.min(0.94, Math.max(minL + 0.06, midL + half));

  const stops = [];
  for (let k = 0; k < count; k++) {
    const pos = count > 1 ? k / (count - 1) : 0.5;
    const Lk = minL + pos * (maxL - minL);
    let wSum = 0, aSum = 0, bSum = 0, lSum = 0;
    for (let j = 0; j < count; j++) {
      if (!binCount[j]) continue;
      const d = j - k;
      const w = Math.exp(-0.5 * d * d / 0.85);
      wSum += binCount[j] * w;
      aSum += binA[j] * w;
      bSum += binB[j] * w;
      lSum += binL[j] * w;
    }
    let ak = wSum > 0 ? aSum / wSum : meanA;
    let bk = wSum > 0 ? bSum / wSum : meanB;
    const obsL = wSum > 0 ? lSum / wSum : meanL;
    if (binCount[k] < members * 0.01 && obsL > 0.05) {
      const ratio = clamp(Lk / obsL, 0.72, 1.15);
      ak *= ratio; bk *= ratio;
    }
    const C = Math.hypot(ak, bk);
    let hue = Math.atan2(bk, ak);
    const chromaGate = smoothstep(0.012, 0.055, C);
    const s = (pos - 0.5) * 2;
    if (hs > 0 && chromaGate > 0) {
      const targetHue = s < 0 ? H_COOL : H_WARM;
      hue += hs * chromaGate * Math.abs(s) * 0.24 * Math.sin(targetHue - hue);
    }
    const midBell = 1 - s * s;
    const chromaScale = 1 + hs * chromaGate * (0.08 * midBell - 0.08 * Math.max(0, s));
    const Cnext = C * chromaScale;
    stops.push(oklabToHex(Lk, Cnext * Math.cos(hue), Cnext * Math.sin(hue)));
  }
  return stops;
}

// Deterministic 2-means clustering in the OKLab chroma plane (a, b), projected to mean L
// so pure shading of one homogeneous chromatic surface does not split into fake groups.
// Returns null (falling back to single ramp) if cluster separation < 0.02 or minority < 2.5%.
function kmeans2Chroma(L, A, B) {
  const total = A.length;
  let meanL = 0;
  for (let i = 0; i < total; i++) meanL += L[i];
  meanL = Math.max(0.08, meanL / total);

  const ca = new Float32Array(total), cb = new Float32Array(total);
  let meanA = 0, meanB = 0;
  for (let i = 0; i < total; i++) {
    const scale = meanL / Math.max(0.08, L[i]);
    const a = A[i] * scale, b = B[i] * scale;
    ca[i] = a; cb[i] = b;
    meanA += a; meanB += b;
  }
  meanA /= total; meanB /= total;

  // Odd stride is coprime to power-of-two tile width, visiting all rows and columns deterministically.
  const step = Math.max(1, (Math.floor(total / 4096) | 1));
  const samples = [];
  for (let i = 0; i < total; i += step) samples.push(i);
  const pickFar = (refA, refB) => {
    const ranked = samples.map(idx => {
      const da = ca[idx] - refA, db = cb[idx] - refB;
      return { idx, d2: da * da + db * db };
    });
    ranked.sort((u, v) => u.d2 - v.d2 || u.idx - v.idx);
    const chosen = ranked[Math.min(ranked.length - 1, Math.floor(0.985 * (ranked.length - 1)))].idx;
    return [ca[chosen], cb[chosen]];
  };

  let [c1a, c1b] = pickFar(meanA, meanB);
  let [c0a, c0b] = pickFar(c1a, c1b);
  const assign = new Uint8Array(total);
  let count0 = 0, count1 = 0;

  for (let iter = 0; iter < 16; iter++) {
    let s0a = 0, s0b = 0, s1a = 0, s1b = 0;
    count0 = 0; count1 = 0;
    for (let i = 0; i < total; i++) {
      const a = ca[i], b = cb[i];
      const d0 = (a - c0a) ** 2 + (b - c0b) ** 2;
      const d1 = (a - c1a) ** 2 + (b - c1b) ** 2;
      if (d0 <= d1) { assign[i] = 0; s0a += a; s0b += b; count0++; }
      else { assign[i] = 1; s1a += a; s1b += b; count1++; }
    }
    if (!count0 || !count1) return null;
    const n0a = s0a / count0, n0b = s0b / count0;
    const n1a = s1a / count1, n1b = s1b / count1;
    const move = Math.hypot(n0a - c0a, n0b - c0b) + Math.hypot(n1a - c1a, n1b - c1b);
    c0a = n0a; c0b = n0b; c1a = n1a; c1b = n1b;
    if (move < 1e-6) break;
  }

  if (Math.hypot(c1a - c0a, c1b - c0b) < 0.02 || Math.min(count0, count1) / total < 0.025) return null;

  // Majority cluster becomes group 0; break exact ties deterministically by lower chroma, then a, then b.
  const c0Mag = Math.hypot(c0a, c0b), c1Mag = Math.hypot(c1a, c1b);
  const flip = count1 > count0 || (count1 === count0 && (c1Mag < c0Mag - 1e-7 || (Math.abs(c1Mag - c0Mag) <= 1e-7 && (c1a < c0a || (c1a === c0a && c1b < c0b)))));
  if (flip) {
    for (let i = 0; i < total; i++) assign[i] ^= 1;
  }
  return assign;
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
const kuwaharaWeight = score => 1 / (0.0004 + Math.max(0, score)) ** 2;

function simplifyPlanes(channels, n, rx, ry, fidelity, soft4) {
  const sx = n + 2 * rx + 1, sy = n + 2 * ry + 1;
  const [srcL, srcA, srcB] = channels;
  const [sumL, sumA, sumB, sumSq] = Array.from({ length: 4 }, () => new Float64Array(sx * sy));
  for (let y = 1; y < sy; y++) {
    const row = ((y - 1 - ry + n) % n) * n;
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
    for (let x = 1; x < sx; x++) {
      const p = row + (x - 1 - rx + n) % n, i = y * sx + x;
      const l = srcL[p], a = srcA[p], b = srcB[p];
      s0 += l; s1 += a; s2 += b; s3 += l * l + a * a + b * b;
      sumL[i] = sumL[i - sx] + s0;
      sumA[i] = sumA[i - sx] + s1;
      sumB[i] = sumB[i - sx] + s2;
      sumSq[i] = sumSq[i - sx] + s3;
    }
  }
  const out = channels.map(() => new Float32Array(n * n));
  const [outL, outA, outB] = out;
  const wx = rx + 1, wy = ry + 1, den = 1 / (wx * wy), offsets = [0, rx, ry * sx, ry * sx + rx];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const pixel = y * n + x;
    const centerL = srcL[pixel], centerA = srcA[pixel], centerB = srcB[pixel];
    let best = Infinity, sum = 0, sl = 0, sa = 0, sb = 0;
    for (let q = 0; q < 4; q++) {
      const tl = y * sx + x + offsets[q], tr = tl + wx, bl = tl + wy * sx, br = bl + wx;
      const l = (sumL[br] - sumL[bl] - sumL[tr] + sumL[tl]) * den;
      const a = (sumA[br] - sumA[bl] - sumA[tr] + sumA[tl]) * den;
      const b = (sumB[br] - sumB[bl] - sumB[tr] + sumB[tl]) * den;
      const sq = (sumSq[br] - sumSq[bl] - sumSq[tr] + sumSq[tl]) * den;
      // A center-color penalty keeps a narrow painted motif from borrowing its background.
      const delta = (l - centerL) ** 2 + (a - centerA) ** 2 + (b - centerB) ** 2;
      const v = sq - l * l - a * a - b * b + fidelity * delta;
      if (soft4) {
        const weight = kuwaharaWeight(v);
        sum += weight; sl += l * weight; sa += a * weight; sb += b * weight;
      } else if (v < best) { best = v; outL[pixel] = l; outA[pixel] = a; outB[pixel] = b; }
    }
    if (soft4) { outL[pixel] = sl / sum; outA[pixel] = sa / sum; outB[pixel] = sb / sum; }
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
function localKuwahara(planes, n, radius, strength, fidelity, flow, soft4) {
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
    let best = Infinity, sum = 0, sl = 0, sa = 0, sb = 0;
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
      if (soft4) {
        const weight = kuwaharaWeight(score);
        sum += weight; sl += l * weight; sa += a * weight; sb += b * weight;
      } else if (score < best) { best = score; out[0][i] = l; out[1][i] = a; out[2][i] = b; }
    }
    if (soft4) { out[0][i] = sl / sum; out[1][i] = sa / sum; out[2][i] = sb / sum; }
  }
  return out;
}

const quintic = t => t * t * t * (t * (t * 6 - 15) + 10);

// Wrap the lattice, not a rotated coordinate system. All tile sizes are powers of two.
export function periodicNoise(n, seed, smooth = false) {
  const mask = n - 1, grid = new Float32Array(n * n);
  for (let i = 0; i < grid.length; i++) {
    let h = i ^ seed;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    grid[i] = ((h ^ (h >>> 16)) >>> 0) / 4294967296 - 0.5;
  }
  return (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    let fx = x - ix, fy = y - iy;
    if (smooth) { fx = quintic(fx); fy = quintic(fy); }
    const x0 = ix & mask, x1 = (ix + 1) & mask, y0 = (iy & mask) * n, y1 = ((iy + 1) & mask) * n;
    return (grid[y0 + x0] * (1 - fx) + grid[y0 + x1] * fx) * (1 - fy) +
           (grid[y1 + x0] * (1 - fx) + grid[y1 + x1] * fx) * fy;
  };
}

function charcoalMask(n, flow, painting = false, smoothNoise = false) {
  const hairs = periodicNoise(n, 0x2d89, smoothNoise), tufts = periodicNoise(n / 2, 0x7c15, smoothNoise);
  const radius = Math.max(3, Math.round(n / 48)), scale = 1 / Math.sqrt(2 * radius + 1);
  const tooth = painting ? 0.08 : 0.24;
  return (x, y, i) => {
    const dx = flow.tx[i], dy = flow.ty[i];
    let thin = 0, broad = 0;
    // Symmetric line integrals are invariant to the tangent flipping sign. A little
    // unfiltered tooth breaks the long marks into dry streaks, not a global noise pass.
    for (let k = -radius; k <= radius; k++) {
      thin += hairs(x + dx * k, y + dy * k);
      broad += tufts(x * 0.5 + dx * k, y * 0.5 + dy * k);
    }
    const grain = (0.84 * thin + 0.46 * broad) * scale + tooth * hairs(x + 31, y + 17);
    return smoothstep(-0.5, 0.5, grain);
  };
}

// Both sides of the same curvature estimate: soft AO in hollows and a
// directional wear highlight on convex shoulders. Read unclipped heights.
function curvatureMasks(height, n, span, ao, wear, unifiedLight) {
  const radius = Math.max(3, Math.round(n / 28));
  const near = blur(blur(height, n, 1), n, Math.max(1, Math.round(radius / 5)));
  const surround = blur(blur(near, n, radius), n, radius);
  let highlight = null, shadow = null;
  if (wear) {
    const scale = Math.max(0.04, span), mask = n - 1;
    highlight = new Float32Array(near.length);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const convex = smoothstep(0.012, 0.24, (near[i] - surround[i]) / scale);
      if (!convex) continue;
      const dx = near[y * n + ((x + 1) & mask)] - near[y * n + ((x - 1) & mask)];
      const dy = near[((y + 1) & mask) * n + x] - near[((y - 1) & mask) * n + x];
      const light = unifiedLight ? LIGHT_X * dx + LIGHT_Y * dy : dx + dy;
      highlight[i] = convex * (0.30 + 0.70 * smoothstep(-0.10, 0.34, light / scale));
    }
  }
  if (ao) {
    const scale = Math.max(4 / 255, span);
    for (let i = 0; i < near.length; i++) near[i] = smoothstep(0.01, 0.4, (surround[i] - near[i]) / scale);
    shadow = blur(near, n, Math.max(1, Math.round(radius / 3)));
  }
  return { shadow, highlight };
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

// Detects a continuous web spanning the tile in both axes (e.g. raised mortar enclosing recessed stones).
function hasWeb(fg, n) {
  const total = n * n, mask = n - 1, minWeb = total * 0.12;
  const seen = new Int32Array(total), xPos = new Int16Array(total), yPos = new Int16Array(total);
  const queue = new Int32Array(total);
  const dx = [-1, 1, 0, 0], dy = [0, 0, -1, 1];
  const at = (x, y) => (y & mask) * n + (x & mask);
  for (let start = 0; start < total; start++) {
    if (!fg[start] || seen[start]) continue;
    const id = start + 1;
    let size = 1, wrapX = false, wrapY = false;
    seen[start] = id; queue[0] = start; xPos[start] = 0; yPos[start] = 0;
    for (let head = 0; head < size; head++) {
      const i = queue[head], x = i & mask, y = (i - x) / n, u = xPos[i], v = yPos[i];
      for (let k = 0; k < 4; k++) {
        const q = at(x + dx[k], y + dy[k]);
        if (!fg[q]) continue;
        if (!seen[q]) {
          seen[q] = id; queue[size++] = q; xPos[q] = u + dx[k]; yPos[q] = v + dy[k];
        } else if (seen[q] === id) {
          if (xPos[q] !== u + dx[k]) wrapX = true;
          if (yPos[q] !== v + dy[k]) wrapY = true;
        }
      }
    }
    if (wrapX && wrapY && size >= minWeb) return true;
  }
  return false;
}

// Some scans encode recesses as white. Look for a raised mortar web or, on stone,
// an anti-correlation with luminance.
function isInvertedElevation(height, n, lightAt) {
  const total = height.length;
  const local = blur(height, n, Math.max(3, Math.round(n / 24)));
  const fgPos = new Uint8Array(total), fgNeg = new Uint8Array(total);
  let sumL = 0, sumH = 0, product = 0;
  for (let i = 0; i < total; i++) {
    if (height[i] >= local[i] - 0.075) fgPos[i] = 1;
    if (height[i] <= local[i] + 0.075) fgNeg[i] = 1;
    if (lightAt) {
      const l = lightAt(i);
      sumL += l; sumH += height[i]; product += l * height[i];
    }
  }
  return (hasWeb(fgPos, n) && !hasWeb(fgNeg, n)) ||
    (lightAt !== null && product < sumL * sumH / total);
}

// Paint on the continuous tone of each sub-ramp. Keep a separate, unpainted guide:
// neither dither nor a brush mark should be detected as a new block or contour.
function paintGuide(L, height, mapped, profile, lo, span, hlo, hspan, n, resolvedHeight, brickToneMode = 'legacy') {
  // Sparse joints may be outside both percentiles. A constant channel has no structure.
  function normalize(p, low, width) {
    if (width < 0.001) {
      const high = p.reduce((a, v) => Math.max(a, v), -Infinity);
      low = p.reduce((a, v) => Math.min(a, v), Infinity);
      width = high - low;
    }
    return width < 0.001 ? null : p.map(v => clamp((v - low) / width));
  }
  const light = normalize(L, lo, span);
  const flatHeight = mapped && hspan < 0.04;
  const depth = mapped && !flatHeight && normalize(height, hlo, hspan);
  if (!depth) return light || new Float32Array(L.length);
  if (!light || (profile === 'brick' && brickToneMode !== 'balanced') || profile === 'wood' || profile === 'tile') return depth;

  const inverted = !resolvedHeight && isInvertedElevation(depth, n, profile === 'stone' ? i => light[i] : null);
  const weight = profile === 'stone' ? 0.65 : profile === 'brick' ? 0.45 : 0.32;
  for (let i = 0; i < L.length; i++) depth[i] = (1 - weight) * light[i] + weight * (inverted ? 1 - depth[i] : depth[i]);
  return depth;
}

// Light periodic morphological cleanup on split sub-ramps (stone/metal) to drop 1-2 px fractal
// micro-islands and wispy peninsulas before block shading, brushstrokes, and ink.
function cleanSubRampMask(groups, band, n, levels, tops, joints, profile) {
  const total = n * n, mask = n - 1;
  const at = (x, y) => (y & mask) * n + (x & mask);
  const oldGroups = groups.slice(), oldBand = band.slice();
  const bin = new Uint8Array(total);
  for (let i = 0; i < total; i++) bin[i] = groups[i] === levels ? 1 : 0;

  const crossMorph = (src, dilate) => {
    const out = new Uint8Array(total);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const c = src[i], l = src[at(x - 1, y)], r = src[at(x + 1, y)], u = src[at(x, y - 1)], d = src[at(x, y + 1)];
      out[i] = dilate ? (c | l | r | u | d) : (c & l & r & u & d);
    }
    return out;
  };

  const majorityPass = (src, pruneSpurs) => {
    const out = src.slice();
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, v = src[i];
      let opp = 0, cardOpp = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        if (src[at(x + dx, y + dy)] !== v) {
          opp++;
          if (!dx || !dy) cardOpp++;
        }
      }
      if (opp >= 6 || (pruneSpurs && cardOpp >= 3 && opp >= 5)) out[i] = v ^ 1;
    }
    return out;
  };

  let cur = bin;
  if (profile === 'metal') {
    // Opening then closing with a periodic radius-1 cross kernel, followed by majority smoothing.
    cur = crossMorph(crossMorph(cur, 0), 1);
    cur = crossMorph(crossMorph(cur, 1), 0);
    cur = majorityPass(cur, true);
  } else {
    // Stone: closing on moss removes 1-2px stone spikes protruding into moss.
    cur = crossMorph(crossMorph(cur, 1), 0);
    cur = majorityPass(cur, true);
    const thin = cur.slice();
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (cur[i] !== 0) continue;
      const oppU = cur[at(x, y - 1)] === 1, oppD = cur[at(x, y + 1)] === 1;
      const oppL = cur[at(x - 1, y)] === 1, oppR = cur[at(x + 1, y)] === 1;
      if ((oppU && oppD) || (oppL && oppR)) thin[i] = 1;
    }
    cur = majorityPass(thin, true);
    cur = majorityPass(cur, false);
  }

  // Sweep residual 1-2 px disconnected micro-islands of either sub-ramp.
  const maxIsland = Math.max(2, Math.round((profile === 'metal' ? 5 : 4) * (n / 256) ** 2));
  const seen = new Uint8Array(total), queue = new Int32Array(total);
  const d4x = [-1, 1, 0, 0], d4y = [0, 0, -1, 1];
  for (let start = 0; start < total; start++) {
    if (seen[start]) continue;
    const v = cur[start];
    let size = 1;
    seen[start] = 1; queue[0] = start;
    for (let head = 0; head < size; head++) {
      const i = queue[head], x = i & mask, y = (i - x) / n;
      for (let k = 0; k < 4; k++) {
        const q = at(x + d4x[k], y + d4y[k]);
        if (!seen[q] && cur[q] === v) { seen[q] = 1; queue[size++] = q; }
      }
    }
    if (size <= maxIsland) for (let k = 0; k < size; k++) cur[queue[k]] = v ^ 1;
  }

  for (let i = 0; i < total; i++) {
    if (joints?.[i] === 2) continue;
    groups[i] = cur[i] ? levels : 0;
  }

  // Recalculate band[i] from neighbors already belonging to the new sub-ramp (crucial when t scales differ).
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, g = groups[i];
    if (g === oldGroups[i]) continue;
    let sum = 0, count = 0;
    for (let rad = 1; rad <= 3 && !count; rad++) {
      for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
        if (!dx && !dy) continue;
        const q = at(x + dx, y + dy);
        if (oldGroups[q] === g && joints?.[q] !== 2) { sum += oldBand[q]; count++; }
      }
      if (!count) {
        for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
          if (!dx && !dy) continue;
          const q = at(x + dx, y + dy);
          if (oldGroups[q] === g) { sum += oldBand[q]; count++; }
        }
      }
    }
    band[i] = clamp(count ? sum / count : 0.5 * tops[g], 0, tops[g]);
  }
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
function shadeBlocks(surface, strength, profile, hasElevation, hspan, rampCount) {
  const { n, band, groups, tops, joints, resolvedHeight, unifiedLight } = surface;
  let { guide } = surface;
  const total = n * n, mask = n - 1;
  const flatHeight = hasElevation && hspan < 0.04;
  const dx = [-1, 1, 0, 0], dy = [0, 0, -1, 1];
  const at = (x, y) => (y & mask) * n + (x & mask);
  const label = new Int32Array(total), xPos = new Int16Array(total), yPos = new Int16Array(total);
  const queue = new Int32Array(total), rim = new Int32Array(total), distance = new Uint16Array(total);
  const flipGuide = () => {
    if (!strength) guide = guide.slice(); // Pigment alone must not change the guide used by painting.
    for (let i = 0; i < total; i++) guide[i] = 1 - guide[i];
  };

  if (flatHeight) {
    // Nearly flat height maps (e.g. glazed tiles): segment regions by step edges and joints.
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (joints?.[i] === 2) { label[i] = -1; continue; }
      const v = guide[i];
      if (v < Math.min(guide[at(x - 1, y)], guide[at(x + 1, y)]) - 0.12 ||
          v < Math.min(guide[at(x, y - 1)], guide[at(x, y + 1)]) - 0.12) label[i] = -1;
    }
  } else {
    const mortar = !hasElevation && profile === 'brick' && brightMortar(guide, n);
    if (mortar) flipGuide();
    const local = blur(guide, n, Math.max(3, Math.round(n / 24)));
    const fgPos = new Uint8Array(total), fgNeg = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (joints?.[i] === 2) continue;
      if (guide[i] >= local[i] - 0.075) fgPos[i] = 1;
      if (guide[i] <= local[i] + 0.075) fgNeg[i] = 1;
    }
    const invertedWeb = !resolvedHeight && !mortar && hasWeb(fgPos, n) && !hasWeb(fgNeg, n);
    if (invertedWeb) flipGuide();
    const fg = invertedWeb ? fgNeg : fgPos;
    for (let i = 0; i < total; i++) {
      if (!fg[i]) label[i] = -1;
      if (strength && mortar) {
        const face = smoothstep(0.06, 0.37, guide[i]);
        band[i] += strength * (tops[0] * (0.045 + face * (0.72 - 0.32 * guide[i])) - band[i]);
      } else if (strength && hasElevation && profile === 'stone' && groups[i] === 0) {
        band[i] += strength * 0.58 * (tops[0] * (0.07 + 0.83 * guide[i]) - band[i]);
      }
    }
  }

  const tints = [0], blockSizes = [0];
  const accent = strength ? new Float32Array(total).fill(1) : null;
  const ramps = rampCount ? [] : null;
  const slopeX = unifiedLight ? LIGHT_X : 0.58, slopeY = unifiedLight ? LIGHT_Y : 0.82;
  const bounceX = unifiedLight ? LIGHT_X : 0.28, bounceY = unifiedLight ? LIGHT_Y : 0.96;
  let nextId = 0;
  const stepLimit = flatHeight ? 0.11 : 0.19;
  for (let start = 0; start < total; start++) {
    if (label[start]) continue;
    const id = ++nextId, group = groups[start], top = tops[group];
    let size = 1, border = 0, sumX = 0, sumY = 0, mean = 0;
    let x0 = 0, x1 = 0, y0 = 0, y1 = 0, wrapX = false, wrapY = false;
    label[start] = id; queue[0] = start; xPos[start] = 0; yPos[start] = 0;
    for (let head = 0; head < size; head++) {
      const i = queue[head], x = i & mask, y = (i - x) / n, u = xPos[i], v = yPos[i];
      sumX += u; sumY += v; mean += band[i];
      x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
      let edge = false;
      for (let k = 0; k < 4; k++) {
        const q = at(x + dx[k], y + dy[k]);
        const stepBreak = Math.abs(guide[q] - guide[i]) > stepLimit || (flatHeight && Math.abs(band[q] - band[i]) > 0.85);
        if (label[q] < 0 || groups[q] !== group || stepBreak) {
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
    if (!border || (wrapX && wrapY) || size < Math.max(12, total / 2200) || x1 - x0 < 3 || y1 - y0 < 3) {
      for (let k = 0; k < size; k++) label[queue[k]] = -1;
      continue;
    }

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
    if (radius < 2) {
      for (let k = 0; k < size; k++) label[queue[k]] = -1;
      continue;
    }
    const cx = sumX / size, cy = sumY / size;
    const sx = wrapX ? 0 : 2 / (x1 - x0), sy = wrapY ? 0 : 2 / (y1 - y0);
    const depth = q => label[q] === id ? distance[q] : 0;
    const reach = Math.max(1, Math.round(radius * 0.35));
    const rawMean = mean / size;
    // Leave headroom for both light and shadow on otherwise clipped faces.
    mean = clamp(rawMean, 0.27 * top, 0.84 * top);
    // Deterministic per-block tonal tint (±7%) and detail budget accent derived from unwrapped
    // geometry (size, bw, bh, cx - x0, cy - y0, rawMean) so periodic translation stays exact.
    const bw = wrapX ? 0 : x1 - x0, bh = wrapY ? 0 : y1 - y0;
    const rx = wrapX ? 0 : Math.round((cx - x0) * 16), ry = wrapY ? 0 : Math.round((cy - y0) * 16);
    let h = Math.imul(size, 0x9e3779b1) ^ Math.imul(bw, 0x85ebca6b) ^ Math.imul(bh, 0xc2b2ae35) ^
            Math.imul(rx, 0x27d4eb2f) ^ Math.imul(ry, 0x165667b1) ^ Math.imul(Math.round(rawMean * 64), 0x45d9f3b);
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    const pigment = (h ^ (h >>> 16)) >>> 0;
    if (ramps) ramps[id] = pigment & (rampCount - 1);
    if (!strength) continue;
    const tint = (pigment / 4294967296 - 0.5) * 0.14;
    let ha = Math.imul(h ^ 0x517cc1b7, 0x27d4eb2f);
    ha = Math.imul(ha ^ (ha >>> 15), 0x85ebca6b);
    const uAccent = ((ha ^ (ha >>> 16)) >>> 0) / 4294967296;
    // ~62% calmer rest zones (0.38..0.52), ~38% hero accent blocks (0.92..1.18).
    const blockAccent = uAccent < 0.62
      ? 0.38 + (uAccent / 0.62) * 0.14
      : 0.92 + ((uAccent - 0.62) / 0.38) * 0.26;
    const slopeGain = 0.46 + 0.54 * blockAccent;
    const bevelGain = 0.35 + 0.65 * blockAccent;
    tints[id] = tint;
    blockSizes[id] = size;
    for (let k = 0; k < size; k++) {
      const i = queue[k], x = i & mask, y = (i - x) / n;
      accent[i] = blockAccent;
      const nx = depth(at(x + reach, y)) - depth(at(x - reach, y));
      const ny = depth(at(x, y + reach)) - depth(at(x, y - reach));
      const norm = Math.max(reach, Math.hypot(nx, ny));
      const bevel = (LIGHT_X * nx + LIGHT_Y * ny) / norm;
      const slope = slopeX * (cx - xPos[i]) * sx + slopeY * (cy - yPos[i]) * sy;
      const edge = 1 - smoothstep(0.04, 0.72, (distance[i] - 0.5) / radius);
      const rimBounce = 1 - smoothstep(0.0, 0.36, (distance[i] - 0.5) / radius);
      const bounce = 0.055 * rimBounce * clamp((-bounceX * nx - bounceY * ny) / norm);
      const light = 0.135 * slopeGain * slope + 0.19 * bevelGain * edge * bevel +
        0.035 * blockAccent - 0.064 * bevelGain * edge + bounce * bevelGain + tints[id];
      band[i] = clamp(band[i] + strength * (light * top + 0.27 * (mean - band[i])), 0, top);
    }
  }
  if (strength) {
    surface.blocks = label;
    surface.blockSizes = blockSizes;
    surface.accent = accent;
  }
  return ramps ? { label, ramps } : null;
}

// Each mark has one pigment pickup, a pair of curved half-paths and a tapered
// footprint. Lay down the broad masses in calm areas first, then shorter, drier
// accents concentrated near edges and high tangent curvature.
function paintStrokes({ n, guide, band, groups, tops, joints, accent }, source, planes, flow, strength, axis, grain, profile, smoothNoise = false) {
  const total = band.length, mask = n - 1, scale = Math.max(0.56, n / 256);
  const fiber = axis ? grain / 100 : 0, wood = profile === 'wood';
  const at = (x, y) => (y & mask) * n + (x & mask);
  const [L, A, B] = planes;
  // Periodic detail map: OKLab/guide edge gradient + sign-invariant tangent curvature (double-angle).
  const c2 = new Float32Array(total), s2 = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const tx = flow.tx[i], ty = flow.ty[i];
    c2[i] = tx * tx - ty * ty;
    s2[i] = 2 * tx * ty;
  }
  const rawDetail = new Float32Array(total);
  for (let y = 0; y < n; y++) {
    const r = y * n, rm = ((y - 1) & mask) * n, rp = ((y + 1) & mask) * n;
    for (let x = 0; x < n; x++) {
      const i = r + x, xm = (x - 1) & mask, xp = (x + 1) & mask;
      const dlx = L[r + xp] - L[r + xm], dly = L[rp + x] - L[rm + x];
      const dax = A[r + xp] - A[r + xm], day = A[rp + x] - A[rm + x];
      const dbx = B[r + xp] - B[r + xm], dby = B[rp + x] - B[rm + x];
      const okGrad = Math.sqrt(dlx * dlx + dly * dly + 2 * (dax * dax + day * day + dbx * dbx + dby * dby));
      const gGrad = Math.hypot(guide[r + xp] - guide[r + xm], guide[rp + x] - guide[rm + x]);
      const dc2x = c2[r + xp] - c2[r + xm], dc2y = c2[rp + x] - c2[rm + x];
      const ds2x = s2[r + xp] - s2[r + xm], ds2y = s2[rp + x] - s2[rm + x];
      const curv = 0.5 * Math.sqrt(dc2x * dc2x + dc2y * dc2y + ds2x * ds2x + ds2y * ds2y) * flow.coherence[i];
      rawDetail[i] = clamp(smoothstep(0.03, 0.24, Math.max(okGrad * 1.4, gGrad * 0.85)) * 0.72 + smoothstep(0.08, 0.55, curv) * 0.45);
    }
  }
  const detail = blur(rawDetail, n, Math.max(1, Math.round(n / 96)));

  const coverage = new Float32Array(total), pigment = new Float32Array(total);
  const touched = new Int32Array(total);
  const drift = periodicNoise(8, 0x578d, smoothNoise);
  let seed = 0x2c9277b5;
  const random = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  const minTip = 0.45 * scale;
  for (const fine of [false, true]) {
    const cells = Math.round(n / (scale * (fine ? 4.7 : 6.5)));
    for (let cell = 0; cell < cells * cells; cell++) {
      const x0 = Math.floor((cell % cells + random()) * n / cells);
      const y0 = Math.floor((Math.floor(cell / cells) + random()) * n / cells);
      const i = at(x0, y0), top = tops[groups[i]], base = source[i];
      const acc = accent ? accent[i] : 1;
      const rRad = random(), rLen = random();
      const tilt = random() - 0.5, bend = (random() - 0.5) * 0.09;
      const load = (random() - 0.48) * (fine ? 3.5 : 2.5) * Math.min(1, top / 6) * Math.max(0.38, acc);
      const dry = random(), slant = random() - 0.5, gate = random();
      if (joints?.[i] === 2) continue;
      if (!fine && detail[i] > 0.46 + 0.18 * gate) continue;
      const fineBudget = fine && acc < 0.75 ? (0.75 - acc) * 0.48 : 0;
      if (fine && detail[i] < 0.22 + 0.18 * gate + fineBudget) continue;
      const radius = scale * (fine ? 1.05 : 2.65 * (1.06 - 0.28 * detail[i])) * (0.7 + rRad * 0.6) * (1 - (wood ? 0.18 : 0.36) * fiber);
      const length = scale * (fine ? 5.6 : 10.5) * (0.7 + rLen * 0.65) * (1 + (wood ? 0.85 : 0.7) * fiber);
      let count = 0;
      const freeAngle = -0.38 + drift(x0 * 8 / n, y0 * 8 / n) * 1.45;
      const angle = (axis === 'y' ? Math.PI / 2 : 0) + freeAngle * (1 - (wood ? 0.62 : 1) * fiber);
      const trust = flow.coherence[i] * (1 - (wood ? 0.24 : 0.66) * fiber);
      let ax = Math.cos(angle), ay = Math.sin(angle);
      const sign = ax * flow.tx[i] + ay * flow.ty[i] < 0 ? -1 : 1;
      ax += (flow.tx[i] * sign - ax) * trust; ay += (flow.ty[i] * sign - ay) * trust;
      const turn = tilt * (0.76 - 0.56 * trust) * (1 - (wood ? 0.55 : 1) * fiber), inv = 1 / Math.sqrt((ax * ax + ay * ay) * (1 + turn * turn));
      const vx = (ax - ay * turn) * inv, vy = (ay + ax * turn) * inv;
      for (const side of [-1, 1]) {
        let x = x0, y = y0, tx = vx * side, ty = vy * side;
        const steps = Math.max(2, Math.ceil(length * (1 + slant * side)));
        for (let s = 0; s < steps; s++) {
          const px = Math.round(x), py = Math.round(y), p = at(px, py);
          if (groups[p] !== groups[i] || joints?.[p] === 2 || Math.abs(guide[p] - guide[i]) > 0.23 || Math.abs(source[p] - base) > top * 0.28) break;
          if (!fine && s > 0 && detail[p] > 0.68) break;
          // Resolve the sign ambiguity of the tensor at every step; momentum limits tight turns.
          const dir = flow.tx[p] * tx + flow.ty[p] * ty < 0 ? -1 : 1;
          const follow = (flow.ty[p] * tx - flow.tx[p] * ty) * dir * flow.coherence[p];
          const steer = (1 - (wood ? 0.42 : 1) * fiber) * (clamp(follow * 0.4, -0.18, 0.18) + bend * side / scale);
          const norm = 1 / Math.sqrt(1 + steer * steer), nx = (tx - steer * ty) * norm;
          ty = (ty + steer * tx) * norm; tx = nx;
          const t = s / steps, pressure = 1 - smoothstep(side < 0 ? 0.48 : 0.08, 1, t);
          const width = Math.max(minTip, radius * (0.2 + 0.8 * pressure)), extent = Math.ceil(width + 0.6);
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
      // Composite once per stroke, requiring at least 3 pixels to avoid 1-2 px crumbs.
      if (count >= 3) {
        for (let k = 0; k < count; k++) {
          const q = touched[k];
          band[q] += coverage[q] * (pigment[q] - band[q]); coverage[q] = 0;
        }
      } else {
        for (let k = 0; k < count; k++) coverage[touched[k]] = 0;
      }
    }
  }
  for (let i = 0; i < total; i++) band[i] = source[i] + strength * (band[i] - source[i]);
}

// Opt-in brushMode "residual". (a) A washed base C: periodic edge-stopped diffusion of the
// continuous target T that never crosses a sub-ramp or a solid joint, giving clean planes.
// (b) Broad, medium and fine marks along the flow; the medium and fine layers only touch
// pixels whose residual error |T - C| (weighted by the block accent) is large. (c) Every
// mark is kept per pixel only if it moves that pixel closer to T than it already is.
const RESIDUAL_LAYERS = [
  { spacing: 6.5, radius: 2.6, length: 10.5, gate: 0, load: 0.22, reach: 0.28, tooth: 0.2 },
  { spacing: 4.6, radius: 1.45, length: 6.4, gate: 0.55, load: 0.12, reach: 0.2, tooth: 0.12 },
  { spacing: 3.4, radius: 0.85, length: 3.8, gate: 0.76, load: 0.06, reach: 0.14, tooth: 0.06 },
];

function paintResidual({ n, guide, band, groups, tops, joints, accent }, source, flow, strength, axis, grain, profile, smoothNoise = false) {
  const total = n * n, mask = n - 1, scale = Math.max(0.56, n / 256);
  const fiber = axis ? grain / 100 : 0, wood = profile === 'wood';
  const at = (x, y) => (y & mask) * n + (x & mask);
  const T = source;
  const free = new Uint8Array(total);
  for (let i = 0; i < total; i++) free[i] = joints?.[i] === 2 ? 0 : 1;

  // (a) Range guide: a masked periodic box mean of T inside the same sub-ramp. A 1-2 px dot
  // vanishes from it, so it cannot stop the diffusion; a real step survives and does.
  const r1 = Math.max(1, Math.round(scale));
  const G = new Float32Array(total);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, g = groups[i];
    if (!free[i]) { G[i] = T[i]; continue; }
    let sum = 0, w = 0;
    for (let dy = -r1; dy <= r1; dy++) for (let dx = -r1; dx <= r1; dx++) {
      const q = at(x + dx, y + dy);
      if (free[q] && groups[q] === g) { sum += T[q]; w++; }
    }
    G[i] = sum / w;
  }
  const offsets = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
  const nbr = new Int32Array(total * 8), weight = new Float32Array(total * 8);
  const invSigma = 1 / (0.85 * 0.85);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x;
    for (let k = 0; k < 8; k++) {
      const q = at(x + offsets[k][0], y + offsets[k][1]);
      nbr[i * 8 + k] = q;
      if (!free[i] || !free[q] || groups[q] !== groups[i]) continue;
      const d = G[q] - G[i];
      weight[i * 8 + k] = (k < 4 ? 1 : 0.7) * Math.exp(-d * d * invSigma);
    }
  }
  let C = Float32Array.from(T), next = new Float32Array(total);
  const iterations = Math.max(3, Math.round(4 * scale));
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < total; i++) {
      if (!free[i]) { next[i] = C[i]; continue; }
      let sum = C[i], w = 1;
      for (let k = 0; k < 8; k++) {
        const wk = weight[i * 8 + k];
        if (wk) { sum += wk * C[nbr[i * 8 + k]]; w += wk; }
      }
      next[i] = sum / w;
    }
    [C, next] = [next, C];
  }
  const error = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const top = tops[groups[i]];
    C[i] = free[i] ? clamp(C[i], 0, top) : T[i];
    band[i] = C[i];
    error[i] = Math.abs(T[i] - C[i]) * (0.72 + 0.28 * (accent ? accent[i] : 1));
  }

  // (b) Three scales of marks, deterministic and wrapped around the tile.
  const drift = periodicNoise(8, 0x578d, smoothNoise);
  let seed = 0x6b43a9b5;
  const random = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  const coverage = new Float32Array(total), pigment = new Float32Array(total), touched = new Int32Array(total);
  const pathX = new Float32Array(512), pathY = new Float32Array(512), pathTx = new Float32Array(512), pathTy = new Float32Array(512);
  const pathP = new Float32Array(512);
  const minTip = 0.45 * scale;
  for (const layer of RESIDUAL_LAYERS) {
    const cells = Math.max(4, Math.round(n / (scale * layer.spacing)));
    for (let cell = 0; cell < cells * cells; cell++) {
      // Draw every random number first: the sequence never depends on the image.
      const x0 = Math.floor((cell % cells + random()) * n / cells);
      const y0 = Math.floor((Math.floor(cell / cells) + random()) * n / cells);
      const rRad = random(), rLen = random(), tilt = random() - 0.5, rLoad = random(), dry = random(), slant = random() - 0.5;
      const i = at(x0, y0), g = groups[i], top = tops[g];
      if (!free[i] || error[i] < layer.gate) continue;
      const radius = scale * layer.radius * (0.75 + 0.5 * rRad) * (1 - (wood ? 0.3 : 0.22) * fiber);
      const length = scale * layer.length * (0.75 + 0.5 * rLen) * (1 + (wood ? 1.3 : 0.6) * fiber);
      const freeAngle = -0.38 + drift(x0 * 8 / n, y0 * 8 / n) * 1.45;
      const angle = (axis === 'y' ? Math.PI / 2 : 0) + freeAngle * (1 - (wood ? 0.75 : 1) * fiber);
      const trust = flow.coherence[i] * (1 - (wood ? 0.2 : 0.6) * fiber);
      let ax = Math.cos(angle), ay = Math.sin(angle);
      const sign = ax * flow.tx[i] + ay * flow.ty[i] < 0 ? -1 : 1;
      ax += (flow.tx[i] * sign - ax) * trust; ay += (flow.ty[i] * sign - ay) * trust;
      const turn = tilt * (0.6 - 0.45 * trust) * (1 - (wood ? 0.7 : 1) * fiber);
      const inv = 1 / Math.sqrt((ax * ax + ay * ay) * (1 + turn * turn));
      const vx = (ax - ay * turn) * inv, vy = (ay + ax * turn) * inv;
      const limit = top * layer.reach;
      // Walk both half-paths first; the mark carries the mean target along its own path.
      let points = 0, sumT = 0;
      for (const side of [-1, 1]) {
        let tx = vx * side, ty = vy * side;
        let x = side < 0 ? x0 : x0 + tx, y = side < 0 ? y0 : y0 + ty;
        const steps = Math.min(255, Math.max(2, Math.ceil(length * (1 + slant * side) * 0.5)));
        for (let s = side < 0 ? 0 : 1; s < steps; s++) {
          const p = at(Math.round(x), Math.round(y));
          if (groups[p] !== g || !free[p] || Math.abs(T[p] - T[i]) > limit ||
            (guide && Math.abs(guide[p] - guide[i]) > 0.23) || (layer.gate && error[p] < 0.5 * layer.gate)) break;
          pathX[points] = x; pathY[points] = y; pathTx[points] = tx; pathTy[points] = ty;
          pathP[points] = 1 - smoothstep(0.5, 1, s / steps); points++;
          sumT += T[p];
          const dir = flow.tx[p] * tx + flow.ty[p] * ty < 0 ? -1 : 1;
          const follow = (flow.ty[p] * tx - flow.tx[p] * ty) * dir * flow.coherence[p];
          const steer = (1 - (wood ? 0.5 : 1) * fiber) * clamp(follow * 0.4, -0.18, 0.18);
          const norm = 1 / Math.sqrt(1 + steer * steer), nx = (tx - steer * ty) * norm;
          ty = (ty + steer * tx) * norm; tx = nx;
          x += tx; y += ty;
        }
      }
      if (points < 2) continue;
      const tone = sumT / points + (rLoad - 0.5) * 2 * layer.load;
      let count = 0;
      for (let k = 0; k < points; k++) {
        const x = pathX[k], y = pathY[k], tx = pathTx[k], ty = pathTy[k], pressure = pathP[k];
        const width = Math.max(minTip, radius * (0.35 + 0.65 * pressure)), extent = Math.ceil(width + 0.6);
        const px = Math.round(x), py = Math.round(y);
        for (let yy = py - extent; yy <= py + extent; yy++) for (let xx = px - extent; xx <= px + extent; xx++) {
          const u = (xx - x) * tx + (yy - y) * ty, v = (yy - y) * tx - (xx - x) * ty;
          if (Math.abs(u) > 1.25 || Math.abs(v) > width + 0.45) continue;
          const q = at(xx, yy);
          if (groups[q] !== g || !free[q] || error[q] < layer.gate || Math.abs(T[q] - tone) > limit) continue;
          const toothy = 0.5 + 0.5 * Math.sin(4.7 * v / scale + 17 * dry);
          const alpha = clamp(width + 0.45 - Math.abs(v)) * clamp(1.5 - Math.abs(u)) * (0.94 - dry * toothy * 0.3) * (0.5 + 0.5 * pressure);
          if (alpha <= coverage[q]) continue;
          if (!coverage[q]) touched[count++] = q;
          coverage[q] = alpha;
          pigment[q] = clamp(tone + layer.tooth * (toothy - 0.5) - 0.12 * v / Math.max(0.5, radius), 0, top);
        }
      }
      // (c) Composite once per mark (3 px minimum, no crumbs); reject any pixel moved away from T.
      for (let k = 0; k < count; k++) {
        const q = touched[k];
        if (count >= 3) {
          const current = band[q], candidate = clamp(current + coverage[q] * (pigment[q] - current), 0, top);
          if (Math.abs(T[q] - candidate) < Math.abs(T[q] - current)) band[q] = candidate;
        }
        coverage[q] = 0;
      }
    }
  }
  for (let i = 0; i < total; i++) if (free[i]) band[i] = clamp(T[i] + strength * (band[i] - T[i]), 0, tops[groups[i]]);
}

// Opt-in value grouping. Inside each sub-ramp, compress both tails of the free mass of the
// continuous tone toward 2-3 dominant middle steps, with a partial (never hard) attraction to
// those steps. `protect` (0..1) keeps real accents at their extreme values; joints === 2 never move.
function groupValues(band, groups, tops, ids, total, amount, protect, joints) {
  for (const id of ids) {
    const top = tops[id];
    if (top < 3) continue;
    const bins = top * 8 + 1, hist = new Float64Array(bins);
    let mass = 0;
    for (let i = 0; i < total; i++) {
      if (groups[i] !== id || joints?.[i] === 2) continue;
      const w = 1 - protect[i];
      if (w <= 0) continue;
      hist[Math.round(clamp(band[i], 0, top) * 8)] += w;
      mass += w;
    }
    if (mass < total * 0.01) continue;
    const quantile = p => {
      let acc = 0;
      for (let k = 0; k < bins; k++) { acc += hist[k]; if (acc >= p * mass) return k / 8; }
      return top;
    };
    const q25 = quantile(0.25), q75 = quantile(0.75);
    const center = clamp(quantile(0.5), 1, top - 1);
    const half = clamp(0.5 * (q75 - q25), 0.75, 1.25);
    const lo = Math.max(0.5, center - half), hi = Math.min(top - 0.5, center + half);
    // A populated secondary mode outside the core (a mortar web without a map, a tile motif)
    // is a plane of its own, not a tail: its pixels keep their tone.
    const soft = hist.map((v, k) => (2 * v + (hist[k - 1] || 0) + (hist[k + 1] || 0)) / 4);
    const modes = [];
    for (let k = 0; k < bins; k++) {
      const m = k / 8;
      if (m >= lo - 0.5 && m <= hi + 0.5) continue;
      let peak = soft[k] > 0, near = 0;
      for (let j = Math.max(0, k - 5); j <= Math.min(bins - 1, k + 5) && peak; j++)
        if (soft[j] > soft[k] || (soft[j] === soft[k] && j < k)) peak = false;
      if (!peak) continue;
      for (let j = Math.max(0, k - 4); j <= Math.min(bins - 1, k + 4); j++) near += hist[j];
      if (near >= 0.1 * mass) modes.push(m);
    }
    const keep = 1 - 0.72 * amount, snap = 0.3 * amount;
    const first = Math.floor(lo), last = Math.ceil(hi);
    for (let i = 0; i < total; i++) {
      if (groups[i] !== id || joints?.[i] === 2) continue;
      const v = band[i];
      let free = 1 - protect[i];
      for (const m of modes) free *= smoothstep(0.5, 1.1, Math.abs(v - m));
      if (free <= 0) continue;
      let t = v < lo ? lo - (lo - v) * keep : v > hi ? hi + (v - hi) * keep : v;
      const step = Math.round(t);
      if (step >= first && step <= last) t += (step - t) * snap;
      band[i] = clamp(v + (t - v) * free, 0, top);
    }
  }
}

// Short boundary overpainting across split sub-ramps: tapered moss tufts creeping 2-4 px over
// lower stone edges/crevices, and crisp 1-3 px flow-following transition flakes on rusted metal.
function overpaintBoundaries({ n, guide, band, groups, tops, joints, blocks, blockSizes }, base, flow, strength, profile, levels, smoothNoise = false) {
  const total = band.length, mask = n - 1, scale = Math.max(0.56, n / 256);
  const at = (x, y) => (y & mask) * n + (x & mask);
  const origGroups = groups.slice(), origBand = band.slice();
  const clump = periodicNoise(Math.min(n / 4, 32), 0x6f2d, smoothNoise);
  let seed = 0x51a7c3d9;
  const random = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  const d4x = [-1, 1, 0, 0], d4y = [0, 0, -1, 1];

  if (profile === 'stone') {
    const minStoneSize = Math.max(40, Math.round(total / 850));
    const invTop = tops[levels];
    // Space moss cushions across coarse border cells so they form organic creeping pads instead of dense 1px fringes.
    const cellSpan = Math.max(3, Math.round(4.5 * scale));
    const cells = Math.max(8, Math.round(n / cellSpan));
    const placed = new Uint8Array(total);
    for (let cy = 0; cy < cells; cy++) for (let cx = 0; cx < cells; cx++) {
      const xStart = Math.floor(cx * n / cells), xEnd = Math.floor((cx + 1) * n / cells);
      const yStart = Math.floor(cy * n / cells), yEnd = Math.floor((cy + 1) * n / cells);
      const rGate = random(), rW = random(), rH = random(), rTilt = random(), rShade = random(), rAsym = random();
      let bestI = -1, bestScore = -Infinity, bestNx = 0, bestNy = 0;
      for (let y0 = yStart; y0 < yEnd; y0++) for (let x0 = xStart; x0 < xEnd; x0++) {
        const i = at(x0, y0);
        if (origGroups[i] !== levels || joints?.[i] === 2) continue;
        let nx = 0, ny = 0;
        for (let k = 0; k < 4; k++) {
          const q = at(x0 + d4x[k], y0 + d4y[k]);
          if (origGroups[q] === 0 && joints?.[q] !== 2) { nx += d4x[k]; ny += d4y[k]; }
        }
        if (!nx && !ny) continue;
        // Prefer lower, clumped spots with clear stone contact.
        const score = (1 - guide[i]) * 2 + (Math.abs(nx) + Math.abs(ny)) * 0.25 + random() * 0.35;
        if (score > bestScore) { bestScore = score; bestI = i; bestNx = nx; bestNy = ny; }
      }
      if (bestI < 0) continue;
      const x0 = bestI & mask, y0 = (bestI - x0) / n;
      // Avoid touching an already stamped neighbor tuft so cushions stay distinct and breathable.
      let crowded = false;
      const minGap = Math.max(2, Math.round(2.2 * scale));
      for (let oy = -minGap; oy <= minGap && !crowded; oy++) for (let ox = -minGap; ox <= minGap; ox++) {
        if (placed[at(x0 + ox, y0 + oy)]) crowded = true;
      }
      if (crowded) continue;
      const cluster = smoothstep(-0.22, 0.35, clump(x0 * Math.min(n / 4, 32) / n, y0 * Math.min(n / 4, 32) / n));
      const lowBias = 1 - smoothstep(0.32, 0.72, guide[bestI]);
      const prob = strength * (0.34 + 0.56 * cluster) * (0.55 + 0.45 * lowBias);
      if (rGate > prob) continue;

      placed[bestI] = 1;
      const invNorm = 1 / Math.hypot(bestNx, bestNy);
      const nx = bestNx * invNorm, ny = bestNy * invNorm;
      // Slight angular tilt guided gently by local contour tangent.
      const tiltAng = (rTilt - 0.5) * 0.55;
      const ca = Math.cos(tiltAng), sa = Math.sin(tiltAng);
      const vx = nx * ca - ny * sa, vy = nx * sa + ny * ca;
      const tx = -vy, ty = vx;

      // Rounded cushion proportions: wider along the stone edge than deep, avoiding skinny 1px needles.
      const halfW = (1.55 + 1.15 * rW) * scale * (0.75 + 0.25 * strength);
      const reach = (1.45 + 1.25 * rH) * scale * (0.7 + 0.3 * strength);
      const skew = (rAsym - 0.5) * 0.75 * scale;
      const baseTone = origBand[bestI];
      const padLit = clamp((-LIGHT_X * vx - LIGHT_Y * vy) * 0.5 + 0.5);
      const ext = Math.ceil(Math.max(halfW + Math.abs(skew), reach) + 1);
      const boxW = ext * 2 + 1;
      const cand = new Uint8Array(boxW * boxW);
      const toneBox = new Float32Array(boxW * boxW);
      const qx = new Int16Array(boxW * boxW), qy = new Int16Array(boxW * boxW);
      let qLen = 0;

      for (let oy = -ext; oy <= ext; oy++) for (let ox = -ext; ox <= ext; ox++) {
        const q = at(x0 + ox, y0 + oy);
        if (origGroups[q] !== 0 || joints?.[q] === 2) continue;
        if (blocks && blockSizes && blocks[q] > 0 && blockSizes[blocks[q]] < minStoneSize) continue;
        if (guide[q] > 0.72 || guide[q] - guide[bestI] > 0.45) continue;
        const v = ox * vx + oy * vy;
        const u = ox * tx + oy * ty - skew * smoothstep(0, reach, v);
        if (v < -0.35 || v > reach + 0.35) continue;
        const dist = Math.hypot(u / halfW, Math.max(0, v) / reach);
        if (dist > 1.0) continue;
        const bIdx = (oy + ext) * boxW + (ox + ext);
        cand[bIdx] = 1;
        const puff = (1 - dist) * 0.65 * padLit - smoothstep(0.55, 1.0, dist) * 0.45;
        toneBox[bIdx] = clamp(baseTone + (rShade - 0.42) * 0.85 + puff, 0, invTop);
        // Seed BFS from stone pixels adjacent to existing moss so growth direction never creates scan-order bias.
        let touchesMoss = false;
        for (let k = 0; k < 4; k++) {
          if (origGroups[at(x0 + ox + d4x[k], y0 + oy + d4y[k])] === levels) { touchesMoss = true; break; }
        }
        if (touchesMoss) { cand[bIdx] = 2; qx[qLen] = ox; qy[qLen] = oy; qLen++; }
      }
      for (let head = 0; head < qLen; head++) {
        const ox = qx[head], oy = qy[head];
        const q = at(x0 + ox, y0 + oy), tone = toneBox[(oy + ext) * boxW + (ox + ext)];
        groups[q] = levels;
        band[q] = tone;
        base[q] = tone;
        for (let k = 0; k < 4; k++) {
          const nx1 = ox + d4x[k], ny1 = oy + d4y[k];
          if (nx1 < -ext || nx1 > ext || ny1 < -ext || ny1 > ext) continue;
          const nIdx = (ny1 + ext) * boxW + (nx1 + ext);
          if (cand[nIdx] === 1) { cand[nIdx] = 2; qx[qLen] = nx1; qy[qLen] = ny1; qLen++; }
        }
      }
    }
  } else if (profile === 'metal') {
    const maxLen = Math.max(1, Math.round(3 * scale));
    for (let y0 = 0; y0 < n; y0++) for (let x0 = 0; x0 < n; x0++) {
      const i = y0 * n + x0;
      if (joints?.[i] === 2) continue;
      const g = origGroups[i];
      let onEdge = false;
      for (let k = 0; k < 4; k++) {
        if (origGroups[at(x0 + d4x[k], y0 + d4y[k])] !== g) { onEdge = true; break; }
      }
      if (!onEdge) continue;
      const rGate = random(), rLen = random(), rShade = random();
      const cluster = smoothstep(-0.3, 0.3, clump(x0 * Math.min(n / 4, 32) / n, y0 * Math.min(n / 4, 32) / n));
      if (rGate > strength * (0.28 + 0.42 * cluster)) continue;
      const tx0 = flow.tx[i], ty0 = flow.ty[i];
      // Follow the local tangent flow strictly: only cross where flow actually enters the neighbor group.
      let crossDir = 0;
      for (const dir of [1, -1]) {
        const q1 = at(Math.round(x0 + dir * tx0), Math.round(y0 + dir * ty0));
        if (origGroups[q1] !== g && joints?.[q1] !== 2) { crossDir = dir; break; }
      }
      if (!crossDir) continue;
      const invTop = tops[g], baseTone = origBand[i];
      const len = clamp(Math.round((1 + 2 * rLen) * scale * (0.65 + 0.35 * strength)), 1, maxLen);
      let x = x0, y = y0, dx = tx0 * crossDir, dy = ty0 * crossDir;
      for (let s = 1; s <= len; s++) {
        x += dx; y += dy;
        const q = at(Math.round(x), Math.round(y));
        if (origGroups[q] === g || joints?.[q] === 2) break;
        const tone = clamp(baseTone + (rShade - 0.5) * 0.9 - 0.2 * (s / len), 0, invTop);
        groups[q] = g;
        band[q] = tone;
        base[q] = tone;
        const sign = flow.tx[q] * dx + flow.ty[q] * dy < 0 ? -1 : 1;
        dx = dx * 0.65 + flow.tx[q] * sign * 0.35;
        dy = dy * 0.65 + flow.ty[q] * sign * 0.35;
        const norm = Math.hypot(dx, dy) || 1;
        dx /= norm; dy /= norm;
      }
    }
  }
}

// Short periodic directional cast shadows ray-marched toward top-left light (-0.56, -0.83)
// over pure un-inverted height, darkening only real steps without altering base or joints.
function castShadows({ n, band, groups, tops, joints }, pureHeight, strength, occOut = null) {
  const mask = n - 1, scale = Math.max(0.5, n / 256);
  const maxSteps = Math.max(2, Math.round(5 * n / 256));
  const hField = blur(pureHeight, n, 1);
  const lx = -LIGHT_X, ly = -LIGHT_Y, slopeTan = 0.04;
  const depth = Math.min(1, Math.pow(strength, 0.72)) * 0.33;
  const sample = (fx, fy) => {
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const rx0 = x0 & mask, rx1 = (x0 + 1) & mask, ry0 = (y0 & mask) * n, ry1 = ((y0 + 1) & mask) * n;
    return (hField[ry0 + rx0] * (1 - tx) + hField[ry0 + rx1] * tx) * (1 - ty) +
           (hField[ry1 + rx0] * (1 - tx) + hField[ry1 + rx1] * tx) * ty;
  };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x;
    if (joints?.[i] === 2) continue;
    const h0 = hField[i];
    let maxOccl = 0;
    for (let s = 1; s <= maxSteps; s++) {
      const rise = sample(x + lx * s, y + ly * s) - h0 - (slopeTan * s / scale);
      if (rise > maxOccl) maxOccl = rise;
    }
    const occ = smoothstep(0.085, 0.32, maxOccl);
    if (occOut) occOut[i] = occ;
    if (occ > 0) {
      const top = tops[groups[i]];
      band[i] = Math.max(0, band[i] - occ * depth * top);
    }
  }
}

// Trace only local maxima across a real edge. Pressure varies more slowly than
// the tip's sideways wobble; shadow contours and broken lit lips are asymmetric.
function drawInk({ n, guide, band, groups, tops, joints, blocks, accent }, base, strength, profile, smoothNoise = false) {
  const total = band.length, mask = n - 1, scale = Math.max(0.7, n / 256), radius = Math.ceil(2 * scale);
  const at = (x, y) => (y & mask) * n + (x & mask);
  const steps = Math.min(n / 2, 64), warpFreq = Math.min(n / 4, 16);
  const pressure = periodicNoise(16, 0x34a9, smoothNoise), wobble = periodicNoise(steps, 0x457a, smoothNoise);
  const warpX = periodicNoise(warpFreq, 0x6a31, smoothNoise), warpY = periodicNoise(warpFreq, 0x9b53, smoothNoise);
  const warpAmp = 1.05 * scale;
  const normBase = new Float32Array(total);
  for (let i = 0; i < total; i++) normBase[i] = clamp(base[i] / tops[groups[i]]);
  const sampleField = (arr, fx, fy) => {
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const rx0 = x0 & mask, rx1 = (x0 + 1) & mask, ry0 = (y0 & mask) * n, ry1 = ((y0 + 1) & mask) * n;
    return (arr[ry0 + rx0] * (1 - tx) + arr[ry0 + rx1] * tx) * (1 - ty) +
           (arr[ry1 + rx0] * (1 - tx) + arr[ry1 + rx1] * tx) * ty;
  };
  const dark = new Float32Array(total), gleam = new Float32Array(total);
  const line = new Float32Array(total);
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, q = at(x + dx, y + dy);
      const wx = warpAmp * warpX(x * warpFreq / n, y * warpFreq / n);
      const wy = warpAmp * warpY(x * warpFreq / n, y * warpFreq / n);
      const step = sampleField(normBase, x + dx + wx, y + dy + wy) - sampleField(normBase, x + wx, y + wy);
      const h = sampleField(guide, x + dx + wx, y + dy + wy) - sampleField(guide, x + wx, y + wy);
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
  // Reinforce 2-3 block junctions from shadeBlocks labels without touching guide.
  if (blocks) {
    const jr = Math.max(2, Math.round(2 * scale));
    const junc = new Float32Array(total);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      let id1 = 0, id2 = 0, id3 = 0;
      for (let oy = -jr; oy <= jr && !id3; oy++) for (let ox = -jr; ox <= jr; ox++) {
        const b = blocks[at(x + ox, y + oy)];
        if (b <= 0 || b === id1 || b === id2) continue;
        if (!id1) id1 = b;
        else if (!id2) id2 = b;
        else { id3 = b; break; }
      }
      if (!id2) continue;
      const press = 0.72 + 0.28 * smoothstep(-0.35, 0.35, pressure(x * 16 / n, y * 16 / n));
      if (id3) {
        if (blocks[i] <= 0) junc[i] = Math.max(dark[i] + 0.32 * press, 0.58 * press);
        else if (dark[i] > 0.06) junc[i] = Math.min(1, dark[i] + 0.24 * press);
      } else if (dark[i] > 0.06 || (blocks[i] <= 0 && dark[i] > 0.02)) {
        junc[i] = Math.min(1, dark[i] + (blocks[i] <= 0 ? 0.18 : 0.14) * press);
      }
    }
    for (let i = 0; i < total; i++) if (junc[i] > dark[i]) dark[i] = junc[i];
  }
  // Minimum continuity: drop isolated 1x1 dots in gleam and weak dark marks before applying to band.
  const dark0 = dark.slice(), gleam0 = gleam.slice();
  const strongLink = new Uint8Array(total);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x;
    if (gleam0[i] > 0) {
      let linked = false;
      for (let oy = -1; oy <= 1 && !linked; oy++) for (let ox = -1; ox <= 1; ox++) {
        if ((ox || oy) && gleam0[at(x + ox, y + oy)] > 0.04) { linked = true; break; }
      }
      if (!linked) gleam[i] = 0;
    }
    if (dark0[i] > 0) {
      let linked = false, strong = false;
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        if (!ox && !oy) continue;
        const q = at(x + ox, y + oy);
        if (dark0[q] > 0.06 || joints?.[q] === 2) linked = true;
        if (dark0[q] >= 0.35 || joints?.[q] === 2) strong = true;
      }
      if (!linked && dark0[i] < 0.75) dark[i] = 0;
      else if (strong) strongLink[i] = 1;
    }
  }
  // Drop short disconnected micro-scratches (especially floating lint inside wood planks)
  // while preserving continuous contours and marks attached to joints.
  const minComp = profile === 'wood' ? Math.max(5, Math.round(7 * scale)) : Math.max(3, Math.round(3.5 * scale));
  const seenInk = new Uint8Array(total), inkQueue = new Int32Array(total);
  for (let start = 0; start < total; start++) {
    if (dark[start] <= 0.08 || seenInk[start]) continue;
    let size = 1, maxD = dark[start], nearJoint = false;
    seenInk[start] = 1; inkQueue[0] = start;
    for (let head = 0; head < size; head++) {
      const i = inkQueue[head], x = i & mask, y = (i - x) / n;
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        if (!ox && !oy) continue;
        const q = at(x + ox, y + oy);
        if (joints?.[q] === 2) nearJoint = true;
        if (!seenInk[q] && dark[q] > 0.08) {
          seenInk[q] = 1; inkQueue[size++] = q;
          if (dark[q] > maxD) maxD = dark[q];
        }
      }
    }
    if (!nearJoint && size < minComp && !(maxD >= 0.86 && size >= 4)) {
      for (let k = 0; k < size; k++) { dark[inkQueue[k]] = 0; strongLink[inkQueue[k]] = 0; }
    }
  }
  for (let i = 0; i < total; i++) if (joints?.[i] !== 2) {
    const top = tops[groups[i]];
    const acc = accent ? accent[i] : 1;
    const gleamScale = Math.max(0.38, acc);
    const darkScale = 0.72 + 0.28 * acc;
    let next = clamp(band[i] + strength * top * (0.24 * gleamScale * gleam[i] - 0.34 * darkScale * dark[i]), 0, top);
    // Lock continuous strong dark ink strokes to an integer tone and protect them from clean/dither.
    if (strongLink[i] && dark[i] >= 0.55 && strength * dark[i] >= 0.35 && dark[i] > gleam[i]) {
      next = Math.round(next);
      if (joints) joints[i] = 2;
    }
    band[i] = next;
  }
}

// Remove 2x2 L-corners on 1px contours (joints === 2) in two orientation-split snapshot passes
// (cy === -1 then cy === 1) so consecutive staircase elbows never both vanish and open a gap.
function thinJointCorners({ n, band, groups, tops, joints, blocks }) {
  const mask = n - 1, at = (x, y) => (y & mask) * n + (x & mask);
  for (const targetCy of [-1, 1]) {
    const snapJ = joints.slice(), snapB = band.slice();
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (snapJ[i] !== 2) continue;
      const l = snapJ[at(x - 1, y)] === 2, r = snapJ[at(x + 1, y)] === 2;
      const u = snapJ[at(x, y - 1)] === 2, d = snapJ[at(x, y + 1)] === 2;
      if (l === r || u === d) continue;
      const cx = r ? 1 : -1, cy = d ? 1 : -1;
      if (cy !== targetCy) continue;
      if (snapJ[at(x + cx, y + cy)] === 2 || snapJ[at(x - cx, y - cy)] === 2) continue;
      if (blocks) {
        let b1 = 0, b2 = 0, b3 = 0;
        for (let oy = -1; oy <= 1 && !b3; oy++) for (let ox = -1; ox <= 1; ox++) {
          const b = blocks[at(x + ox, y + oy)];
          if (b <= 0 || b === b1 || b === b2) continue;
          if (!b1) b1 = b; else if (!b2) b2 = b; else b3 = b;
        }
        if (b3) continue;
      }
      const nx = [], ny = [];
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        if ((ox || oy) && snapJ[at(x + ox, y + oy)] === 2) { nx.push(ox); ny.push(oy); }
      }
      let reached = 1, count = 1;
      for (let changed = true; changed;) {
        changed = false;
        for (let a = 0; a < nx.length; a++) if (reached & (1 << a)) {
          for (let b = 0; b < nx.length; b++) if (!(reached & (1 << b))) {
            if (Math.abs(nx[a] - nx[b]) <= 1 && Math.abs(ny[a] - ny[b]) <= 1) {
              reached |= 1 << b; count++; changed = true;
            }
          }
        }
      }
      if (count !== nx.length) continue;
      const g = groups[i];
      let sum = 0, w = 0;
      for (const [ox, oy] of [[-cx, 0], [0, -cy], [-cx, -cy]]) {
        const q = at(x + ox, y + oy);
        if (snapJ[q] !== 2 && groups[q] === g) { sum += snapB[q]; w++; }
      }
      if (!w) {
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
          if (!ox && !oy) continue;
          const q = at(x + ox, y + oy);
          if (snapJ[q] !== 2 && groups[q] === g) { sum += snapB[q]; w++; }
        }
      }
      if (!w) continue;
      joints[i] = 0;
      band[i] = clamp(sum / w, 0, tops[g]);
    }
  }
}

// Selective palette-based corner AA (Sel-out) restricted to genuine long geometric 1px steps.
// Disabled on rough materials (stone, metal, wood); full glaze smoothing on tile and subtle
// high-contrast joint-corner softening on smooth masonry/plaster.
function smoothStepCorners(clean, indices, band, groups, tops, joints, n, profile) {
  if (profile === 'stone' || profile === 'metal' || profile === 'wood') return;
  const total = n * n, mask = n - 1, at = (x, y) => (y & mask) * n + (x & mask);
  const isTile = profile === 'tile';
  const minRun = isTile ? 3 : 4;
  const blend = isTile ? 0.34 : 0.28;
  const maxShift = isTile ? 2 : 1;
  const src = clean.slice();
  const candJump = new Int8Array(total);
  const candRiser = new Int32Array(total).fill(-1);

  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const q = y * n + x;
    if (joints?.[q] === 2) continue;
    const g = groups[q], top = tops[g];
    if (top < 4) continue;
    const minJump = isTile ? 3 : Math.max(4, Math.ceil(top * 0.45));
    const tq = src[q];
    let bestJump = 0, bestRiser = -1;

    for (let axis = 0; axis < 2; axis++) {
      for (const dPerp of [-1, 1]) for (const dRun of [-1, 1]) {
        const sIdx = axis === 0 ? at(x - dRun, y) : at(x, y - dRun);
        const w1 = axis === 0 ? at(x, y + dPerp) : at(x + dPerp, y);
        const bIdx = axis === 0 ? at(x, y - dPerp) : at(x - dPerp, y);
        if (groups[sIdx] !== g || groups[w1] !== g || groups[bIdx] !== g) continue;
        if (!isTile && (joints?.[sIdx] !== 2 || joints?.[w1] !== 2)) continue;
        if (joints?.[bIdx] === 2 || Math.abs(src[bIdx] - tq) > 1) continue;
        const jW = src[w1] - tq, jS = src[sIdx] - tq;
        if (Math.sign(jW) !== Math.sign(jS) || Math.abs(jW) < minJump || Math.abs(jS) < minJump) continue;
        if (Math.abs(src[w1] - src[sIdx]) > 1) continue;
        let ok = true;
        for (let k = 1; k < minRun; k++) {
          const wk = axis === 0 ? at(x + k * dRun, y + dPerp) : at(x + dPerp, y + k * dRun);
          const fk = axis === 0 ? at(x + k * dRun, y) : at(x, y + k * dRun);
          if (groups[wk] !== g || Math.abs(src[wk] - src[w1]) > 1 || Math.abs(src[wk] - tq) < minJump - 1 || (!isTile && joints?.[wk] !== 2)) {
            ok = false; break;
          }
          if (groups[fk] !== g || joints?.[fk] === 2 || Math.abs(src[fk] - tq) > 1) {
            ok = false; break;
          }
        }
        if (!ok) continue;
        const jump = Math.round((src[w1] + src[sIdx]) * 0.5) - tq;
        if (Math.abs(jump) > Math.abs(bestJump) || (Math.abs(jump) === Math.abs(bestJump) && jump < bestJump)) {
          bestJump = jump; bestRiser = sIdx;
        }
      }
    }
    if (bestJump !== 0) {
      candJump[q] = bestJump;
      candRiser[q] = bestRiser;
    }
  }

  for (let q = 0; q < total; q++) {
    const jump = candJump[q];
    if (!jump) continue;
    if (jump > 0 && candRiser[q] >= 0 && candJump[candRiser[q]] < 0) continue;
    const g = groups[q], loIdx = g, hiIdx = g + tops[g];
    const shift = Math.sign(jump) * Math.min(maxShift, Math.max(1, Math.round(Math.abs(jump) * blend)));
    const nextIdx = clamp(src[q] + shift, loIdx, hiIdx);
    clean[q] = nextIdx;
    indices[q] = nextIdx;
    band[q] = nextIdx - g;
  }
}

// Reconnect isolated 1x1 pixels born inside the charcoal dither band into 2x1 or 3x1 marks
// aligned with local tangent flow, absorbing stray sandy specks within the same sub-ramp.
function clusterCharcoalDither(clean, preDither, inDither, band, groups, tops, joints, flow, n, bMix) {
  const total = n * n, mask = n - 1, at = (x, y) => (y & mask) * n + (x & mask);
  const dith0 = clean.slice();
  const extTarget = new Int16Array(total).fill(-1);
  const bestDist = new Float32Array(total).fill(Infinity);
  const maxDist = 0.36 + 0.34 * bMix;
  const maxDist3 = 0.28 + 0.26 * bMix;

  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x;
    if (!inDither[i] || joints?.[i] === 2) continue;
    const tone = dith0[i];
    if (tone === preDither[i]) continue;
    let tx = flow.tx[i], ty = flow.ty[i];
    if (tx < 0 || (tx === 0 && ty < 0)) { tx = -tx; ty = -ty; }
    const sx = tx >= 0.9239 ? 1 : ty >= 0.9239 || ty <= -0.9239 ? 0 : 1;
    const sy = tx >= 0.9239 ? 0 : ty >= 0 ? 1 : -1;
    const same4 = dith0[at(x - 1, y)] === tone || dith0[at(x + 1, y)] === tone ||
      dith0[at(x, y - 1)] === tone || dith0[at(x, y + 1)] === tone;
    if (same4) continue;
    const diagFlow = sx !== 0 && sy !== 0 &&
      (dith0[at(x + sx, y + sy)] === tone || dith0[at(x - sx, y - sy)] === tone) &&
      !(dith0[at(x + sx, y - sy)] === tone && dith0[at(x - sx, y + sy)] === tone);
    if (diagFlow) continue;
    const g = groups[i], relTone = tone - g;
    if (relTone < 0 || relTone > tops[g]) continue;

    let q1 = -1, d1 = Infinity, q2 = -1, d2 = Infinity;
    for (const dir of [1, -1]) {
      const q = at(x + dir * sx, y + dir * sy);
      if (groups[q] !== g || joints?.[q] === 2 || preDither[q] !== preDither[i]) continue;
      const d = Math.abs(band[q] - relTone);
      if (dir === 1) { q1 = q; d1 = d; } else { q2 = q; d2 = d; }
    }
    const pickFirst = d1 <= d2;
    const qa = pickFirst ? q1 : q2, da = pickFirst ? d1 : d2;
    const qb = pickFirst ? q2 : q1, db = pickFirst ? d2 : d1;

    if (qa >= 0 && da <= maxDist) {
      if (da < bestDist[qa] || (da === bestDist[qa] && tone < extTarget[qa])) {
        bestDist[qa] = da; extTarget[qa] = tone;
      }
      if (bMix >= 0.65 && qb >= 0 && db <= maxDist3 && (db < bestDist[qb] || (db === bestDist[qb] && tone < extTarget[qb]))) {
        bestDist[qb] = db; extTarget[qb] = tone;
      }
    } else if (bMix >= 0.3) {
      clean[i] = preDither[i];
    }
  }

  for (let i = 0; i < total; i++) if (extTarget[i] >= 0) clean[i] = extTarget[i];

  if (bMix >= 0.3) {
    const dith1 = clean.slice();
    const counts = new Uint8Array(16);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (!inDither[i] || joints?.[i] === 2) continue;
      const c = dith1[i], g = groups[i], loIdx = g, hiIdx = g + tops[g];
      let same = 0, adj = -1, adjCount = 0;
      counts.fill(0);
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        if (!ox && !oy) continue;
        const q = at(x + ox, y + oy), cq = dith1[q];
        if (cq === c) { same++; break; }
        if (joints?.[q] !== 2 && groups[q] === g && cq >= loIdx && cq <= hiIdx && Math.abs(cq - c) === 1) {
          counts[cq]++;
          if (counts[cq] > adjCount) { adjCount = counts[cq]; adj = cq; }
        }
      }
      if (!same && adj >= 0 && adjCount >= 4) clean[i] = adj;
    }
  }
}

export function stylize(rgba, heightRgba, input) {
  const recipe = normalizeRecipe(input);
  const { size: n, profile, palette, simplify, relief, dither, delight, calm, grain, grout, brush, ao, seamless } = recipe;
  const { heightPolarity, unifiedLight, flatBrickFallback, seamlessMode, paintingMode,
    paletteMode, hueShift, delightUniform, splitMode, minSpan, brickToneMode, smoothNoise,
    edgeWear, pieceVariation, pieceVariationRamps, kuwaharaMode, brushMode, valueGrouping } = recipe;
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
  let elevation = null, mappedHeight = null, mappedRange = null;
  if (heightRgba) {
    elevation = new Float32Array(count);
    for (let i = 0; i < count; i++) elevation[i] = heightRgba[i * 4] / 255;
    if (seamless) closeEdges(elevation, w);
    // Drop a flat brick map before it can affect even the upstream dead zone.
    if (flatBrickFallback && profile === 'brick') {
      mappedHeight = down2(elevation, n);
      mappedRange = range(mappedHeight, 0.035, 0.965);
      if (mappedRange[1] < 0.04) elevation = mappedHeight = mappedRange = null;
    }
  }

  // Delight: a soft high-pass with a large radius. Up to 55 only the strength grows;
  // above it the radius also tightens to reach a single darker brick or stain.
  if (delight > 0) {
    const amount = delight / 100, tight = clamp((amount - 0.55) / 0.45);
    const reach = Math.max(1, Math.round(w / (12 + 12 * tight)));
    const light = blur(blur(planes[0], w, reach), w, reach);
    const mean = light.reduce((a, b) => a + b, 0) / count;
    const floor = 1 - amount * 0.18 / 0.55, ceiling = 1 + amount * 0.4;
    for (let i = 0; i < count; i++) {
      const gain = clamp((mean / Math.max(0.02, light[i])) ** amount, floor, ceiling);
      planes[0][i] *= gain;
      if (delightUniform) { planes[1][i] *= gain; planes[2][i] *= gain; }
    }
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
  const painting = paintingMode === 'on' || (paintingMode === 'auto' && (recipe.strokes > 0 || recipe.ink > 0 || recipe.volume > 0));
  const varyPieces = pieceVariation > 0 && supportsPieceVariation(profile);
  const soft4 = kuwaharaMode === 'soft4', legacySeam = seamless && seamlessMode === 'legacy';
  const flow = local || charcoal || (painting && recipe.strokes > 0) ? tangents(planes, n) : null;
  let axis = null;
  if (local) {
    planes = localKuwahara(planes, n, radius, grain / 100, fidelity, flow, soft4);
  } else {
    let rx = radius, ry = radius;
    if (grain > 0) {
      axis = recipe.grainAxis === 'auto' ? grainAxis(planes[0], w) : recipe.grainAxis;
      const woodPaint = painting && profile === 'wood';
      const long = Math.max(radius, Math.round(radius * (1 + (woodPaint ? 1.05 : 4) * grain / 100)));
      const short = Math.max(1, Math.round(radius * (1 - (woodPaint ? 0.38 : 0.8) * grain / 100)));
      if (axis === 'x') { rx = long; ry = short; } else { rx = short; ry = long; }
    }
    planes = simplifyPlanes(planes, w, rx, ry, fidelity, soft4).map(p => down2(p, n));
  }

  const [L, A, B] = planes, total = n * n;
  // With a dead zone the tone range comes from the surface before flattening,
  // so the dominant color keeps its natural place on the ramp.
  const [lo, span] = range(toneGuide || L, 0.025, 0.975, minSpan);
  const mapped = elevation !== null;
  const height = mappedHeight ?? (mapped ? down2(elevation, n) : L.slice());
  let [hlo, hspan] = mappedRange ?? range(height, 0.035, 0.965, mapped ? 0 : minSpan);
  const lightAt = profile === 'stone' && span >= 0.001 ? i => clamp((L[i] - lo) / span) : null;
  const resolvedHeight = mapped && heightPolarity !== undefined;
  // Resolve the raw height once, before AO or derivatives. Only legacy recipes
  // retain the per-pass polarity heuristics in the guide, segmentation and shadows.
  if (resolvedHeight && (heightPolarity === 'inverted' || (heightPolarity === 'auto' && hspan >= 0.04 &&
      isInvertedElevation(height.map(h => clamp((h - hlo) / hspan)), n, lightAt)))) {
    for (let i = 0; i < total; i++) height[i] = 1 - height[i];
    [hlo, hspan] = range(height, 0.035, 0.965);
  }
  const guide = painting || varyPieces ? paintGuide(L, height, mapped, profile, lo, span, hlo, hspan, n, resolvedHeight, brickToneMode) : null;
  const wear = edgeWear > 0 && mapped && height.some(h => h !== height[0]);
  const { shadow, highlight } = ao > 0 || wear ? curvatureMasks(height, n, hspan, ao > 0, wear, unifiedLight) : {};
  for (let i = 0; i < total; i++) height[i] = clamp((height[i] - hlo) / hspan);
  const pureHeight = painting && mapped && hspan >= 0.04 && recipe.volume > 0
    ? (!resolvedHeight && isInvertedElevation(height, n, lightAt) ? height.map(h => 1 - h) : height) : null;
  const form = blur(height, n, 1), macro = blur(form, n, Math.max(2, Math.round(n / 64)));
  const band = new Float32Array(total), groups = new Uint8Array(total);
  const indices = new Uint8Array(total);
  let split = splitRamp(profile) && splitMode !== 'single';
  let kmeansAssign = null;
  if (split && splitMode === 'kmeans2') {
    kmeansAssign = kmeans2Chroma(L, A, B);
    if (!kmeansAssign) split = false;
  }
  const levels = split ? recipe.splitAt || Math.floor(palette.length / 2) : palette.length;
  // Old hand-authored odd palettes used two floor(N/2) ramps. Only an explicit split
  // (or adaptive kmeans2) assigns the extra swatch without changing old renders.
  const tops = new Uint8Array(palette.length);
  tops[0] = levels - 1;
  if (split) tops[levels] = ((recipe.splitAt || splitMode === 'kmeans2') ? palette.length - levels : levels) - 1;
  let groupRanges = null;
  if (split && kmeansAssign) {
    const refL = toneGuide || L;
    let n0 = 0, n1 = 0;
    for (let i = 0; i < total; i++) if (kmeansAssign[i]) n1++; else n0++;
    const l0 = new Float32Array(n0), l1 = new Float32Array(n1);
    let p0 = 0, p1 = 0;
    for (let i = 0; i < total; i++) {
      if (kmeansAssign[i]) l1[p1++] = refL[i];
      else l0[p0++] = refL[i];
    }
    groupRanges = [range(l0, 0.025, 0.975, minSpan), range(l1, 0.025, 0.975, minSpan)];
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, h = form[i], value = clamp((L[i] - lo) / span);
    const dx = form[y * n + (x + 1) % n] - form[y * n + (x + n - 1) % n];
    const dy = form[((y + 1) % n) * n + x] - form[((y + n - 1) % n) * n + x];
    const edge = Math.abs(dx) + Math.abs(dy);
    let t = 0.08 + value * 0.82;
    if (profile === 'brick' && mapped) {
      if (brickToneMode === 'balanced' && hspan >= 0.04) {
        const mortarDrop = clamp((macro[i] - h) / 0.18) * (1 - smoothstep(0.28, 0.58, h));
        t = (0.08 + 0.62 * value + 0.20 * h) * (1 - 0.42 * mortarDrop);
      } else {
        const face = clamp((h - 0.13) / 0.26);
        t = 0.055 + face * (0.24 + 0.39 * value + 0.18 * h);
      }
    } else if (profile === 'stone') {
      if (splitMode === 'legacy') {
        groups[i] = (B[i] > 0.038 && A[i] < 0.005 && value < 0.52) ? levels : 0;
        t = 0.06 + 0.66 * value + 0.22 * h;
      } else if (groupRanges) {
        const k = kmeansAssign[i];
        groups[i] = k ? levels : 0;
        const gv = clamp((L[i] - groupRanges[k][0]) / groupRanges[k][1]);
        t = 0.06 + 0.66 * gv + 0.22 * h;
      } else {
        groups[i] = 0;
        t = 0.06 + 0.66 * value + 0.22 * h;
      }
    } else if (profile === 'metal') {
      if (splitMode === 'legacy') {
        groups[i] = A[i] > 0.015 && B[i] > 0.018 ? levels : 0;
        t = groups[i] ? clamp(value * 2.7 + 0.15) : clamp((value - 0.36) * 1.55);
      } else if (groupRanges) {
        const k = kmeansAssign[i];
        groups[i] = k ? levels : 0;
        const gv = clamp((L[i] - groupRanges[k][0]) / groupRanges[k][1]);
        t = 0.08 + 0.82 * gv;
      } else {
        groups[i] = 0;
        t = 0.08 + 0.82 * value;
      }
    } else if (profile === 'tile') t = clamp((L[i] - A[i] * 1.65 - lo) / span);
    else if (profile === 'wood') t = value * 0.7 + h * 0.20 + 0.035;
    const bevel = edge > 0.075 ? clamp((unifiedLight ? LIGHT_X * dx + LIGHT_Y * dy : dx + dy) * 1.05, -0.28, 0.25) : 0;
    const crease = Math.min(0, h - macro[i] + 0.065);
    const shade = (bevel + crease * 0.7) * (relief / 65) * (mapped ? 1 : 0.38);
    // Inside a calm area the relief would only redraw the grain that was just flattened.
    t += calmMap ? shade * (1 - 0.9 * calmMap[i]) : shade;
    band[i] = clamp(clamp(t) * tops[groups[i]], 0, tops[groups[i]]);
    indices[i] = groups[i] + Math.round(band[i]);
  }
  let joints = null;
  if (calmMap || grout > 0 || ao > 0) {
    if (calmMap) centerModes(band, groups, split ? [0, levels] : [0], tops);
    if (grout > 0) joints = reinforceJoints(band, groups, n, tops, grout / 100);
    // Do not feed the soft shadow into line detection or dither a solid ink pixel.
    const strength = ao / 100 * (mapped ? 0.34 : 0.2);
    for (let i = 0; i < total; i++) {
      if (shadow && joints?.[i] !== 2) {
        const depth = shadow[i] * strength * (calmMap ? 1 - 0.65 * calmMap[i] : 1);
        band[i] = Math.max(0, band[i] - depth * tops[groups[i]]);
      }
      band[i] = clamp(band[i], 0, tops[groups[i]]);
      indices[i] = groups[i] + Math.round(band[i]);
    }
  }
  let pieceMap = null;
  const grouping = valueGrouping > 0;
  // Value grouping reads the unpainted tone: a real step there is an accent, a brush bevel is not.
  const toneBase = grouping ? band.slice() : null;
  const castOcc = grouping && painting && recipe.volume > 0 && pureHeight ? new Float32Array(total) : null;
  if (painting || varyPieces) {
    if (painting && recipe.ink > 0 && !joints) joints = new Uint8Array(total);
    if (painting && split) cleanSubRampMask(groups, band, n, levels, tops, joints, profile);
    if (toneBase && painting && split) toneBase.set(band);
    const surface = { n, guide, band, groups, tops, joints, resolvedHeight, unifiedLight, blocks: null, blockSizes: null, accent: null };
    const volume = painting ? recipe.volume / 100 : 0;
    if (volume > 0 || varyPieces)
      pieceMap = shadeBlocks(surface, volume, profile, mapped, hspan, varyPieces ? pieceVariationRamps : 0);
    if (painting) {
      const base = recipe.strokes > 0 || (recipe.ink > 0 && Boolean(pureHeight)) ? band.slice() : band;
      if (recipe.strokes > 0) {
        if (brushMode === 'residual') paintResidual(surface, base, flow, recipe.strokes / 100, axis, grain, profile, smoothNoise);
        else paintStrokes(surface, base, planes, flow, recipe.strokes / 100, axis, grain, profile, smoothNoise);
        if (split) overpaintBoundaries(surface, base, flow, recipe.strokes / 100, profile, levels, smoothNoise);
      }
      if (volume > 0 && pureHeight) castShadows(surface, pureHeight, volume, castOcc);
      if (recipe.ink > 0) drawInk(surface, base, recipe.ink / 100, profile, smoothNoise);
      if (joints && profile !== 'stone' && profile !== 'metal' && profile !== 'wood') thinJointCorners(surface);
      for (let i = 0; i < total; i++) {
        band[i] = clamp(band[i], 0, tops[groups[i]]);
        indices[i] = groups[i] + Math.round(band[i]);
      }
    }
  }
  if (grouping) {
    // Accents that keep their extreme tones: solid and soft joints, steep steps of the unpainted
    // tone, strong occlusion, cast shadows, lit convex edges and (with a real map) deep recesses.
    const protect = new Float32Array(total);
    const realMap = mapped && hspan >= 0.04;
    const recess = !realMap ? null : pureHeight
      ?? (!resolvedHeight && isInvertedElevation(height, n, lightAt) ? height.map(h => 1 - h) : height);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, g = groups[i];
      if (joints?.[i]) { protect[i] = 1; continue; }
      let step = 0;
      for (const q of [y * n + ((x + 1) & (n - 1)), y * n + ((x - 1) & (n - 1)), ((y + 1) & (n - 1)) * n + x, ((y - 1) & (n - 1)) * n + x])
        if (groups[q] === g) step = Math.max(step, Math.abs(toneBase[q] - toneBase[i]));
      let p = smoothstep(1.1, 2.6, step);
      if (shadow) p = Math.max(p, smoothstep(0.3, 0.7, shadow[i]));
      if (highlight) p = Math.max(p, smoothstep(0.15, 0.55, highlight[i]));
      if (castOcc) p = Math.max(p, smoothstep(0.1, 0.45, castOcc[i]));
      if (recess) p = Math.max(p, 1 - smoothstep(0.14, 0.3, recess[i]));
      protect[i] = p;
    }
    groupValues(band, groups, tops, split ? [0, levels] : [0], total, valueGrouping / 100, protect, joints);
    for (let i = 0; i < total; i++) indices[i] = groups[i] + Math.round(band[i]);
  }
  // Clean isolated clusters before dithering, never erase the intentional hatch.
  const clean = indices.slice();
  const bristles = charcoal ? charcoalMask(n, flow, painting, smoothNoise) : null;
  const counts = new Uint8Array(palette.length);
  const face = new Uint8Array(palette.length);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x;
    counts.fill(0);
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) if (j || k)
      counts[indices[((y + j + n) % n) * n + (x + k + n) % n]]++;
    if (counts[indices[i]] <= 1 && joints?.[i] !== 2) {
      if (!painting) {
        let winner = indices[i];
        for (let k = 0; k < counts.length; k++) if (counts[k] > counts[winner]) winner = k;
        if (counts[winner] >= 4) clean[i] = winner;
      } else {
        // Count non-joint neighbors in the same sub-ramp so a 1px grout/ink line never bleeds onto a face.
        face.fill(0);
        const loIdx = groups[i], hiIdx = loIdx + tops[loIdx];
        for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) if (j || k) {
          const q = ((y + j + n) % n) * n + (x + k + n) % n;
          if (joints?.[q] !== 2 && indices[q] >= loIdx && indices[q] <= hiIdx) face[indices[q]]++;
        }
        let winner = indices[i], bestCount = 0;
        for (let k = loIdx; k <= hiIdx; k++) {
          if (face[k] > bestCount || (face[k] === bestCount && bestCount > 0 && Math.abs(k - indices[i]) < Math.abs(winner - indices[i]))) {
            bestCount = face[k]; winner = k;
          }
        }
        if (counts[indices[i]] === 0) {
          if (bestCount >= 3) {
            clean[i] = winner;
          } else if (bestCount > 0) {
            let closest = indices[i], bestDist = Infinity;
            for (let k = loIdx; k <= hiIdx; k++) if (face[k] > 0) {
              const d = Math.abs(k - indices[i]);
              if (d < bestDist || (d === bestDist && face[k] > face[closest])) { bestDist = d; closest = k; }
            }
            clean[i] = closest;
          }
        } else if (bestCount >= 4) {
          clean[i] = winner;
        }
      }
    }
  }
  // When painting, sweep any 1px pure orphan exposed by the first pre-dither pass before applying dithering.
  if (painting) {
    const pre = clean.slice();
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (joints?.[i] === 2) continue;
      let same = 0;
      face.fill(0);
      const loIdx = groups[i], hiIdx = loIdx + tops[loIdx];
      for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) if (j || k) {
        const q = ((y + j + n) % n) * n + (x + k + n) % n;
        if (pre[q] === pre[i]) same++;
        if (joints?.[q] !== 2 && pre[q] >= loIdx && pre[q] <= hiIdx) face[pre[q]]++;
      }
      if (same > 0) continue;
      let winner = pre[i], bestCount = 0;
      for (let k = loIdx; k <= hiIdx; k++) {
        if (face[k] > bestCount || (face[k] === bestCount && bestCount > 0 && Math.abs(k - pre[i]) < Math.abs(winner - pre[i]))) {
          bestCount = face[k]; winner = k;
        }
      }
      if (bestCount >= 3) clean[i] = winner;
      else if (bestCount > 0) {
        let closest = pre[i], bestDist = Infinity;
        for (let k = loIdx; k <= hiIdx; k++) if (face[k] > 0) {
          const d = Math.abs(k - pre[i]);
          if (d < bestDist || (d === bestDist && face[k] > face[closest])) { bestDist = d; closest = k; }
        }
        clean[i] = closest;
      }
    }
    smoothStepCorners(clean, indices, band, groups, tops, joints, n, profile);
  }
  const lockedJoint = i => {
    if (!joints) return false;
    if (joints[i] === 2) return true;
    // Legacy stitching copies the first row/column onto the last. Protect joints at both ends.
    return legacySeam && ((i % n === 0 && joints[i + n - 1] === 2) ||
      (i < n && joints[i + n * (n - 1)] === 2) || (i === 0 && joints[total - 1] === 2));
  };
  if (highlight) {
    const strength = edgeWear / 100;
    // Do not undo cluster repairs or feed the highlight back into joint detection.
    for (let i = 0; i < total; i++) {
      if (!highlight[i] || clean[i] !== indices[i] || lockedJoint(i)) continue;
      const group = groups[i], top = tops[group];
      band[i] += highlight[i] * strength * Math.min(0.30 * top, top - band[i]);
      clean[i] = indices[i] = group + Math.round(band[i]);
    }
  }
  const width = dither / 100 * 0.48;
  if (width > 0) {
    const preDither = painting && bristles ? clean.slice() : null;
    const inDither = painting && bristles ? new Uint8Array(total) : null;
    const mask = n - 1;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, v = band[i], part = v - Math.floor(v);
      if (clean[i] === indices[i] && Math.abs(part - 0.5) < width) {
        let threshold = (bayer[(y % 4) * 4 + x % 4] + 0.5) / 16;
        if (bristles) {
          if (!painting) {
            threshold += (bristles(x, y, i) - threshold) * (brush / 100);
          } else {
            inDither[i] = 1;
            const bMix = brush / 100;
            let tx = flow.tx[i], ty = flow.ty[i];
            if (tx < 0 || (tx === 0 && ty < 0)) { tx = -tx; ty = -ty; }
            const sx = tx >= 0.9239 ? 1 : ty >= 0.9239 || ty <= -0.9239 ? 0 : 1;
            const sy = tx >= 0.9239 ? 0 : ty >= 0 ? 1 : -1;
            const p = sx === 0 ? (y & 1) : (x & 1);
            const ax = sx === 0 ? x : x - p;
            const ay = sx === 0 ? y - p : (y - p * sy + n) & mask;
            const bx = (ax + sx) & mask, by = (ay + sy + n) & mask;
            const bayerCoarse = (bayer[((y >> 1) & 3) * 4 + ((x >> 1) & 3)] + 0.5) / 16;
            const baseBayer = threshold + (bayerCoarse - threshold) * smoothstep(0.15, 0.65, bMix);
            const bristleDomino = 0.5 * (bristles(ax, ay, ay * n + ax) + bristles(bx, by, by * n + bx));
            threshold = baseBayer + (bristleDomino - baseBayer) * bMix;
          }
        }
        clean[i] = Math.min(groups[i] + tops[groups[i]], groups[i] + Math.floor(v) + Number((part - 0.5 + width) / (2 * width) > threshold));
      }
    }
    if (painting && bristles) clusterCharcoalDither(clean, preDither, inDither, band, groups, tops, joints, flow, n, brush / 100);
  }
  let activePalette = palette;
  if (paletteMode === 'extract') {
    if (split) {
      const lo0 = groupRanges ? groupRanges[0][0] : lo;
      const sp0 = groupRanges ? groupRanges[0][1] : span;
      const lo1 = groupRanges ? groupRanges[1][0] : lo;
      const sp1 = groupRanges ? groupRanges[1][1] : span;
      activePalette = [
        ...extractGroupRamp(L, A, B, groups, 0, levels, lo0, sp0, hueShift),
        ...extractGroupRamp(L, A, B, groups, levels, palette.length - levels, lo1, sp1, hueShift),
      ];
    } else {
      activePalette = extractGroupRamp(L, A, B, groups, 0, palette.length, lo, span, hueShift);
    }
  }
  if (pieceMap?.ramps.some(ramp => ramp > 0)) {
    const stride = activePalette.length;
    activePalette = sisterPalette(activePalette, pieceVariationRamps, pieceVariation, profile);
    // Offsets are applied after all tone selection, preserving sub-ramps and dithering.
    for (let i = 0; i < total; i++) {
      const ramp = pieceMap.ramps[pieceMap.label[i]];
      if (ramp && !lockedJoint(i)) clean[i] += ramp * stride;
    }
  }
  if (legacySeam) {
    for (let y = 0; y < n; y++) clean[y * n + n - 1] = clean[y * n];
    clean.set(clean.slice(0, n), (n - 1) * n);
  }
  const colors = activePalette.map(rgb);
  const pixels = new Uint8ClampedArray(total * 4), used = new Set();
  for (let i = 0; i < total; i++) {
    const c = colors[clean[i]]; used.add(activePalette[clean[i]].toLowerCase());
    pixels[i * 4] = c[0]; pixels[i * 4 + 1] = c[1]; pixels[i * 4 + 2] = c[2]; pixels[i * 4 + 3] = 255;
  }
  return { pixels, indices: clean, usedColors: used.size, palette: activePalette };
}

export function gpl(palette, name = 'TexelLab') {
  return `GIMP Palette\nName: ${name}\nColumns: ${palette.length}\n# TexelLab ${ENGINE_VERSION}\n` +
    palette.map((c, i) => [1, 3, 5].map(k => String(parseInt(c.slice(k, k + 2), 16)).padStart(3)).join(' ') + `\tCor ${i + 1}`).join('\n') + '\n';
}
