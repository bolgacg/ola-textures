// Focus view: the lightbox stage, the tool rail, similar strip, export.

import { fetchBitmap, fetchImageURL } from './crypto.js';
import { Renderer, DEFAULTS } from './gl.js';
import { dream, rouletteCrop } from './remix.js';
import { store } from './store.js';
import { toast, hexToRgb01, rgb01ToHex, dyeInterface, resetInterfaceDye } from './ui.js';
import { extractPalettes, rgbToHex } from './color.js';
import { openIdCard, closeIdCard, idCardOpen } from './idcard.js';

const ICONS = {
  light: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5 5l2.1 2.1M16.9 16.9L19 19M19 5l-2.1 2.1M7.1 16.9L5 19"/></svg>',
  color: '<svg viewBox="0 0 24 24"><path d="M12 3.5s6 6.6 6 10.7a6 6 0 0 1-12 0C6 10.1 12 3.5 12 3.5z"/></svg>',
  mono: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17M12 3.5a8.5 8.5 0 0 1 0 17" fill="currentColor" stroke="none" opacity=".35"/></svg>',
  channels: '<svg viewBox="0 0 24 24"><circle cx="9" cy="9" r="5.2"/><circle cx="15" cy="9" r="5.2"/><circle cx="12" cy="14.5" r="5.2"/></svg>',
  structure: '<svg viewBox="0 0 24 24"><path d="M4 9c3-4 5 4 8 0s5 4 8 0M4 15c3-4 5 4 8 0s5 4 8 0"/></svg>',
  remix: '<svg viewBox="0 0 24 24"><path d="M4 7h4l8 10h4m0 0l-2.5-2.5M20 17l-2.5 2.5M4 17h4l2-2.5M13.5 9.5L16 7h4m0 0l-2.5-2.5M20 7l-2.5 2.5"/></svg>',
  palette: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/></svg>',
};

const TABS = [
  { id: 'light', label: 'Light', studio: false },
  { id: 'color', label: 'Colour', studio: false },
  { id: 'mono', label: 'Mono', studio: false },
  { id: 'palette', label: 'Palette', studio: false },
  { id: 'channels', label: 'Channels', studio: true },
  { id: 'structure', label: 'Surface', studio: true },
  { id: 'remix', label: 'Remix', studio: true },
];

const LIGHT_PRESETS = {
  'As found': {},
  'Pop': { exposure: 0.12, contrast: 0.22, vibrance: 0.4, sharpen: 0.25 },
  'Punch': { contrast: 0.45, saturation: 0.2, gamma: 0.92, sharpen: 0.45 },
  'Soft': { contrast: -0.18, fade: 0.18, saturation: -0.08 },
  'Dusty': { fade: 0.3, temp: 0.14, saturation: -0.22, contrast: -0.06 },
};

const DUO_PRESETS = {
  'Blueprint': ['#0c1e3d', '#dfe8f2'],
  'Sepia': ['#241408', '#e8d6ae'],
  'Silver': ['#101114', '#e6e6e2'],
  'Verdigris': ['#0d2b26', '#cfe3c8'],
  'Blood': ['#2b0705', '#e8b79b'],
};

const MONO_PRESETS = {
  'Neutral': { colorMode: 1, monoStyle: 0, mixW: [0.2126, 0.7152, 0.0722] },
  'Deep': { colorMode: 1, monoStyle: 0, mixW: [0.75, 0.2, 0.05], contrastAdd: 0.15 },
  'Airy': { colorMode: 1, monoStyle: 0, mixW: [0.1, 0.3, 0.6] },
  'Ink': { colorMode: 1, monoStyle: 1, thresh: 0.5 },
  'Plate': { colorMode: 1, monoStyle: 0, posterize: 4 },
};

const REBASE_TARGETS = { Rust: 25, Red: 5, Gold: 48, Moss: 105, Sea: 195, Sky: 215, Violet: 275, Rose: 330 };

