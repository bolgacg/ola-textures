// Colour science: Lab/ΔE2000, nearest named colour, nearest real paints,
// Kubelka-Munk-style acrylic mixing recipes, and palette extraction variants.

// ---------- conversions ----------

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
}

function srgbToLin(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }
function linToSrgb(v) { return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055); }

export function rgbToLab([r, g, b]) {
  const [rl, gl, bl] = [srgbToLin(r), srgbToLin(g), srgbToLin(b)];
  let x = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
  let y = 0.2126729 * rl + 0.7151522 * gl + 0.0721750 * bl;
  let z = (0.0193339 * rl + 0.1191920 * gl + 0.9503041 * bl) / 1.08883;
  const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function chromaOf(lab) { return Math.hypot(lab[1], lab[2]); }

// CIEDE2000
export function deltaE2000(lab1, lab2) {
  const [L1, a1, b1] = lab1, [L2, a2, b2] = lab2;
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2);
  const Cb = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = a1 * (1 + G), a2p = a2 * (1 + G);
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const h1p = (Math.atan2(b1, a1p) * 180 / Math.PI + 360) % 360;
  const h2p = (Math.atan2(b2, a2p) * 180 / Math.PI + 360) % 360;
  const dLp = L2 - L1, dCp = C2p - C1p;
  let dhp;
  if (C1p * C2p === 0) dhp = 0;
  else if (Math.abs(h2p - h1p) <= 180) dhp = h2p - h1p;
  else dhp = h2p - h1p > 180 ? h2p - h1p - 360 : h2p - h1p + 360;
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin(dhp * Math.PI / 360);
  const Lbp = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2;
  let hbp;
  if (C1p * C2p === 0) hbp = h1p + h2p;
  else if (Math.abs(h1p - h2p) <= 180) hbp = (h1p + h2p) / 2;
  else hbp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
  const T = 1 - 0.17 * Math.cos((hbp - 30) * Math.PI / 180) + 0.24 * Math.cos(2 * hbp * Math.PI / 180)
          + 0.32 * Math.cos((3 * hbp + 6) * Math.PI / 180) - 0.20 * Math.cos((4 * hbp - 63) * Math.PI / 180);
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const RC = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const SL = 1 + 0.015 * (Lbp - 50) ** 2 / Math.sqrt(20 + (Lbp - 50) ** 2);
  const SC = 1 + 0.045 * Cbp;
  const SH = 1 + 0.015 * Cbp * T;
  const RT = -Math.sin(2 * dTheta * Math.PI / 180) * RC;
  return Math.sqrt((dLp / SL) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2 + RT * (dCp / SC) * (dHp / SH));
}

// ---------- named colours ----------

let names = null;   // [{name, hex, lab}]

export async function loadNames() {
  if (names) return;
  const r = await fetch('data/colornames.json');
  const obj = await r.json();
  names = Object.entries(obj).map(([hex, name]) => {
    const h = '#' + hex.toLowerCase();
    return { name, hex: h, lab: rgbToLab(hexToRgb(h)) };
  });
}

export function nearestName(hex) {
  if (!names) return null;
  const lab = rgbToLab(hexToRgb(hex));
  let best = null, bd = 1e9;
  for (const n of names) {
    const d = deltaE2000(lab, n.lab);
    if (d < bd) { bd = d; best = n; }
  }
  return { ...best, dE: bd };
}

// ---------- paints ----------

let paints = null;      // flat [{brand, series, code, name, hex, lab}]
let mixers = null;      // subset used for recipes
let paintsNote = '';

const GENERIC_MIXERS = [
  ['Titanium White', '#f6f4ef'], ['Carbon Black', '#25262a'],
  ['Primary Yellow', '#f4d10e'], ['Yellow Ochre', '#c8912f'],
  ['Naphthol Red', '#c8342c'], ['Quinacridone Magenta', '#8e2f57'],
  ['Ultramarine', '#2b3c8f'], ['Primary Cyan', '#0073af'],
  ['Phthalo Green', '#005e51'], ['Burnt Sienna', '#7a4429'], ['Burnt Umber', '#4e3a2c'],
];

export async function loadPaints() {
  if (paints) return;
  try {
    const r = await fetch('data/paints.json');
    if (!r.ok) throw new Error('no paints.json');
    const data = await r.json();
    paints = [];
    for (const range of data.ranges) {
      for (const c of range.colors) {
        paints.push({
          brand: range.brand, series: range.series || '',
          code: c.code || '', name: c.name, hex: c.hex.toLowerCase(),
          lab: rgbToLab(hexToRgb(c.hex)),
        });
      }
    }
    const mixKeys = new Set((data.mixers || []).map(m => `${m.brand}|${m.code}`));
    mixers = paints.filter(p => mixKeys.has(`${p.brand}|${p.code}`));
    paintsNote = data.note || '';
  } catch {
    paints = [];
  }
  if (!mixers || mixers.length < 6) {
    mixers = GENERIC_MIXERS.map(([name, hex]) => ({
      brand: 'Mixing base', series: '', code: '', name, hex, lab: rgbToLab(hexToRgb(hex)),
    }));
  }
}

