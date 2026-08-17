// tiny shared UI helpers

let toastTimer;
export function toast(msg, ms = 2200) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

export function hexToRgb01(hex) {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
}
export function rgb01ToHex(rgb) {
  return '#' + rgb.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
}

export function relLuma(hex) {
  const [r, g, b] = hexToRgb01(hex).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Set the interface accent from a specimen's palette. */
export function dyeInterface(palette) {
  let pick = palette.find(([hex]) => {
    const [r, g, b] = hexToRgb01(hex);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const L = (mx + mn) / 2;
    const s = mx === mn ? 0 : (mx - mn) / (1 - Math.abs(2 * L - 1) + 1e-9);
    return s > 0.22 && L > 0.14 && L < 0.82;
  }) || palette[0];
  let hex = pick[0];
  // lift very dark accents so they stay visible on the dark ground
  if (relLuma(hex) < 0.06) {
    const rgb = hexToRgb01(hex).map(v => v * 0.5 + 0.28);
    hex = rgb01ToHex(rgb);
  }
  const root = document.documentElement.style;
  root.setProperty('--accent', hex);
  root.setProperty('--accent-ink', relLuma(hex) > 0.35 ? '#141210' : '#f2ede5');
}

export function resetInterfaceDye() {
  const root = document.documentElement.style;
  root.removeProperty('--accent');
  root.removeProperty('--accent-ink');
}

export function hueOfHex(hex) {
  const [r, g, b] = hexToRgb01(hex);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d === 0) return null;
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