export class Focus {
  constructor(manifest, getOrder) {
    this.images = manifest.images;
    this.byId = new Map(this.images.map(i => [i.id, i]));
    this.getOrder = getOrder;             // () => ordered id list from the wall
    this.el = document.getElementById('focus');
    this.canvas = document.getElementById('gl-canvas');
    this.renderer = null;
    this.current = null;                  // image record
    this.base = null;                     // HTMLImageElement (photo) currently on stage
    this.dreamData = null;                // ImageData when dreaming
    this.dreamSeed = 1;
    this.partnerId = null;
    this.edits = new Map();               // id -> params (kept while browsing)
    this.imgCache = new Map();            // id -> HTMLImageElement (LRU, max 4)
    this.params = { ...DEFAULTS };
    this.activeTab = 'light';
    this.holdOriginal = false;
    this.stageReady = false;
    this.dropperOn = false;
    this.onStarChange = null;             // set by main.js
    this.bindChrome();
    this.bindDropper();
  }

  // ---------- lifecycle ----------

  async open(id) {
    const img = this.byId.get(id);
    if (!img) return;
    this.current = img;
    this.el.hidden = false;
    document.body.style.overflow = 'hidden';
    dyeInterface(img.palette);

    if (!this.renderer) this.renderer = new Renderer(this.canvas);
    this.params = this.edits.get(id) || { ...DEFAULTS, mixW: [...DEFAULTS.mixW], duoA: [...DEFAULTS.duoA], duoB: [...DEFAULTS.duoB], duoM: [...DEFAULTS.duoM], crop: [...DEFAULTS.crop] };
    this.edits.set(id, this.params);
    this.dreamData = null;
    this.partnerId = null;
    if (this.params.blendMode) { this.params.blendMode = 0; }   // partners don't survive navigation

    document.getElementById('specimen-id').textContent = `OT-${String(img.num).padStart(2, '0')}`;
    document.getElementById('specimen-dims').textContent = `${img.w} × ${img.h}`;
    this.renderPaletteStrip(img);
    this.updateStar();
    this.buildTabs();
    this.showTab(this.activeTab);
    this.renderSimilar();

    this.stageReady = false;
    document.getElementById('export-btn').disabled = true;
    this.hint('developing…');
    this.base = await this.loadImage(id);
    if (this.current !== img) return;     // user moved on while decoding
    this.renderer.setImage(this.base);
    this.draw();
    this.stageReady = true;
    document.getElementById('export-btn').disabled = false;
    this.hint(null);
    this.preloadNeighbors(id);
  }

  close() {
    closeIdCard();
    this.setDropper(false);
    this.el.hidden = true;
    document.body.style.overflow = '';
    resetInterfaceDye();
    this.current = null;
  }

  async loadImage(id) {
    if (this.imgCache.has(id)) {
      const v = this.imgCache.get(id);
      this.imgCache.delete(id); this.imgCache.set(id, v);   // refresh LRU
      return v;
    }
    const img = await fetchBitmap(`data/${id}_d.enc`);
    this.imgCache.set(id, img);
    while (this.imgCache.size > 4) {
      const oldest = this.imgCache.keys().next().value;
      this.imgCache.delete(oldest);
    }
    return img;
  }

  preloadNeighbors(id) {
    const order = this.getOrder();
    const i = order.indexOf(id);
    if (i < 0) return;
    const next = order[(i + 1) % order.length];
    if (next && !this.imgCache.has(next)) this.loadImage(next).catch(() => {});
  }

  nav(dir) {
    const order = this.getOrder();
    if (!order.length || !this.current) return;
    let i = order.indexOf(this.current.id);
    if (i < 0) i = 0;
    const id = order[(i + dir + order.length) % order.length];
    this.open(id);
  }

  hint(msg) {
    const el = document.getElementById('stage-hint');
    if (!msg) { el.hidden = true; return; }
    el.textContent = msg;
    el.hidden = false;
  }

  draw() {
    if (!this.renderer || !this.base) return;
    const p = this.holdOriginal
      ? { ...DEFAULTS, crop: [0, 0, 1, 1] }
      : this.params;
    if (this.holdOriginal && this.dreamData) this.renderer.setImage(this.base);
    this.renderer.render(p);
    if (this.holdOriginal === false && this.dreamData) { /* dream already set as texture */ }
  }