export function paintsLoaded() { return paints && paints.length > 0; }
export function getPaintsNote() { return paintsNote; }

export function nearestPaints(hex, n = 4) {
  if (!paints || !paints.length) return [];
  const lab = rgbToLab(hexToRgb(hex));
  return paints
    .map(p => ({ ...p, dE: deltaE2000(lab, p.lab) }))
    .sort((a, b) => a.dE - b.dE)
    .slice(0, n);
}

// ---------- mixing (single-constant Kubelka-Munk per linear channel) ----------

const EPS = 0.004;
function toKS(hex) {
  return hexToRgb(hex).map(v => {
    const R = Math.min(1 - EPS, Math.max(EPS, srgbToLin(v)));
    return (1 - R) ** 2 / (2 * R);
  });
}
function ksToRgb(ks) {
  return ks.map(k => {
    const R = 1 + k - Math.sqrt(k * k + 2 * k);
    return linToSrgb(Math.min(1, Math.max(0, R)));
  });
}

function mixKS(comps, weights) {
  const out = [0, 0, 0];
  for (let i = 0; i < comps.length; i++)
    for (let c = 0; c < 3; c++) out[c] += weights[i] * comps[i][c];
  return out;
}

/**
 * Find acrylic mixing recipes for a target colour from the mixer base set.
 * Returns up to 3 recipes: {parts: [{paint, w}], hex, dE}
 */
export function solveRecipes(targetHex) {
  if (!mixers || !mixers.length) return [];
  const target = rgbToLab(hexToRgb(targetHex));
  const ks = mixers.map(m => toKS(m.hex));
  const results = [];

  const evalMix = (idx, w) => {
    const rgb = ksToRgb(mixKS(idx.map(i => ks[i]), w));
    return { dE: deltaE2000(target, rgbToLab(rgb)), hex: rgbToHex(rgb) };
  };

  // tiny fractions of dark pigment tint hugely in K/S space, so weight grids are log-spaced
  const LV = [0.004, 0.008, 0.015, 0.03, 0.06, 0.1, 0.16, 0.25, 0.38, 0.55, 0.75, 0.9];

  // singles
  for (let i = 0; i < mixers.length; i++) {
    const { dE, hex } = evalMix([i], [1]);
    results.push({ idx: [i], w: [1], dE, hex, score: dE });
  }
  // pairs
  for (let i = 0; i < mixers.length; i++) {
    for (let j = i + 1; j < mixers.length; j++) {
      for (const a of LV) {
        const { dE, hex } = evalMix([i, j], [a, 1 - a]);
        results.push({ idx: [i, j], w: [a, 1 - a], dE, hex, score: dE + 0.5 });
        const { dE: dE2, hex: hex2 } = evalMix([i, j], [1 - a, a]);
        results.push({ idx: [i, j], w: [1 - a, a], dE: dE2, hex: hex2, score: dE2 + 0.5 });
      }
    }
  }
  // triples (log-spaced simplex)
  for (let i = 0; i < mixers.length; i++) {
    for (let j = i + 1; j < mixers.length; j++) {
      for (let k = j + 1; k < mixers.length; k++) {
        for (const a of LV) {
          for (const b of LV) {
            if (a + b > 0.99) continue;
            const { dE, hex } = evalMix([i, j, k], [a, b, 1 - a - b]);
            results.push({ idx: [i, j, k], w: [a, b, 1 - a - b], dE, hex, score: dE + 1.2 });
          }
        }
      }
    }
  }

  results.sort((a, b) => a.score - b.score);

  // take the most promising unique component sets, refine each, THEN rank
  const seen = new Set();
  const candidates = [];
  for (const r of results) {
    const key = r.idx.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(r);
    if (candidates.length >= 10) break;
  }

  const refined = [];
  for (const r of candidates) {
    let best = r;
    if (r.idx.length > 1) {
      for (let pass = 0; pass < 60; pass++) {
        let improved = false;
        for (let i = 0; i < best.idx.length; i++) {
          for (const f of [1.25, 0.8, 1.06, 0.94]) {
            const w = [...best.w];
            w[i] = Math.min(0.995, Math.max(0.002, w[i] * f));
            const s = w.reduce((x, y) => x + y, 0);
            const wn = w.map(x => x / s);
            const { dE, hex } = evalMix(best.idx, wn);
            if (dE < best.dE - 0.005) { best = { ...best, w: wn, dE, hex }; improved = true; }
          }
        }
        if (!improved) break;
      }
    }
    // drop components that refined away to nothing, renormalise
    // (threshold sits below the refine floor — a 0.3% tint IS the recipe near white)
    const kept = best.idx.map((mi, i) => [mi, best.w[i]]).filter(([, w]) => w >= 0.0025);
    const s = kept.reduce((x, [, w]) => x + w, 0);
    const idx = kept.map(([mi]) => mi);
    const w = kept.map(([, wi]) => wi / s);
    const { dE, hex } = evalMix(idx, w);
    refined.push({ idx, w, dE, hex });
  }

  // rank refined recipes: accuracy first, small tiebreak toward fewer tubes; dedupe pruned sets
  refined.sort((a, b) => (a.dE + 0.35 * a.idx.length) - (b.dE + 0.35 * b.idx.length));
  const out = [];
  const outSeen = new Set();
  for (const r of refined) {
    const key = r.idx.join(',');
    if (outSeen.has(key)) continue;
    if (r.dE > 8) continue;
    if (r.idx.length === 1 && r.dE > 4) continue;
    outSeen.add(key);
    out.push({
      parts: r.idx.map((mi, i) => ({ paint: mixers[mi], w: r.w[i] })).sort((a, b) => b.w - a.w),
      hex: r.hex, dE: r.dE,
    });
    if (out.length >= 3) break;
  }
  // a clearly-worse runner-up is noise, not an alternative
  if (out.length > 1 && out[1].dE > Math.max(4, out[0].dE * 2)) out.length = 1;
  return out;
}

