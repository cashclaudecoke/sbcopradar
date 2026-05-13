// SB Cop Radar — community sighting map
// Single-page app. Storage abstraction at the bottom: localStorage by default,
// swap in Firebase config (see README) to enable multi-user sync.

const SB_CENTER = [34.4208, -119.6982];
const SB_BOUNDS = L.latLngBounds([34.36, -119.85], [34.48, -119.55]);
const EXPIRY_MS = 2 * 60 * 60 * 1000;            // sightings auto-expire after 2h
const FRESH_MS  = 15 * 60 * 1000;                 // "fresh" pulse for first 15 min
const CONFIRM_DECAY_MS = 30 * 60 * 1000;          // each confirm extends life 30 min

const TYPES = [
  { id: 'patrol',     label: 'Patrol car',  ico: '🚓', color: '#ff3b3b' },
  { id: 'motorcycle', label: 'Motorcycle',  ico: '🏍️', color: '#ffb02e' },
  { id: 'speed',      label: 'Speed trap',  ico: '📡', color: '#ff6ad5' },
  { id: 'checkpoint', label: 'Checkpoint',  ico: '🚧', color: '#4ea1ff' },
  { id: 'unmarked',   label: 'Unmarked',    ico: '👤', color: '#9b8cff' },
  { id: 'other',      label: 'Other',       ico: '❗', color: '#2bd47a' },
];
const TYPE_BY_ID = Object.fromEntries(TYPES.map(t => [t.id, t]));

// ---------- Map ----------
const map = L.map('map', {
  zoomControl: false,
  maxBounds: SB_BOUNDS.pad(0.5),
  minZoom: 11,
  maxZoom: 19,
}).setView(SB_CENTER, 13);

L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
  attribution: '&copy; OSM &copy; CARTO',
  subdomains: 'abcd',
  maxZoom: 19,
}).addTo(map);
L.control.zoom({ position: 'topright' }).addTo(map);

// ---------- State ----------
const markers = new Map();   // id -> L.Marker
let pendingLatLng = null;
let pendingType = null;
let meMarker = null;

// ---------- UI refs ----------
const statusEl  = document.getElementById('status');
const sheetEl   = document.getElementById('sheet');
const sheetSub  = document.getElementById('sheetSub');
const typeGrid  = document.getElementById('typeGrid');
const noteInput = document.getElementById('noteInput');
const submitBtn = document.getElementById('submitBtn');
const cancelBtn = document.getElementById('cancelBtn');
const addBtn    = document.getElementById('addBtn');
const locateBtn = document.getElementById('locateBtn');
const toastEl   = document.getElementById('toast');
const legendEl  = document.getElementById('legend');

// Build type grid + legend
for (const t of TYPES) {
  const b = document.createElement('button');
  b.className = 'type-btn';
  b.dataset.id = t.id;
  b.innerHTML = `<span class="ico">${t.ico}</span><span>${t.label}</span>`;
  b.addEventListener('click', () => {
    pendingType = t.id;
    [...typeGrid.children].forEach(c => c.classList.toggle('selected', c.dataset.id === t.id));
    refreshSubmit();
  });
  typeGrid.appendChild(b);

  const row = document.createElement('div');
  row.className = 'row';
  row.innerHTML = `<span class="swatch" style="background:${t.color}"></span>${t.ico} ${t.label}`;
  legendEl.appendChild(row);
}

function refreshSubmit() {
  submitBtn.disabled = !(pendingType && pendingLatLng);
}

function showToast(msg, ms = 2200) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toastEl.classList.add('hidden'), ms);
}

function openSheet({ latlng, label }) {
  pendingLatLng = latlng || null;
  pendingType = null;
  noteInput.value = '';
  [...typeGrid.children].forEach(c => c.classList.remove('selected'));
  sheetSub.textContent = label || (latlng ? `Pin at ${latlng.lat.toFixed(4)}, ${latlng.lng.toFixed(4)}` : 'Tap the map or use your location.');
  sheetEl.classList.remove('hidden');
  refreshSubmit();
}
function closeSheet() {
  sheetEl.classList.add('hidden');
  pendingLatLng = null;
  pendingType = null;
}

