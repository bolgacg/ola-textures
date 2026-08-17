#!/usr/bin/env python3
"""Ola Textures — data pipeline.

Reads source/*.jpg, produces encrypted thumbs/display images + manifest into docs/data/.
Everything the browser fetches is AES-GCM encrypted with a key derived from the passphrase;
only check.json (KDF params + a tiny known-plaintext probe) is stored in the clear.

Usage:  python3 tools/build_data.py            # incremental-safe, full rebuild each run
        OLA_PASSPHRASE="..." to override the default passphrase.
"""
import base64
import hashlib
import io
import json
import os
import sys
import glob

import numpy as np
from PIL import Image, ImageOps
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "source")
OUT = os.path.join(ROOT, "docs", "data")

def _load_passphrase() -> str:
    """Env var first, then the gitignored tools/.passphrase file, else prompt."""
    p = os.environ.get("OLA_PASSPHRASE")
    if p:
        return p
    pfile = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".passphrase")
    if os.path.exists(pfile):
        return open(pfile).read().strip()
    import getpass
    return getpass.getpass("passphrase: ")

PASSPHRASE = _load_passphrase()
SALT = b"ola-textures-2026"
KDF_ITERS = 300_000
THUMB_EDGE = 640
DISPLAY_EDGE = 2560

rng = np.random.default_rng(7)


def normalize_passphrase(p: str) -> str:
    return " ".join(p.lower().split())


def derive_key(passphrase: str) -> bytes:
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=SALT, iterations=KDF_ITERS)
    return kdf.derive(normalize_passphrase(passphrase).encode("utf-8"))


def encrypt(key: bytes, data: bytes) -> bytes:
    nonce = os.urandom(12)
    return nonce + AESGCM(key).encrypt(nonce, data, None)


# ---------- color math ----------

def srgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    """rgb float [0,1], shape (...,3) -> Lab (D65)."""
    r = np.where(rgb > 0.04045, ((rgb + 0.055) / 1.055) ** 2.4, rgb / 12.92)
    m = np.array([[0.4124564, 0.3575761, 0.1804375],
                  [0.2126729, 0.7151522, 0.0721750],
                  [0.0193339, 0.1191920, 0.9503041]])
    xyz = r @ m.T
    xyz /= np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    L = 116 * f[..., 1] - 16
    a = 500 * (f[..., 0] - f[..., 1])
    b = 200 * (f[..., 1] - f[..., 2])
    return np.stack([L, a, b], axis=-1)


def lab_to_hex(lab_row: np.ndarray) -> str:
    L, a, b = lab_row
    fy = (L + 16) / 116
    fx = fy + a / 500
    fz = fy - b / 200
    def finv(f):
        f3 = f ** 3
        return np.where(f3 > 0.008856, f3, (f - 16 / 116) / 7.787)
    xyz = np.array([finv(fx) * 0.95047, finv(fy), finv(fz) * 1.08883])
    m = np.array([[3.2404542, -1.5371385, -0.4985314],
                  [-0.9692660, 1.8760108, 0.0415560],
                  [0.0556434, -0.2040259, 1.0572252]])
    lin = m @ xyz
    lin = np.clip(lin, 0, 1)
    srgb = np.where(lin > 0.0031308, 1.055 * lin ** (1 / 2.4) - 0.055, 12.92 * lin)
    v = (np.clip(srgb, 0, 1) * 255 + 0.5).astype(int)
    return "#{:02x}{:02x}{:02x}".format(*v)


def kmeans(points: np.ndarray, k: int, iters: int = 30):
    idx = rng.choice(len(points), size=k, replace=False)
    centers = points[idx].copy()
    for _ in range(iters):
        d = ((points[:, None, :] - centers[None, :, :]) ** 2).sum(-1)
        lab = d.argmin(1)
        for j in range(k):
            sel = points[lab == j]
            if len(sel):
                centers[j] = sel.mean(0)
    counts = np.bincount(lab, minlength=k).astype(float)
    order = counts.argsort()[::-1]
    return centers[order], counts[order] / counts.sum()


def palette_of(img: Image.Image, k: int = 6):
    small = img.copy()
    small.thumbnail((200, 200))
    px = np.asarray(small, dtype=np.float64).reshape(-1, 3) / 255.0
    sample = px[rng.choice(len(px), size=min(12000, len(px)), replace=False)]
    lab = srgb_to_lab(sample)
    centers, shares = kmeans(lab, k)
    return [(lab_to_hex(c), float(s)) for c, s in zip(centers, shares)], centers, shares


def color_hist(img: Image.Image) -> np.ndarray:
    small = img.copy()
    small.thumbnail((256, 256))
    px = np.asarray(small, dtype=np.float64).reshape(-1, 3) / 255.0
    lab = srgb_to_lab(px)
    # bin Lab into 4x4x4
    Lq = np.clip((lab[:, 0] / 100 * 4).astype(int), 0, 3)
    aq = np.clip(((lab[:, 1] + 90) / 180 * 4).astype(int), 0, 3)
    bq = np.clip(((lab[:, 2] + 90) / 180 * 4).astype(int), 0, 3)
    h = np.bincount(Lq * 16 + aq * 4 + bq, minlength=64).astype(np.float64)
    h = np.sqrt(h / h.sum())          # Hellinger mapping -> L2-friendly
    return h