// ---------- palette extraction variants ----------

const paletteCache = new Map();   // cacheKey -> {dominant, vivid, muted, accents}

export function extractPalettes(imgEl, cacheKey) {
  if (paletteCache.has(cacheKey)) return paletteCache.get(cacheKey);
  const cv = document.createElement('canvas');
  const w = 160;
  const h = Math.max(1, Math.round(w * (imgEl.naturalHeight || imgEl.height) / (imgEl.naturalWidth || imgEl.width)));
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(imgEl, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;

  const samples = [];
  const step = Math.max(1, Math.floor((w * h) / 6000));
  for (let i = 0; i < w * h; i += step) {
    samples.push(rgbToLab([px[i * 4], px[i * 4 + 1], px[i * 4 + 2]]));
  }

  // k-means k=10 in Lab (seeded deterministically)
  const K = 10;
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  let centers = Array.from({ length: K }, () => samples[(rnd() * samples.length) | 0].slice());
  const assign = new Array(samples.length).fill(0);
  for (let iter = 0; iter < 14; iter++) {
    for (let s = 0; s < samples.length; s++) {
      let bd = 1e9, bi = 0;
      for (let c = 0; c < K; c++) {
        const d = (samples[s][0] - centers[c][0]) ** 2 + (samples[s][1] - centers[c][1]) ** 2 + (samples[s][2] - centers[c][2]) ** 2;
        if (d < bd) { bd = d; bi = c; }
      }
      assign[s] = bi;
    }
    const sums = Array.from({ length: K }, () => [0, 0, 0, 0]);
    for (let s = 0; s < samples.length; s++) {
      const a = sums[assign[s]];
      a[0] += samples[s][0]; a[1] += samples[s][1]; a[2] += samples[s][2]; a[3]++;
    }
    for (let c = 0; c < K; c++) if (sums[c][3]) centers[c] = [sums[c][0] / sums[c][3], sums[c][1] / sums[c][3], sums[c][2] / sums[c][3]];
  }

  const clusters = centers.map((lab, c) => {
    const share = assign.filter(a => a === c).length / samples.length;
    return { lab, share, chroma: chromaOf(lab), hex: labToHexApprox(lab) };
  }).filter(c => c.share > 0.005);

  const bySharenD = [...clusters].sort((a, b) => b.share - a.share);
  const views = {
    dominant: bySharenD.slice(0, 6),
    vivid: [...clusters].sort((a, b) => (b.chroma * b.share ** 0.25) - (a.chroma * a.share ** 0.25))
      .filter(c => c.chroma > 8).slice(0, 6),
    muted: [...clusters].filter(c => c.chroma <= 18)
      .sort((a, b) => b.share - a.share).slice(0, 6),
    accents: [...clusters].filter(c => c.share < 0.12 && c.chroma > 14)
      .sort((a, b) => b.chroma - a.chroma).slice(0, 6),
  };
  const out = {};
  for (const [k, v] of Object.entries(views)) out[k] = v.map(c => [c.hex, c.share]);
  paletteCache.set(cacheKey, out);
  return out;
}

function labToHexApprox([L, a, b]) {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const finv = f => { const f3 = f ** 3; return f3 > 0.008856 ? f3 : (f - 16 / 116) / 7.787; };
  const x = finv(fx) * 0.95047, y = finv(fy), z = finv(fz) * 1.08883;
  const rl = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const gl = -0.9692660 * x + 1.8760108 * y + 0.0415560 * z;
  const bl = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  return rgbToHex([linToSrgb(Math.max(0, Math.min(1, rl))), linToSrgb(Math.max(0, Math.min(1, gl))), linToSrgb(Math.max(0, Math.min(1, bl)))]);
}
