// Unlock + decryption. Everything in data/ is AES-GCM ciphertext; the key never
// leaves this browser. check.json holds KDF params and a tiny known-plaintext probe.

const enc = new TextEncoder();
const dec = new TextDecoder();

let key = null;            // CryptoKey (AES-GCM 256)
let checkInfo = null;

export async function loadCheck() {
  const r = await fetch('data/check.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error('collection data missing');
  checkInfo = await r.json();
  return checkInfo;
}

function b64ToBytes(b64) {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}
function bytesToB64(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function normalize(pass) {
  return pass.toLowerCase().trim().split(/\s+/).join(' ');
}

export async function deriveKey(passphrase) {
  const base = await crypto.subtle.importKey('raw', enc.encode(normalize(passphrase)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: b64ToBytes(checkInfo.salt), iterations: checkInfo.iters },
    base, 256);
  return importRaw(new Uint8Array(bits));
}

async function importRaw(rawBytes) {
  return crypto.subtle.importKey('raw', rawBytes, 'AES-GCM', true, ['decrypt']);
}

export async function tryUnlock(candidateKey) {
  try {
    const probe = b64ToBytes(checkInfo.probe);
    const pt = await decryptBytes(probe, candidateKey);
    if (dec.decode(pt) === 'OLA-OK') { key = candidateKey; return true; }
  } catch { /* wrong passphrase */ }
  return false;
}

export async function exportKeyB64() {
  const raw = await crypto.subtle.exportKey('raw', key);
  return bytesToB64(new Uint8Array(raw));
}

export async function importKeyB64(b64) {
  try { return await importRaw(b64ToBytes(b64)); } catch { return null; }
}

async function decryptBytes(buf, k = key) {
  const nonce = buf.slice(0, 12);
  const ct = buf.slice(12);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, k, ct);
  return new Uint8Array(pt);
}

export async function fetchJSON(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`fetch failed: ${path}`);
  const pt = await decryptBytes(new Uint8Array(await r.arrayBuffer()));
  return JSON.parse(dec.decode(pt));
}

const blobURLs = new Map();  // path -> object URL (decrypted once per session)

export async function fetchImageURL(path) {
  if (blobURLs.has(path)) return blobURLs.get(path);
  const r = await fetch(path);
  if (!r.ok) throw new Error(`fetch failed: ${path}`);
  const pt = await decryptBytes(new Uint8Array(await r.arrayBuffer()));
  const url = URL.createObjectURL(new Blob([pt], { type: 'image/jpeg' }));
  blobURLs.set(path, url);
  return url;
}

export async function fetchBitmap(path) {
  const url = await fetchImageURL(path);
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}
