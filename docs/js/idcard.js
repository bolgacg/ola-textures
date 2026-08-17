// The colour identity card: name it, match it to real paint, mix it.

import { hexToRgb, nearestName, nearestPaints, solveRecipes, paintsLoaded } from './color.js';
import { store } from './store.js';
import { toast, relLuma } from './ui.js';

let card = null;

export function closeIdCard() {
  if (card) { card.remove(); card = null; }
}
export function idCardOpen() { return !!card; }

function badge(dE) {
  if (dE <= 2) return ['spot on', 'good'];
  if (dE <= 5) return ['close', 'ok'];
  return ['nearest', 'far'];
}

/**
 * @param hex     '#rrggbb'
 * @param opts    {src: 'OT-07'|null, ts: number|null (archive entry), onArchiveChange: fn}
 */
export function openIdCard(hex, opts = {}) {
  closeIdCard();
  const [r, g, b] = hexToRgb(hex);
  const name = nearestName(hex);
  const ink = relLuma(hex) > 0.35 ? '#141210' : '#f2ede5';

  card = document.createElement('div');
  card.className = 'idcard-wrap';
  card.innerHTML = `
    <div class="idcard-backdrop"></div>
    <div class="idcard" role="dialog" aria-label="colour identity">
      <div class="idcard-hero" style="background:${hex};color:${ink}">
        <div class="idcard-name">${name ? name.name : ''}</div>
        <button class="idcard-hex mono" title="copy">${hex}</button>
        <div class="idcard-rgb mono">R ${r} · G ${g} · B ${b}${opts.src ? ` · from ${opts.src}` : ''}</div>
      </div>
      <div class="idcard-body">
        <div class="idcard-sec" id="idc-paints"><span class="label">IN THE SHOP</span><div class="idc-list"></div></div>
        <div class="idcard-sec" id="idc-mix"><span class="label">MIX IT</span><div class="idc-list"><p class="tool-note">mixing…</p></div></div>
      </div>
      <div class="idcard-foot">
        <button class="text-btn" id="idc-save"></button>
        <button class="text-btn" id="idc-copy">Copy hex</button>
        <button class="text-btn" id="idc-close">Close</button>
      </div>
    </div>`;
  document.body.appendChild(card);

  card.querySelector('.idcard-backdrop').addEventListener('click', closeIdCard);
  card.querySelector('#idc-close').addEventListener('click', closeIdCard);
  const copy = () => { navigator.clipboard.writeText(hex); toast(`${hex} copied`); };
  card.querySelector('#idc-copy').addEventListener('click', copy);
  card.querySelector('.idcard-hex').addEventListener('click', copy);

  // save / remove
  const saveBtn = card.querySelector('#idc-save');
  const inArchive = opts.ts != null || store.hasColor(hex, opts.src || null);
  saveBtn.textContent = inArchive ? 'Remove from colours' : 'Keep this colour';
  saveBtn.classList.toggle('accent', !inArchive);
  saveBtn.addEventListener('click', () => {
    if (opts.ts != null) {
      store.removeColor(opts.ts);
      toast('Removed');
      closeIdCard();
    } else if (store.hasColor(hex, opts.src || null)) {
      const entry = store.colors.find(c => c.hex === hex && c.src === (opts.src || null));
      if (entry) store.removeColor(entry.ts);
      toast('Removed');
      closeIdCard();
    } else {
      store.addColor(hex, opts.src || null);
      toast('Kept — see the Colours page');
      closeIdCard();
    }
    opts.onArchiveChange && opts.onArchiveChange();
  });

  // paints
  const paintsEl = card.querySelector('#idc-paints .idc-list');
  if (paintsLoaded()) {
    for (const p of nearestPaints(hex, 4)) {
      const [label, cls] = badge(p.dE);
      const row = document.createElement('div');
      row.className = 'idc-row';
      row.innerHTML = `<span class="sw" style="background:${p.hex}"></span>
        <span class="idc-main">${p.name}<small>${p.brand}${p.series ? ' ' + p.series : ''}${p.code ? ' · ' + p.code : ''}</small></span>
        <span class="de ${cls}">${label} · ΔE ${p.dE.toFixed(1)}</span>`;
      paintsEl.appendChild(row);
    }
  } else {
    paintsEl.innerHTML = '<p class="tool-note">No paint library loaded.</p>';
  }

  // recipes — let the card paint first, then solve
  setTimeout(() => {
    if (!card) return;
    const mixEl = card.querySelector('#idc-mix .idc-list');
    const recipes = solveRecipes(hex);
    mixEl.textContent = '';
    if (!recipes.length) {
      mixEl.innerHTML = '<p class="tool-note">This one refuses a simple mix — it wants layering, glazing, or a specialty pigment.</p>';
      return;
    }
    for (const rec of recipes.slice(0, 2)) {
      const wrap = document.createElement('div');
      wrap.className = 'idc-recipe';
      const bar = rec.parts.map(p =>
        `<i style="flex:${Math.round(p.w * 100)};background:${p.paint.hex}" title="${p.paint.name}"></i>`).join('');
      const pct = w => w < 0.01 ? '<1' : Math.round(w * 100);
      const partsTxt = rec.parts.map(p =>
        `<span class="idc-part"><span class="sw" style="background:${p.paint.hex}"></span>${pct(p.w)}% ${p.paint.code ? p.paint.code + ' ' : ''}${p.paint.name}</span>`).join('');
      wrap.innerHTML = `
        <div class="idc-bar">${bar}<i class="result" style="background:${rec.hex}" title="the mix"></i></div>
        <div class="idc-parts">${partsTxt}<span class="de ${badge(rec.dE)[1]}">ΔE ${rec.dE.toFixed(1)}</span></div>`;
      mixEl.appendChild(wrap);
    }
    const note = document.createElement('p');
    note.className = 'tool-note';
    note.textContent = 'Approximate — screens and real pigment disagree; treat as a starting point.';
    mixEl.appendChild(note);
  }, 30);
}
