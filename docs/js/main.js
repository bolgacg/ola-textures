// Boot: unlock -> decrypt manifest -> the wall.

import { loadCheck, deriveKey, tryUnlock, exportKeyB64, importKeyB64, fetchJSON } from './crypto.js';
import { store } from './store.js';
import { Gallery } from './gallery.js';
import { Focus } from './focus.js';
import { toast } from './ui.js';

const FAMILY_COLORS = {
  red: '#c34a3c', rust: '#c96f3a', yellow: '#cfa63b', green: '#7d9455',
  teal: '#5b9490', blue: '#5d84b0', violet: '#8a6fae', pink: '#bd6f96', neutral: '#8d857a',
};
const FAMILY_ORDER = ['red', 'rust', 'yellow', 'green', 'teal', 'blue', 'violet', 'pink', 'neutral'];

let gallery = null;
let focus = null;

async function boot() {
  await loadCheck();

  // silent unlock with a remembered key
  const saved = store.savedKey;
  if (saved) {
    const key = await importKeyB64(saved);
    if (key && await tryUnlock(key)) { await enter(false); return; }
    store.savedKey = null;
  }

  const form = document.getElementById('unlock-form');
  const msg = document.getElementById('unlock-msg');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pass = document.getElementById('pass').value;
    if (!pass.trim()) return;
    msg.className = 'unlock-msg';
    msg.textContent = 'developing…';
    document.getElementById('unlock-btn').disabled = true;
    await new Promise(r => setTimeout(r, 30));
    const key = await deriveKey(pass);
    if (await tryUnlock(key)) {
      if (document.getElementById('remember').checked) store.savedKey = await exportKeyB64();
      msg.textContent = '';
      await enter(true);
    } else {
      msg.className = 'unlock-msg err';
      msg.textContent = 'Not quite the words. Try again — he says them all the time.';
      document.getElementById('unlock-btn').disabled = false;
      document.getElementById('pass').select();
    }
  });
  document.getElementById('pass').focus();
}

async function enter(animate) {
  const manifest = await fetchJSON('data/manifest.enc');
  manifest.images.forEach((img, i) => { img.num = i + 1; });

  const unlock = document.getElementById('unlock');
  if (animate) {
    unlock.classList.add('opening');
    setTimeout(() => unlock.remove(), 550);
  } else {
    unlock.remove();
  }
  document.getElementById('app').hidden = false;

  focus = new Focus(manifest, () => gallery.visible().map(i => i.id));
  gallery = new Gallery(document.getElementById('wall'), manifest, (id) => focus.open(id));
  focus.onStarChange = () => gallery.refreshStars();

  buildControls(manifest);
  gallery.layout();
  updateCount(manifest);

  bindTopbar();
  bindKeys();

  const setTopbarH = () => document.documentElement.style.setProperty(
    '--topbar-h', document.getElementById('topbar').offsetHeight + 'px');
  setTopbarH();
  window.addEventListener('resize', setTopbarH);
}

function buildControls(manifest) {
  // sorts
  const sorts = document.getElementById('sorts');
  for (const b of sorts.querySelectorAll('button')) {
    b.classList.toggle('active', b.dataset.sort === gallery.sort);
    b.addEventListener('click', () => {
      if (b.dataset.sort === 'shuffle') gallery.shuffleSeed = Math.random();
      gallery.sort = b.dataset.sort;
      store.sort = b.dataset.sort;
      for (const x of sorts.querySelectorAll('button')) x.classList.toggle('active', x === b);
      gallery.layout();
    });
  }
  // family chips
  const chips = document.getElementById('family-chips');
  const counts = gallery.familyCounts();
  for (const fam of FAMILY_ORDER) {
    if (!counts[fam]) continue;
    const b = document.createElement('button');
    b.className = 'chip';
    b.innerHTML = `<span class="dot" style="background:${FAMILY_COLORS[fam]}"></span>${fam} <span class="dim">${counts[fam]}</span>`;
    b.addEventListener('click', () => {
      gallery.families.has(fam) ? gallery.families.delete(fam) : gallery.families.add(fam);
      b.classList.toggle('active', gallery.families.has(fam));
      gallery.layout();
      updateCount();
    });
    chips.appendChild(b);
  }
}

function updateCount() {
  const el = document.getElementById('count');
  const n = gallery.visible().length;
  el.textContent = `${n} SURFACE${n === 1 ? '' : 'S'}`;
}

function bindTopbar() {
  const views = document.getElementById('views');
  views.addEventListener('click', (e) => {
    const b = e.target.closest('.view-btn');
    if (!b) return;
    focus && focus.close();
    for (const x of views.querySelectorAll('.view-btn')) x.classList.toggle('active', x === b);
    const v = b.dataset.view;
    document.getElementById('atlas').hidden = v !== 'atlas';
    document.getElementById('wall').hidden = v === 'atlas';
    document.getElementById('controls').style.display = v === 'atlas' ? 'none' : '';
    gallery.starredOnly = v === 'starred';
    if (v !== 'atlas') { gallery.layout(); updateCount(); }
  });

  document.getElementById('home-link').addEventListener('click', () => {
    focus && focus.close();
    views.querySelector('[data-view="wall"]').click();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  const modeSwitch = document.getElementById('mode-switch');
  for (const b of modeSwitch.querySelectorAll('button')) {
    b.classList.toggle('active', b.dataset.mode === store.mode);
    b.addEventListener('click', () => {
      store.mode = b.dataset.mode;
      for (const x of modeSwitch.querySelectorAll('button')) x.classList.toggle('active', x === b);
      if (focus && !document.getElementById('focus').hidden) {
        focus.buildTabs();
        focus.showTab(focus.activeTab);
      }
      toast(b.dataset.mode === 'studio' ? 'Studio mode — every tool is out on the bench' : 'Simple mode');
    });
  }

  document.getElementById('lock-btn').addEventListener('click', () => {
    store.savedKey = null;
    location.reload();
  });
}

function bindKeys() {
  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea')) return;
    const focused = !document.getElementById('focus').hidden;
    if (!focused) return;
    if (e.key === 'Escape') focus.close();
    else if (e.key === 'ArrowLeft') focus.nav(-1);
    else if (e.key === 'ArrowRight') focus.nav(1);
    else if (e.key === 's') document.getElementById('star-btn').click();
    else if (e.key === 'e') focus.exportPNG();
  });
}

boot().catch((err) => {
  console.error(err);
  const msg = document.getElementById('unlock-msg');
  if (msg) { msg.className = 'unlock-msg err'; msg.textContent = 'Something broke while opening the collection. Refresh and try again.'; }
});
