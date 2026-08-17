// Remix engines.
// dream(): FFT phase scramble — keeps the photo's colour-frequency fingerprint,
// throws away the layout, and returns a texture that never existed.

const N = 512;

// iterative in-place radix-2 complex FFT
function fft1d(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inverse ? 2 : -2) * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1, cwi = 0;
      for (let j = 0; j < len / 2; j++) {
        const ar = re[i + j], ai = im[i + j];
        const br = re[i + j + len / 2] * cwr - im[i + j + len / 2] * cwi;
        const bi = re[i + j + len / 2] * cwi + im[i + j + len / 2] * cwr;
        re[i + j] = ar + br; im[i + j] = ai + bi;
        re[i + j + len / 2] = ar - br; im[i + j + len / 2] = ai - bi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr; cwr = nwr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

function fft2d(re, im, inverse) {
  const row_r = new Float64Array(N), row_i = new Float64Array(N);
  for (let y = 0; y < N; y++) {
    const o = y * N;
    for (let x = 0; x < N; x++) { row_r[x] = re[o + x]; row_i[x] = im[o + x]; }
    fft1d(row_r, row_i, inverse);
    for (let x = 0; x < N; x++) { re[o + x] = row_r[x]; im[o + x] = row_i[x]; }
  }
  for (let x = 0; x < N; x++) {
    for (let y = 0; y < N; y++) { row_r[y] = re[y * N + x]; row_i[y] = im[y * N + x]; }
    fft1d(row_r, row_i, inverse);
    for (let y = 0; y < N; y++) { re[y * N + x] = row_r[y]; im[y * N + x] = row_i[y]; }
  }
}

/**
 * @param img   source image element (any size)
 * @param wild  0..1 — how far the phase wanders from the original
 * @param seed  integer, same seed = same dream
 * @returns ImageData (512x512)
 */
export function dream(img, wild, seed = 1) {
  const cv = document.createElement('canvas');
  cv.width = N; cv.height = N;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  // center-crop square then scale to N
  const s = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
  const sx = ((img.naturalWidth || img.width) - s) / 2;
  const sy = ((img.naturalHeight || img.height) - s) / 2;
  ctx.drawImage(img, sx, sy, s, s, 0, 0, N, N);
  const src = ctx.getImageData(0, 0, N, N);
  const out = ctx.createImageData(N, N);

  // seeded rng (mulberry32)
  let t0 = seed >>> 0;
  const rand = () => {
    t0 |= 0; t0 = (t0 + 0x6D2B79F5) | 0;
    let r = Math.imul(t0 ^ (t0 >>> 15), 1 | t0);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };

  // one shared random-phase noise field keeps the channels aligned (colours stay
  // coherent instead of splitting into fringes)
  const noiseRe = new Float64Array(N * N), noiseIm = new Float64Array(N * N);
  for (let i = 0; i < N * N; i++) noiseRe[i] = rand() - 0.5;
  fft2d(noiseRe, noiseIm, false);

  const re = new Float64Array(N * N), im = new Float64Array(N * N);
  for (let ch = 0; ch < 3; ch++) {
    for (let i = 0; i < N * N; i++) { re[i] = src.data[i * 4 + ch] / 255; im[i] = 0; }
    fft2d(re, im, false);
    for (let i = 0; i < N * N; i++) {
      const mag = Math.hypot(re[i], im[i]);
      if (mag < 1e-12) continue;
      const np = Math.hypot(noiseRe[i], noiseIm[i]) || 1;
      // slerp-ish between original phase and noise phase on the unit circle
      let ur = re[i] / mag * (1 - wild) + (noiseRe[i] / np) * wild;
      let ui = im[i] / mag * (1 - wild) + (noiseIm[i] / np) * wild;
      const un = Math.hypot(ur, ui) || 1;
      re[i] = mag * ur / un; im[i] = mag * ui / un;
    }
    // keep DC untouched so overall colour survives
    fft2d(re, im, true);
    // robust normalize: clip to 1..99 percentile
    const vals = Float64Array.from(re);
    vals.sort();
    const lo = vals[Math.floor(N * N * 0.01)], hi = vals[Math.floor(N * N * 0.99)];
    const span = Math.max(hi - lo, 1e-6);
    for (let i = 0; i < N * N; i++) {
      out.data[i * 4 + ch] = Math.max(0, Math.min(255, ((re[i] - lo) / span) * 255));
    }
  }
  for (let i = 0; i < N * N; i++) out.data[i * 4 + 3] = 255;
  return out;
}

/** Random crop window (uv rect) with a photographic aspect. */
export function rouletteCrop(imgAspect, rand = Math.random) {
  const aspects = [1, 1, 4 / 5, 5 / 4, 16 / 9, 3 / 4];
  const target = aspects[Math.floor(rand() * aspects.length)];
  const scale = 0.16 + rand() * 0.3;              // 16%..46% of the frame
  let w = scale, h = scale * imgAspect / target;
  if (h > 0.9) { h = 0.9; w = h * target / imgAspect; }
  const x = rand() * (1 - w);
  const y = rand() * (1 - h);
  return [x, y, w, h];
}