  markEdited() { this.draw(); }

  // ---------- chrome ----------

  bindChrome() {
    document.getElementById('focus-close').addEventListener('click', () => this.close());
    document.getElementById('focus-prev').addEventListener('click', () => this.nav(-1));
    document.getElementById('focus-next').addEventListener('click', () => this.nav(1));
    document.getElementById('reset-btn').addEventListener('click', () => {
      this.params = { ...DEFAULTS, mixW: [...DEFAULTS.mixW], duoA: [...DEFAULTS.duoA], duoB: [...DEFAULTS.duoB], duoM: [...DEFAULTS.duoM], crop: [...DEFAULTS.crop] };
      this.edits.set(this.current.id, this.params);
      this.leaveDream(false);
      this.partnerId = null;
      this.showTab(this.activeTab);
      this.draw();
    });
    document.getElementById('export-btn').addEventListener('click', () => this.exportPNG());
    document.getElementById('star-btn').addEventListener('click', () => {
      const on = store.toggleStar(this.current.id);
      this.updateStar();
      toast(on ? 'Starred' : 'Unstarred');
      this.onStarChange && this.onStarChange();
    });
    const compare = document.getElementById('compare-btn');
    const down = (e) => { e.preventDefault(); this.holdOriginal = true; this.draw(); };
    const up = () => {
      if (!this.holdOriginal) return;
      this.holdOriginal = false;
      if (this.dreamData) this.renderer.setImage(this.dreamData, this.dreamData.width, this.dreamData.height);
      this.draw();
    };
    compare.addEventListener('pointerdown', down);
    window.addEventListener('pointerup', up);
    compare.addEventListener('pointerleave', up);

    document.getElementById('sim-toggle').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      store.simBy = b.dataset.sim;
      for (const x of e.currentTarget.querySelectorAll('button')) x.classList.toggle('active', x === b);
      this.renderSimilar();
    });
  }

  updateStar() {
    document.getElementById('star-btn').classList.toggle('on', store.isStarred(this.current.id));
  }

  renderPaletteStrip(img) {
    const strip = document.getElementById('pal-strip');
    strip.textContent = '';
    for (const [hex] of img.palette) {
      const b = document.createElement('button');
      b.style.background = hex;
      b.title = `${hex} — click to identify`;
      b.addEventListener('click', () => this.identify(hex));
      strip.appendChild(b);
    }
  }

  identify(hex) {
    openIdCard(hex, {
      src: this.current ? `OT-${String(this.current.num).padStart(2, '0')}` : null,
      onArchiveChange: () => { if (this.activeTab === 'palette') this.showTab('palette'); },
    });
  }

  // ---------- eyedropper ----------

  bindDropper() {
    const btn = document.getElementById('dropper-btn');
    const modes = document.getElementById('drop-modes');
    const canvas = this.canvas;
    this.readout = document.createElement('div');
    this.readout.className = 'drop-readout';
    this.readout.hidden = true;
    document.body.appendChild(this.readout);

    btn.addEventListener('click', () => this.setDropper(!this.dropperOn));
    modes.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      store.dropMode = +b.dataset.dm;
      this.syncDropModes();
    });

    const radii = [0, 2, 12];
    const sample = (e) => {
      const rect = canvas.getBoundingClientRect();
      const x = (e.clientX - rect.left) * (canvas.width / rect.width);
      const y = (e.clientY - rect.top) * (canvas.height / rect.height);
      const rgb = this.renderer.readRect(x, y, radii[store.dropMode]);
      return rgb ? rgbToHex(rgb) : null;
    };

    canvas.addEventListener('pointermove', (e) => {
      if (!this.dropperOn || !this.stageReady) return;
      const hex = sample(e);
      if (!hex) return;
      this.readout.hidden = false;
      this.readout.style.left = (e.clientX + 16) + 'px';
      this.readout.style.top = (e.clientY + 18) + 'px';
      this.readout.innerHTML = `<span class="sw" style="background:${hex}"></span><span class="mono">${hex}</span>`;
    });
    canvas.addEventListener('pointerleave', () => { this.readout.hidden = true; });
    canvas.addEventListener('click', (e) => {
      if (!this.dropperOn || !this.stageReady) return;
      const hex = sample(e);
      if (hex) this.identify(hex);
    });
  }

  setDropper(on) {
    this.dropperOn = on;
    document.getElementById('dropper-btn').classList.toggle('accent-on', on);
    document.getElementById('drop-modes').hidden = !on;
    this.canvas.classList.toggle('picking', on);
    if (!on && this.readout) this.readout.hidden = true;
    if (on) this.syncDropModes();
  }

  syncDropModes() {
    for (const b of document.querySelectorAll('#drop-modes button'))
      b.classList.toggle('active', +b.dataset.dm === store.dropMode);
  }

  // ---------- similar ----------

  cosine(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

  async renderSimilar() {
    const el = document.getElementById('similar-strip');
    el.textContent = '';
    if (!this.current) return;
    const key = store.simBy === 'structure' ? 'gabor' : 'color';
    const me = this.current;
    const scored = this.images
      .filter(i => i.id !== me.id)
      .map(i => ({ i, s: this.cosine(me[key], i[key]) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 8);
    for (const { i } of scored) {
      const b = document.createElement('button');
      b.className = 'sim-tile';
      b.title = `OT-${String(i.num).padStart(2, '0')}`;
      const im = document.createElement('img');
      im.alt = b.title;
      b.appendChild(im);
      b.addEventListener('click', () => this.open(i.id));
      el.appendChild(b);
      fetchImageURL(`data/${i.id}_t.enc`).then(u => { im.src = u; }).catch(() => {});
    }
  }

  // ---------- rail ----------

  get studio() { return store.mode === 'studio'; }

  buildTabs() {
    const nav = document.getElementById('rail-tabs');
    nav.textContent = '';
    for (const t of TABS) {
      if (t.studio && !this.studio) continue;
      const b = document.createElement('button');
      b.className = 'rail-tab' + (t.id === this.activeTab ? ' active' : '');
      b.innerHTML = `${ICONS[t.id]}<span>${t.label}</span>`;
      b.addEventListener('click', () => this.showTab(t.id));
      b.dataset.tab = t.id;
      nav.appendChild(b);
    }
    if (!nav.querySelector(`[data-tab="${this.activeTab}"]`)) this.activeTab = 'light';
  }

  showTab(id) {
    this.activeTab = id;
    for (const b of document.querySelectorAll('.rail-tab'))
      b.classList.toggle('active', b.dataset.tab === id);
    const body = document.getElementById('rail-body');
    body.textContent = '';
    this['tab_' + id](body);
  }

  // -- widgets --

  group(body, label) {
    const g = document.createElement('div');
    g.className = 'tool-group';
    if (label) g.innerHTML = `<span class="label">${label}</span>`;
    body.appendChild(g);
    return g;
  }

  chipRow(parent, defs) {
    const row = document.createElement('div');
    row.className = 'chip-row';
    for (const d of defs) {
      const b = document.createElement('button');
      b.className = 'p-chip' + (d.active ? ' active' : '');
      b.innerHTML = d.html || d.name;
      b.addEventListener('click', (e) => { d.on(b, e); });
      row.appendChild(b);
    }
    parent.appendChild(row);
    return row;
  }

  slider(parent, label, key, min, max, step, opts = {}) {
    const row = document.createElement('div');
    row.className = 'slider-row';
    const val = opts.get ? opts.get() : this.params[key];
    row.innerHTML = `<label>${label}</label><input type="range" min="${min}" max="${max}" step="${step}" value="${val}"><output>${(+val).toFixed(2)}</output>`;
    const input = row.querySelector('input');
    const out = row.querySelector('output');
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      out.textContent = v.toFixed(2);
      if (opts.set) opts.set(v); else this.params[key] = v;
      this.draw();
    });
    input.addEventListener('dblclick', () => {
      const v = opts.reset ?? DEFAULTS[key] ?? 0;
      input.value = v; input.dispatchEvent(new Event('input'));
    });
    parent.appendChild(row);
    return input;
  }

  seg(parent, options, getIdx, setIdx) {
    const seg = document.createElement('div');
    seg.className = 'seg';
    options.forEach((name, i) => {
      const b = document.createElement('button');
      b.textContent = name;
      if (getIdx() === i) b.classList.add('active');
      b.addEventListener('click', () => {
        setIdx(i);
        for (const [j, x] of [...seg.children].entries()) x.classList.toggle('active', j === i);
        this.draw();
      });
      seg.appendChild(b);
    });
    parent.appendChild(seg);
    return seg;
  }

  note(parent, text) {
    const p = document.createElement('p');
    p.className = 'tool-note';
    p.innerHTML = text;
    parent.appendChild(p);
  }

  wideBtn(parent, html, on) {
    const b = document.createElement('button');
    b.className = 'wide-btn';
    b.innerHTML = html;
    b.addEventListener('click', () => on(b));
    parent.appendChild(b);
    return b;
  }

  // -- tabs --

  tab_light(body) {
    const g1 = this.group(body, 'MOODS');
    this.chipRow(g1, Object.entries(LIGHT_PRESETS).map(([name, ps]) => ({
      name,
      on: () => {
        Object.assign(this.params, { exposure: 0, contrast: 0, saturation: 0, vibrance: 0, fade: 0, sharpen: 0, gamma: 1, temp: 0, tint: 0 }, ps);
        this.showTab('light');
        this.draw();
      },
    })));

    const g2 = this.group(body, 'ADJUST');
    this.slider(g2, 'Exposure', 'exposure', -1.6, 1.6, 0.01);
    this.slider(g2, 'Contrast', 'contrast', -0.8, 0.8, 0.01);
    this.slider(g2, 'Colourfulness', 'vibrance', -1, 1, 0.01);
    this.slider(g2, 'Saturation', 'saturation', -1, 1, 0.01);
    this.slider(g2, 'Warmth', 'temp', -1, 1, 0.01);
    if (this.studio) {
      this.slider(g2, 'Tint', 'tint', -1, 1, 0.01);
      this.slider(g2, 'Gamma', 'gamma', 0.4, 2.2, 0.01);
      this.slider(g2, 'Fade', 'fade', 0, 1, 0.01);
    }

    const looks = store.looks;
    const g3 = this.group(body, 'SAVED LOOKS');
    if (looks.length) {
      this.chipRow(g3, looks.map(l => ({
        html: l.name + (this.studio ? ' <span class="x">×</span>' : ''),
        on: (btn, e) => {
          if (this.studio && e && e.target.classList.contains('x')) {
            store.deleteLook(l.name);
            this.showTab('light');
            toast(`“${l.name}” removed`);
            return;
          }
          Object.assign(this.params, structuredClone(l.params));
          this.showTab('light');
          this.draw();
          toast(`“${l.name}”`);
        },
      })));
    } else {
      this.note(g3, this.studio
        ? 'Shape a look, then keep it here for next time.'
        : 'Looks you save in Studio mode appear here.');
    }
    if (this.studio) {
      this.wideBtn(g3, 'Save this look', (btn) => {
        const wrap = document.createElement('div');
        wrap.innerHTML = `<input type="text" placeholder="name it…" maxlength="24" style="width:100%;background:var(--panel);border:1px solid var(--line);border-radius:6px;color:var(--ink);padding:8px 10px;font-size:13px;margin-bottom:8px">`;
        const input = wrap.firstChild;
        btn.replaceWith(wrap);
        input.focus();
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && input.value.trim()) {
            const { ...copy } = this.params;
            store.saveLook(input.value.trim(), copy);
            toast(`“${input.value.trim()}” saved`);
            this.showTab('light');
          }
          if (e.key === 'Escape') this.showTab('light');
        });
      });
    }
  }

  tab_color(body) {
    const img = this.current;
    const g1 = this.group(body, 'REBASE');
    if (img.hue >= 999) {
      this.note(g1, 'This surface is mostly neutral — rebasing needs a dominant colour to move. Try a duotone instead.');
    } else {
      this.note(g1, 'Keep the surface, move its colour home.');
      this.chipRow(g1, Object.entries(REBASE_TARGETS).map(([name, target]) => ({
        name,
        active: Math.abs(((this.params.hueShift + img.hue) % 360) - target) < 2 && this.params.hueShift !== 0,
        on: () => {
          let d = target - img.hue;
          d = ((d + 540) % 360) - 180;
          this.params.hueShift = Math.round(d);
          this.showTab('color');
          this.draw();
        },
      })).concat([{
        name: 'Home',
        on: () => { this.params.hueShift = 0; this.showTab('color'); this.draw(); },
      }]));
    }
    if (this.studio) this.slider(g1, 'Hue wheel', 'hueShift', -180, 180, 1);

    const g2 = this.group(body, 'DUOTONE');
    const setDuo = (a, b) => {
      this.params.colorMode = 2;
      this.params.duoA = hexToRgb01(a);
      this.params.duoB = hexToRgb01(b);
      this.showTab('color');
      this.draw();
    };
    const palDark = [...img.palette].sort((x, y) => this.lumaHex(x[0]) - this.lumaHex(y[0]));
    this.chipRow(g2, [
      { name: 'Off', active: this.params.colorMode !== 2, on: () => { this.params.colorMode = 0; this.showTab('color'); this.draw(); } },
      { name: 'From its palette', on: () => setDuo(palDark[0][0], palDark[palDark.length - 1][0]) },
      ...Object.entries(DUO_PRESETS).map(([name, [a, b]]) => ({ name, on: () => setDuo(a, b) })),
    ]);
    const sw = document.createElement('div');
    sw.className = 'duo-swatches';
    sw.innerHTML = `<input type="color" value="${rgb01ToHex(this.params.duoA)}" title="shadows">
      <span class="arrow">→</span>
      <input type="color" value="${rgb01ToHex(this.params.duoB)}" title="highlights">`;
    const [ia, ib] = sw.querySelectorAll('input');
    ia.addEventListener('input', () => { this.params.duoA = hexToRgb01(ia.value); this.params.colorMode = 2; this.draw(); });
    ib.addEventListener('input', () => { this.params.duoB = hexToRgb01(ib.value); this.params.colorMode = 2; this.draw(); });
    g2.appendChild(sw);

    const g3 = this.group(body, 'FLIP');
    this.chipRow(g3, [
      { name: 'Invert', active: this.params.invert > 0.5, on: () => { this.params.invert = this.params.invert > 0.5 ? 0 : 1; this.showTab('color'); this.draw(); } },
    ]);
  }

  lumaHex(hex) {
    const [r, g, b] = hexToRgb01(hex);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  tab_mono(body) {
    const g1 = this.group(body, 'BLACK & WHITE');
    this.chipRow(g1, [
      { name: 'Off', active: this.params.colorMode !== 1, on: () => { this.params.colorMode = 0; this.params.posterize = 0; this.showTab('mono'); this.draw(); } },
      ...Object.entries(MONO_PRESETS).map(([name, ps]) => ({
        name,
        on: () => {
          this.params.colorMode = 1;
          this.params.monoStyle = ps.monoStyle;
          this.params.mixW = ps.mixW ? [...ps.mixW] : this.params.mixW;
          if (ps.thresh !== undefined) this.params.thresh = ps.thresh;
          this.params.posterize = ps.posterize || 0;
          if (ps.contrastAdd) this.params.contrast = Math.min(0.8, this.params.contrast + ps.contrastAdd);
          this.showTab('mono');
          this.draw();
        },
      })),
    ]);
    if (this.studio) {
      const g2 = this.group(body, 'CHANNEL MIXER');
      this.note(g2, 'Which colours turn bright in black &amp; white — like shooting through a coloured filter.');
      this.slider(g2, 'Reds', null, 0, 1, 0.01, { get: () => this.params.mixW[0], set: v => { this.params.mixW[0] = v; this.params.colorMode = 1; } });
      this.slider(g2, 'Greens', null, 0, 1, 0.01, { get: () => this.params.mixW[1], set: v => { this.params.mixW[1] = v; this.params.colorMode = 1; } });
      this.slider(g2, 'Blues', null, 0, 1, 0.01, { get: () => this.params.mixW[2], set: v => { this.params.mixW[2] = v; this.params.colorMode = 1; } });
      const g3 = this.group(body, 'INK THRESHOLD');
      this.slider(g3, 'Cutoff', 'thresh', 0.05, 0.95, 0.01, {
        set: v => { this.params.thresh = v; this.params.colorMode = 1; this.params.monoStyle = 1; },
      });
    }
  }

  tab_palette(body) {
    const img = this.current;
    const g = this.group(body, 'THE PALETTE');
    const VIEWS = ['dominant', 'vivid', 'muted', 'accents'];
    this.seg(g, ['Dominant', 'Vivid', 'Muted', 'Accents'],
      () => VIEWS.indexOf(store.palView),
      (i) => { store.palView = VIEWS[i]; this.showTab('palette'); });

    let entries;
    if (store.palView === 'dominant') {
      entries = img.palette;
    } else if (!this.stageReady) {
      this.note(g, 'Still developing — this view arrives with the photograph.');
      return;
    } else {
      entries = extractPalettes(this.base, img.id)[store.palView];
    }
    if (!entries || !entries.length) {
      this.note(g, store.palView === 'accents'
        ? 'No rare sparks in this one — its colours all pull the same way.'
        : 'Nothing qualifies in this surface. Try another view.');
      return;
    }
    this.note(g, 'Click a colour to name it, match it to paint, and mix it.');
    const list = document.createElement('div');
    list.className = 'pal-list';
    for (const [hex, share] of entries) {
      const b = document.createElement('button');
      b.className = 'pal-item';
      b.innerHTML = `<span class="sw" style="background:${hex}"></span><span class="hex">${hex}</span><span class="share">${Math.round(share * 100)}%</span>`;
      b.addEventListener('click', () => this.identify(hex));
      list.appendChild(b);
    }
    g.appendChild(list);
    this.wideBtn(g, 'Keep all in Colours', () => {
      const src = `OT-${String(img.num).padStart(2, '0')}`;
      let added = 0;
      for (const [hex] of entries) if (store.addColor(hex, src)) added++;
      toast(added ? `${added} colour${added === 1 ? '' : 's'} kept` : 'Already all kept');
    });
    this.wideBtn(g, 'Copy all as list', () => {
      navigator.clipboard.writeText(entries.map(([h, s]) => `${h}  ${Math.round(s * 100)}%`).join('\n'));
      toast('Palette copied');
    });
  }

  tab_channels(body) {
    const g = this.group(body, 'ONE CHANNEL AT A TIME');
    this.note(g, 'A photograph is three monochrome images wearing a trenchcoat. See each one alone.');
    this.seg(g, ['Full', 'Red', 'Green', 'Blue'],
      () => this.params.colorMode === 3 ? this.params.channel + 1 : 0,
      (i) => {
        if (i === 0) { this.params.colorMode = 0; }
        else { this.params.colorMode = 3; this.params.channel = i - 1; }
      });
    this.chipRow(g, [{
      name: 'Show in its colour',
      active: this.params.channelTint === 1,
      on: () => { this.params.channelTint = this.params.channelTint ? 0 : 1; this.showTab('channels'); this.draw(); },
    }]);
  }

  tab_structure(body) {
    const g1 = this.group(body, 'RELIEF & LINE');
    this.slider(g1, 'Detail', 'sharpen', 0, 1, 0.01);
    this.slider(g1, 'Edges', 'edge', 0, 1, 0.01);
    this.seg(g1, ['Ink lines', 'Relief'],
      () => this.params.edgeStyle,
      (i) => { this.params.edgeStyle = i; if (this.params.edge === 0) this.params.edge = 0.85; this.showTab('structure'); });

    const g2 = this.group(body, 'REDUCTION');
    this.slider(g2, 'Posterise', 'posterize', 0, 10, 1, { reset: 0 });
    this.slider(g2, 'Halftone', 'halftone', 0, 26, 1, { reset: 0 });
    this.note(g2, 'Posterise flattens the surface into screen-print layers; halftone rebuilds it from dots.');
  }

  tab_remix(body) {
    const g1 = this.group(body, 'REFRAME');
    this.wideBtn(g1, 'Roll a new framing', () => {
      this.params.crop = rouletteCrop(this.base ? (this.base.naturalHeight / this.base.naturalWidth) : 1);
      this.draw();
    });
    this.wideBtn(g1, 'Whole photograph', () => { this.params.crop = [0, 0, 1, 1]; this.draw(); });
    this.chipRow(g1, [{
      name: 'Tile 2×2',
      active: this.params.tileMode === 1,
      on: () => { this.params.tileMode = this.params.tileMode === 1 ? 0 : 1; this.showTab('remix'); this.draw(); },
    }, {
      name: 'Tile 4×4',
      active: this.params.tileMode === 2,
      on: () => { this.params.tileMode = this.params.tileMode === 2 ? 0 : 2; this.showTab('remix'); this.draw(); },
    }]);

    const g2 = this.group(body, 'DREAM');
    this.note(g2, 'Keeps this photo&rsquo;s colours and grain frequencies, forgets the layout — a surface that never existed.');
    this.wideBtn(g2, 'Dream a new texture', async (btn) => {
      btn.disabled = true; btn.textContent = 'dreaming…';
      await new Promise(r => setTimeout(r, 30));   // let the label paint
      this.dreamSeed = (Math.random() * 1e9) | 0;
      this.applyDream();
      btn.disabled = false; btn.textContent = 'Dream again';
    });
    this.slider(g2, 'Wildness', null, 0.2, 1, 0.01, {
      get: () => this.dreamWild ?? 0.85,
      set: v => { this.dreamWild = v; if (this.dreamData) this.applyDream(); },
    });
    if (this.dreamData) this.wideBtn(g2, 'Back to the photograph', () => { this.leaveDream(true); this.showTab('remix'); });

    const g3 = this.group(body, 'MARRY');
    this.note(g3, 'Blend this surface with another from the collection.');
    this.wideBtn(g3, this.partnerId ? 'Try another partner' : 'Marry a random texture', async () => {
      const others = this.images.filter(i => i.id !== this.current.id);
      const pick = others[(Math.random() * others.length) | 0];
      this.partnerId = pick.id;
      const pimg = await this.loadImage(pick.id);
      this.renderer.setPartner(pimg);
      if (this.params.blendMode === 0) this.params.blendMode = 3;
      this.showTab('remix');
      this.draw();
      toast(`Married to OT-${String(pick.num).padStart(2, '0')}`);
    });
    if (this.partnerId) {
      this.seg(g3, ['Multiply', 'Screen', 'Overlay', 'Differ'],
        () => this.params.blendMode - 1,
        (i) => { this.params.blendMode = i + 1; });
      this.slider(g3, 'Balance', 'blendMix', 0, 1, 0.01);
      this.wideBtn(g3, 'Unmarry', () => { this.params.blendMode = 0; this.partnerId = null; this.showTab('remix'); this.draw(); });
    }
  }

  applyDream() {
    if (!this.base) return;
    this.dreamData = dream(this.base, this.dreamWild ?? 0.85, this.dreamSeed);
    this.renderer.setImage(this.dreamData, this.dreamData.width, this.dreamData.height);
    this.params.crop = [0, 0, 1, 1];
    this.draw();
  }

  leaveDream(redraw) {
    this.dreamData = null;
    if (this.base && this.renderer) {
      this.renderer.setImage(this.base);
      if (redraw) this.draw();
    }
  }

  // ---------- export ----------

  exportPNG() {
    if (!this.current) return;
    if (!this.stageReady) { toast('Still developing — one moment'); return; }
    this.draw();
    const num = String(this.current.num).padStart(2, '0');
    this.canvas.toBlob((blob) => {
      if (!blob) { toast('Export failed'); return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `OT-${num}-ola.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast(`OT-${num} exported`);
    }, 'image/png');
  }
}
