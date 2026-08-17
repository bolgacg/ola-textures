// Persistent per-device state: unlock key, stars, saved looks, UI mode.

const NS = 'ola-textures:';

function get(k, fallback) {
  try {
    const v = localStorage.getItem(NS + k);
    return v === null ? fallback : JSON.parse(v);
  } catch { return fallback; }
}
function set(k, v) {
  try { localStorage.setItem(NS + k, JSON.stringify(v)); } catch { /* private mode */ }
}
function del(k) { try { localStorage.removeItem(NS + k); } catch {} }

export const store = {
  get savedKey() { return get('key', null); },
  set savedKey(v) { v === null ? del('key') : set('key', v); },

  get stars() { return get('stars', []); },
  toggleStar(id) {
    const s = new Set(get('stars', []));
    s.has(id) ? s.delete(id) : s.add(id);
    set('stars', [...s]);
    return s.has(id);
  },
  isStarred(id) { return get('stars', []).includes(id); },

  get looks() { return get('looks', []); },          // [{name, params}]
  saveLook(name, params) {
    const looks = get('looks', []).filter(l => l.name !== name);
    looks.push({ name, params });
    set('looks', looks);
  },
  deleteLook(name) { set('looks', get('looks', []).filter(l => l.name !== name)); },

  get mode() { return get('mode', 'simple'); },      // simple | studio
  set mode(v) { set('mode', v); },

  get sort() { return get('sort', 'spectrum'); },
  set sort(v) { set('sort', v); },

  get simBy() { return get('simBy', 'color'); },
  set simBy(v) { set('simBy', v); },
};