def gabor_features(img: Image.Image) -> np.ndarray:
    g = np.asarray(ImageOps.grayscale(img).resize((256, 256)), dtype=np.float64) / 255.0
    g = (g - g.mean()) / (g.std() + 1e-8)
    G = np.fft.fft2(g)
    ys, xs = np.meshgrid(np.fft.fftfreq(256), np.fft.fftfreq(256), indexing="ij")
    feats = []
    for f0 in (0.04, 0.09, 0.18, 0.32):
        for th in np.arange(6) * np.pi / 6:
            u = xs * np.cos(th) + ys * np.sin(th)
            v = -xs * np.sin(th) + ys * np.cos(th)
            sigma_f = f0 * 0.6
            H = np.exp(-((u - f0) ** 2 + v ** 2) / (2 * sigma_f ** 2))
            resp = np.abs(np.fft.ifft2(G * H))
            feats.extend([resp.mean(), resp.std()])
    feats = np.log1p(np.array(feats))
    return feats / (np.linalg.norm(feats) + 1e-8)


FAMILY_ORDER = ["red", "rust", "yellow", "green", "teal", "blue", "violet", "pink", "neutral"]


def hue_family(hex_color: str):
    r, g, b = (int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5))
    mx, mn = max(r, g, b), min(r, g, b)
    L = (mx + mn) / 2
    s = 0 if mx == mn else (mx - mn) / (1 - abs(2 * L - 1) + 1e-9)
    if s < 0.15 or L < 0.08 or L > 0.95:
        return "neutral"
    d = mx - mn
    if mx == r:
        h = ((g - b) / d) % 6
    elif mx == g:
        h = (b - r) / d + 2
    else:
        h = (r - g) / d + 4
    h *= 60
    if h < 15 or h >= 345:
        return "red"
    if h < 48:
        return "rust"
    if h < 72:
        return "yellow"
    if h < 160:
        return "green"
    if h < 200:
        return "teal"
    if h < 255:
        return "blue"
    if h < 300:
        return "violet"
    return "pink"


def dominant_hue_key(palette):
    """Sort key for spectrum ordering: hue of most-dominant saturated swatch, neutrals last."""
    for hexc, share in palette:
        fam = hue_family(hexc)
        if fam != "neutral":
            r, g, b = (int(hexc[i:i + 2], 16) / 255 for i in (1, 3, 5))
            mx, mn = max(r, g, b), min(r, g, b)
            d = mx - mn
            if d == 0:
                continue
            if mx == r:
                h = ((g - b) / d) % 6
            elif mx == g:
                h = (b - r) / d + 2
            else:
                h = (r - g) / d + 4
            return round(h * 60, 1)
    return 999.0


def jpeg_bytes(img: Image.Image, edge: int, quality: int) -> tuple[bytes, int, int]:
    im = img.copy()
    im.thumbnail((edge, edge), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=quality, progressive=True, optimize=True)
    return buf.getvalue(), im.width, im.height


def main():
    files = sorted(glob.glob(os.path.join(SRC, "*.jpg")) + glob.glob(os.path.join(SRC, "*.jpeg"))
                   + glob.glob(os.path.join(SRC, "*.png")))
    if not files:
        sys.exit("no source images found in source/")
    os.makedirs(OUT, exist_ok=True)
    key = derive_key(PASSPHRASE)

    # passphrase probe
    probe = encrypt(key, b"OLA-OK")
    with open(os.path.join(OUT, "check.json"), "w") as f:
        json.dump({
            "kdf": "PBKDF2-SHA256", "iters": KDF_ITERS,
            "salt": base64.b64encode(SALT).decode(),
            "probe": base64.b64encode(probe).decode(),
        }, f)

    images = []
    for path in files:
        raw = open(path, "rb").read()
        iid = hashlib.sha1(raw).hexdigest()[:10]
        img = ImageOps.exif_transpose(Image.open(path)).convert("RGB")

        disp, dw, dh = jpeg_bytes(img, DISPLAY_EDGE, 86)
        thumb, tw, th = jpeg_bytes(img, THUMB_EDGE, 80)
        open(os.path.join(OUT, f"{iid}_d.enc"), "wb").write(encrypt(key, disp))
        open(os.path.join(OUT, f"{iid}_t.enc"), "wb").write(encrypt(key, thumb))

        pal, _, _ = palette_of(img)
        ch = color_hist(img)
        gb = gabor_features(img)
        small = img.copy(); small.thumbnail((64, 64))
        lum = float(np.asarray(ImageOps.grayscale(small)).mean() / 255)
        fams = []
        for hexc, share in pal:
            fam = hue_family(hexc)
            if share > 0.12 and fam not in fams:
                fams.append(fam)
        fams = [f for f in fams if f != "neutral"][:2] or ["neutral"]

        images.append({
            "id": iid,
            "w": dw, "h": dh, "tw": tw, "th": th,
            "palette": [[c, round(s, 3)] for c, s in pal],
            "families": fams,
            "lum": round(lum, 3),
            "hue": dominant_hue_key(pal),
            "color": [round(x, 4) for x in ch.tolist()],
            "gabor": [round(x, 4) for x in gb.tolist()],
        })
        print(f"  {iid}  {dw}x{dh}  {fams}  {os.path.basename(path)[:40]}")

    manifest = {"version": 2, "count": len(images), "images": images}
    mbytes = json.dumps(manifest, separators=(",", ":")).encode()
    open(os.path.join(OUT, "manifest.enc"), "wb").write(encrypt(key, mbytes))

    total = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
    print(f"\n{len(images)} images -> {OUT}  ({total/1e6:.1f} MB total)")


if __name__ == "__main__":
    main()
