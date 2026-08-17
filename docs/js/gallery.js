// The Wall — justified rows, spectrum/light/shuffle ordering, family filters.

import { fetchImageURL } from './crypto.js';
import { store } from './store.js';

const FAMILY_COLORS = {
  red: '#c34a3c', rust: '#c96f3a', yellow: '#cfa63b', green: '#7d9455',
  teal: '#5b9490', blue: '#5d84b0', violet: '#8a6fae', pink: '#bd6f96', neutral: '#8d857a',
};

export class Gallery {
  constructor(el, manifest, onOpen) {
    this.el = el;
    this.images = manifest.images;
    this.onOpen = onOpen;
    this.sort = store.sort;
    this.families = new Set();
    this.starredOnly = false;
    this.shuffleSeed = Math.random();
    this.thumbURLs = new Map();
    this._resize = this.debounce(() => this.layout(), 180);
    window.addEventListener('resize', this._resize);
  }

  debounce(fn, ms) {
    let t;
    return () => { clearTimeout(t); t = setTimeout(fn, ms); };
  }

  visible() {
    let list = [...this.images];
    if (this.starredOnly) {
      const stars = new Set(store.stars);
      list = list.filter(i => stars.has(i.id));
    }
    if (this.families.size) {
      list = list.filter(i => i.families.some(f => this.families.has(f)));
    }
    if (this.sort === 'spectrum') {
      list.sort((a, b) => (a.hue - b.hue) || (b.lum - a.lum));
    } else if (this.sort === 'light') {
      list.sort((a, b) => b.lum - a.lum);
    } else {
      // stable per-shuffle ordering
      const r = this.shuffleSeed;
      list.sort((a, b) => this.hash(a.id, r) - this.hash(b.id, r));
    }
    return list;
  }

  hash(id, seed) {
    let h = 2166136261 ^ Math.floor(seed * 1e9);
    for (const c of id) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  familyCounts() {
    const counts = {};
    for (const img of this.images)
      for (const f of img.families) counts[f] = (counts[f] || 0) + 1;
    return counts;
  }

  layout() {
    const list = this.visible();
    this.el.textContent = '';
    if (!list.length) {
      const d = document.createElement('div');
      d.className = 'wall-empty';
      d.innerHTML = this.starredOnly
        ? '<div class="big">Nothing starred yet</div>Tap the star on any texture and it will wait for you here.'
        : '<div class="big">No textures match</div>Clear the colour filters to see the whole wall.';
      this.el.appendChild(d);
      return;
    }
    const cs = getComputedStyle(this.el);
    const W = this.el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 1;
    const gap = 10;
    const targetH = Math.max(190, Math.min(280, W / 4.6));
    let row = [], rowAR = 0;
    const flush = (last) => {
      if (!row.length) return;
      let h = (W - gap * (row.length - 1)) / rowAR;
      if (last && h > targetH * 1.25) h = targetH;
      h = Math.min(h, targetH * 1.6);
      const rowEl = document.createElement('div');
      rowEl.className = 'wall-row';
      for (const img of row) {
        rowEl.appendChild(this.tile(img, Math.floor((img.tw / img.th) * h), Math.floor(h)));
      }
      this.el.appendChild(rowEl);
      row = []; rowAR = 0;
    };
    for (const img of list) {
      row.push(img);
      rowAR += img.tw / img.th;
      if (rowAR * targetH >= W - gap * (row.length - 1)) flush(false);
    }
    flush(true);
    this.hydrate(list);
  }

  tile(img, w, h) {
    const b = document.createElement('button');
    b.className = 'tile loading' + (store.isStarred(img.id) ? ' starred' : '');
    b.style.width = w + 'px';
    b.style.height = h + 'px';
    b.dataset.id = img.id;
    const strip = img.palette.slice(0, 6).map(([c]) => `<i style="background:${c}"></i>`).join('');
    b.innerHTML = `
      <img alt="texture ${img.num}">
      <span class="tag">OT-${String(img.num).padStart(2, '0')}</span>
      <span class="star-flag"><svg viewBox="0 0 24 24"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.7l5.8-.8z"/></svg></span>
      <span class="strip">${strip}</span>`;
    b.addEventListener('click', () => this.onOpen(img.id));
    return b;
  }

  async hydrate(list) {
    // decrypt thumbs with limited concurrency, in display order
    const queue = [...list];
    const workers = Array.from({ length: 4 }, async () => {
      while (queue.length) {
        const img = queue.shift();
        try {
          const url = await fetchImageURL(`data/${img.id}_t.enc`);
          for (const t of this.el.querySelectorAll(`.tile[data-id="${img.id}"]`)) {
            const el = t.querySelector('img');
            el.src = url;
            el.decode().catch(() => {}).finally(() => {
              el.classList.add('on');
              t.classList.remove('loading');
            });
          }
        } catch { /* leave shimmer */ }
      }
    });
    await Promise.all(workers);
  }

  refreshStars() {
    const stars = new Set(store.stars);
    for (const t of this.el.querySelectorAll('.tile'))
      t.classList.toggle('starred', stars.has(t.dataset.id));
    if (this.starredOnly) this.layout();
  }
}