// ---------- Marker rendering ----------
function pinIcon(type, fresh) {
  const t = TYPE_BY_ID[type] || TYPE_BY_ID.other;
  return L.divIcon({
    className: '',
    html: `<div class="pin ${fresh ? 'fresh' : ''}" style="background:${t.color};color:${t.color}"><span class="glyph">${t.ico}</span></div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 28],
    popupAnchor: [0, -26],
  });
}

function popupHtml(s) {
  const t = TYPE_BY_ID[s.type] || TYPE_BY_ID.other;
  const ageMin = Math.max(0, Math.round((Date.now() - s.createdAt) / 60000));
  const expMin = Math.max(0, Math.round((s.expiresAt - Date.now()) / 60000));
  const confirms = s.confirms || 0;
  const denies = s.denies || 0;
  const note = s.note ? `<div>${escapeHtml(s.note)}</div>` : '';
  return `
    <div><strong>${t.ico} ${t.label}</strong></div>
    ${note}
    <div class="popup-meta">${ageMin}m ago · expires in ${expMin}m · 👍 ${confirms} · 👎 ${denies}</div>
    <div class="popup-actions">
      <button class="confirm" data-act="confirm" data-id="${s.id}">Still there 👍</button>
      <button class="deny" data-act="deny" data-id="${s.id}">Gone 👎</button>
    </div>
  `;
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

function upsertMarker(s) {
  const fresh = (Date.now() - s.createdAt) < FRESH_MS;
  let m = markers.get(s.id);
  if (!m) {
    m = L.marker([s.lat, s.lng], { icon: pinIcon(s.type, fresh) }).addTo(map);
    m.bindPopup(popupHtml(s));
    m.on('popupopen', (e) => {
      const node = e.popup.getElement();
      node.querySelectorAll('button[data-act]').forEach(btn => {
        btn.addEventListener('click', () => handleVote(btn.dataset.id, btn.dataset.act));
      });
    });
    markers.set(s.id, m);
  } else {
    m.setLatLng([s.lat, s.lng]);
    m.setIcon(pinIcon(s.type, fresh));
    m.setPopupContent(popupHtml(s));
  }
}

function removeMarker(id) {
  const m = markers.get(id);
  if (m) { map.removeLayer(m); markers.delete(id); }
}

function reconcile(allSightings) {
  const now = Date.now();
  const liveIds = new Set();
  for (const s of allSightings) {
    if (s.expiresAt <= now) continue;
    liveIds.add(s.id);
    upsertMarker(s);
  }
  for (const id of [...markers.keys()]) {
    if (!liveIds.has(id)) removeMarker(id);
  }
  statusEl.textContent = `${liveIds.size} active sighting${liveIds.size === 1 ? '' : 's'}`;
}

// ---------- Vote handling ----------
async function handleVote(id, act) {
  const all = await store.list();
  const s = all.find(x => x.id === id);
  if (!s) return;
  if (act === 'confirm') {
    s.confirms = (s.confirms || 0) + 1;
    s.expiresAt = Math.min(s.createdAt + 6 * 60 * 60 * 1000, s.expiresAt + CONFIRM_DECAY_MS);
    showToast('Confirmed');
  } else {
    s.denies = (s.denies || 0) + 1;
    if (s.denies >= 2) {
      await store.remove(id);
      showToast('Cleared');
      return;
    }
    showToast('Marked as gone');
  }
  await store.put(s);
}

// ---------- Submit ----------
submitBtn.addEventListener('click', async () => {
  if (!pendingLatLng || !pendingType) return;
  const now = Date.now();
  const s = {
    id: cryptoRandomId(),
    lat: pendingLatLng.lat,
    lng: pendingLatLng.lng,
    type: pendingType,
    note: noteInput.value.trim().slice(0, 140),
    createdAt: now,
    expiresAt: now + EXPIRY_MS,
    confirms: 0,
    denies: 0,
  };
  await store.put(s);
  closeSheet();
  showToast('Sighting dropped');
});
cancelBtn.addEventListener('click', closeSheet);

addBtn.addEventListener('click', () => {
  if (meMarker) {
    openSheet({ latlng: meMarker.getLatLng(), label: 'At your location — tap map to move the pin' });
  } else {
    openSheet({ label: 'Tap anywhere on the map to drop a pin.' });
  }
});

map.on('click', (e) => {
  if (!sheetEl.classList.contains('hidden')) {
    pendingLatLng = e.latlng;
    sheetSub.textContent = `Pin at ${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)}`;
    refreshSubmit();
  } else {
    openSheet({ latlng: e.latlng, label: `Pin at ${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)}` });
  }
});

// ---------- Geolocation ----------
locateBtn.addEventListener('click', () => {
  if (!navigator.geolocation) return showToast('Geolocation unavailable');
  showToast('Locating…');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const ll = [pos.coords.latitude, pos.coords.longitude];
      if (!meMarker) {
        meMarker = L.marker(ll, {
          icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [16,16], iconAnchor: [8,8] }),
          zIndexOffset: 1000,
        }).addTo(map);
      } else {
        meMarker.setLatLng(ll);
      }
      map.setView(ll, 15);
    },
    (err) => showToast('Location denied'),
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
  );
});

// ---------- Util ----------
function cryptoRandomId() {
  const a = new Uint8Array(8);
  crypto.getRandomValues(a);
  return [...a].map(b => b.toString(16).padStart(2, '0')).join('');
}

// ---------- Storage abstraction ----------
// Default: localStorage (per-device only). To enable multi-user sync,
// fill in FIREBASE_CONFIG below and refresh — see README for 3-minute setup.
const FIREBASE_CONFIG = null; // e.g. { apiKey, authDomain, databaseURL, projectId, ... }

const LocalStore = (() => {
  const KEY = 'sbcopradar.sightings.v1';
  const read = () => {
    try { return JSON.parse(localStorage.getItem(KEY) || '[]'); }
    catch { return []; }
  };
  const write = (arr) => localStorage.setItem(KEY, JSON.stringify(arr));
  const listeners = new Set();
  const fire = () => { const v = read(); listeners.forEach(fn => fn(v)); };
  window.addEventListener('storage', (e) => { if (e.key === KEY) fire(); });
  return {
    async list() { return read(); },
    async put(s) {
      const arr = read().filter(x => x.id !== s.id);
      arr.push(s);
      write(arr); fire();
    },
    async remove(id) {
      write(read().filter(x => x.id !== id)); fire();
    },
    subscribe(fn) { listeners.add(fn); fn(read()); return () => listeners.delete(fn); },
  };
})();

async function makeFirebaseStore(config) {
  const [{ initializeApp }, { getDatabase, ref, onValue, set, remove, get }] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js'),
  ]);
  const app = initializeApp(config);
  const db = getDatabase(app);
  const rootRef = ref(db, 'sightings');
  const listeners = new Set();
  onValue(rootRef, (snap) => {
    const val = snap.val() || {};
    const arr = Object.values(val);
    listeners.forEach(fn => fn(arr));
  });
  return {
    async list() {
      const snap = await get(rootRef);
      return Object.values(snap.val() || {});
    },
    async put(s) { await set(ref(db, `sightings/${s.id}`), s); },
    async remove(id) { await remove(ref(db, `sightings/${id}`)); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

let store;
(async () => {
  try {
    if (FIREBASE_CONFIG) {
      store = await makeFirebaseStore(FIREBASE_CONFIG);
      statusEl.textContent = 'live · multi-user';
    } else {
      store = LocalStore;
      statusEl.textContent = 'local only · set up Firebase for sync';
    }
  } catch (e) {
    console.error('Firebase init failed, falling back to local', e);
    store = LocalStore;
    statusEl.textContent = 'local only (firebase failed)';
  }
  store.subscribe(reconcile);
  // Sweep expired every 30s
  setInterval(async () => {
    const now = Date.now();
    const all = await store.list();
    for (const s of all) {
      if (s.expiresAt <= now) await store.remove(s.id);
    }
    reconcile(await store.list());
  }, 30_000);
})();
