# Ola Textures

A private lightbox for a collection of found surfaces — rust, lichen, weathered
wood, peeling paint. Built as a gift for an abstract artist.

**Live site:** the GitHub Pages URL of this repo (`docs/` is the published root).

## What it does

- **The Wall** — the whole collection laid out as justified rows, sortable as a
  colour spectrum, by light, or shuffled; filterable by colour family.
- **Focus view** — click any texture: WebGL develop tools (exposure, contrast,
  warmth, vibrance), colour **rebase** (move a blue surface to rust, red, moss…),
  duotones, black & white with a channel mixer, ink threshold, RGB channel
  isolation, relief/edge extraction, posterise, halftone.
- **Remix (Studio mode)** — random re-framing, mirror tiling, "Dream" (FFT phase
  scramble: a new texture with the same colour-frequency fingerprint as the
  photo), and "Marry" (blend two textures).
- **Similar** — more-like-this by colour or by structure (Lab histograms + Gabor
  filter bank, precomputed at build time).
- **Palette** — four extraction views per texture (Dominant / Vivid / Muted /
  Accents), click any swatch to identify it.
- **Eyedropper** — pick colours straight off the canvas (point, 5×5 blend, or
  25×25 patch average), with a live readout.
- **Colour identity card** — for any picked colour: its nearest *named* colour
  (from the MIT-licensed `color-name-list` "bestof" set), the closest real
  acrylic paints by ΔE2000 (`docs/data/paints.json`), and 1–3 mixing recipes
  computed with single-constant Kubelka-Munk pigment mixing over a base set of
  mixing paints (log-scale weight search + multiplicative refinement).
- **Colours** — an archive of kept colours, each remembering which texture it
  came from.
- **Simple / Studio** toggle, starred favourites, saved looks — all remembered
  per device.
- **Export** — download any state of any texture as PNG at full resolution.

## Privacy model

Every image and the manifest are encrypted with **AES-256-GCM** before they enter
this repo; the key is derived (PBKDF2, 300k iterations) from a passphrase that is
never stored here. GitHub only ever hosts ciphertext. The unencrypted originals
stay on the build machine (`source/`, gitignored). This keeps the collection away
from casual visitors and crawlers; it is comfort-level privacy, not
state-secret-level — anyone told the passphrase can open it.

## Adding new photos

1. Drop new JPEGs into `source/` on the build machine
   (or `rclone copy "gdrive:Ola Textures " source/` to pull the Drive folder).
2. `python3 tools/build_data.py` — reads the passphrase from `tools/.passphrase`
   (gitignored) or `$OLA_PASSPHRASE`, regenerates `docs/data/` (thumbs, display
   images, palettes, similarity features, all encrypted).
3. Commit and push. Done — the site picks up the new manifest.

### The Atlas (map) tab

Photos that came through Messenger have no GPS — Messenger strips all metadata.
If originals are re-sent via Google Drive / Google Photos upload (which keep
EXIF), the pipeline can be extended to read GPS and the Atlas tab will light up.

## Layout

```
docs/          the published site (GitHub Pages root) — static, no build step
  data/        encrypted images + manifest + check.json (KDF params)
  js/          vanilla ES modules: crypto, gallery, focus, gl (WebGL2), remix (FFT)
tools/         build_data.py — resize, palette, features, encrypt
source/        originals (gitignored, never pushed)
book/ photos/  sibling project: printed art books (gitignored, local only)
```
