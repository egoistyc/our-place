const C = window.CFG || {};
const BASE = (typeof C.url === 'string' ? C.url.trim() : '').replace(/\/+$/, '').replace(/\/(rest|auth)\/v1.*$/, ''); // tolerate trailing slash / pasted API path
if (typeof C.key === 'string') C.key = C.key.trim();
if (typeof C.email === 'string') C.email = C.email.trim();
const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const live = !!(BASE && typeof C.key === 'string' && C.key && typeof C.email === 'string' && C.email);
const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};
const u8 = (s) => Uint8Array.from(atob(s.trim()), (c) => c.charCodeAt(0));
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const today = () => new Date().toLocaleDateString('en-CA');
const dev = ls.get('pp-dev') || (() => { const d = crypto.randomUUID(); ls.set('pp-dev', d); return d; })();
const me = () => dev; // per-device id, only used for "undo mine"
let key, authPw, manifest, token;
const S = { letters: new Map(), stk: new Map(), str: new Map(), imgs: new Map(), sav: new Map(), frm: new Map(), hid: new Set(), nns: new Map(), last: 0, dirtyImg: false };
try { JSON.parse(ls.get('pp-frm') || '[]').forEach(([k, v]) => S.frm.set(k, v)); JSON.parse(ls.get('pp-hid') || '[]').forEach((k) => S.hid.add(k)); } catch {}   // frame colours + deleted drawings (also kept on this device)
const keepFrm = () => { ls.set('pp-frm', JSON.stringify([...S.frm])); ls.set('pp-hid', JSON.stringify([...S.hid])); };
try { JSON.parse(ls.get('pp-stk') || '[]').forEach(([k, v]) => S.stk.set(k, v)); } catch {}
const keepStk = () => ls.set('pp-stk', JSON.stringify([...S.stk]));
try { JSON.parse(ls.get('pp-nns') || '[]').forEach(([k, v]) => S.nns.set(k, v)); } catch {}
const keepNns = () => ls.set('pp-nns', JSON.stringify([...S.nns]));
let wishes = [];
try { wishes = JSON.parse(ls.get('pp-wishes') || '[]'); if (!Array.isArray(wishes)) wishes = []; } catch {}

/* ---------- crypto (all in the browser) ---------- */
async function dec(file, fresh) {
  const r = await fetch(`data/${file}`, { cache: fresh ? 'no-cache' : 'default' });
  if (!r.ok) throw new Error('missing ' + file);
  const b = new Uint8Array(await r.arrayBuffer());
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12));
}
const blob = (n) => (blob.c[n] ??= dec(n + '.enc').then((d) => URL.createObjectURL(new Blob([d], { type: 'image/webp' })))); blob.c = {};
async function encJ(o) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(o))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64(out);
}
async function decJ(s) {
  const b = u8(s);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12))));
}
const decBytes = (b) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12));
async function encB(u) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, u));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
}
async function login(pass) {
  const salt = u8(await (await fetch('salt.txt', { cache: 'no-cache' })).text());
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, base, 512));
  key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  authPw = [...bits.slice(32)].map((x) => x.toString(16).padStart(2, '0')).join('');
  manifest = JSON.parse(new TextDecoder().decode(await dec('manifest.enc', true)));
  manifest.gifts ??= []; manifest.stickers ??= []; manifest.songs ??= []; manifest.decor ??= {}; manifest.mc ??= {}; // older builds lack these
}

/* ---------- live sync: an encrypted, append-only log in Supabase ---------- */
function setSt(t, ok) { const e = $('#liveSt'); if (e) { const color = ok ? 'var(--green)' : '#d95065'; e.textContent = t; e.title = t; e.style.color = color; if (e.parentElement) e.parentElement.style.color = color; } }
async function lAuth() {
  const r = await fetch(`${BASE}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: C.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: C.email, password: authPw }) });
  if (!r.ok) { let m = ''; try { const j = await r.json(); m = j.msg || j.error_description || j.message || ''; } catch {} throw new Error(`login failed (${r.status}) ${m}`); }
  token = (await r.json()).access_token;
}
async function lApi(path, opt = {}) {
  let r;
  for (let i = 0; i < 2; i++) {
    if (!token) await lAuth();
    r = await fetch(`${BASE}/rest/v1/${path}`, { ...opt, headers: { apikey: C.key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(opt.headers || {}) } });
    if (r.status !== 401) return r;
    token = null;
  }
  return r;
}
async function send(o) {
  try {
    const r = await lApi('items', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ data: await encJ(o) }) });
    if (!r.ok) throw new Error(`save failed (${r.status}) ${(await r.text()).slice(0, 140)}`);
    setSt('live ✓ saved', true);
  } catch (e) { setSt('live error: ' + e.message, false); }
}
function apply(o) {
  if (o.t === 'letter') S.letters.set(o.u, o);
  else if (o.t === 'stk') { o.del ? S.stk.delete(o.u) : S.stk.set(o.u, o); keepStk(); }
  else if (o.t === 'str') { if (!S.str.has(o.u)) S.str.set(o.u, o); }
  else if (o.t === 'undo') S.str.delete(o.u);
  else if (o.t === 'clr') S.str.clear();
  else if (o.t === 'img') { S.imgs.set(o.u, o); S.dirtyImg = true; }
  else if (o.t === 'sav') o.del ? S.sav.delete(o.u) : S.sav.set(o.u, o);
  else if (o.t === 'frm') { S.frm.set(o.id, o.c); S.dirtyImg = true; keepFrm(); }
  else if (o.t === 'hide') { S.hid.add(o.id); S.dirtyImg = true; keepFrm(); }
  else if (o.t === 'nns') { S.nns.set(o.u, o); keepNns(); }
  else if (o.t === 'nndel') { S.nns.delete(o.u); keepNns(); }
  else if (o.t === 'pot') window.mcPot && window.mcPot(o);
}
let busy = false;
async function poll() {
  if (busy) return; busy = true;
  try {
    const r = await lApi(`items?id=gt.${S.last}&order=id.asc&limit=500`);
    if (!r.ok) throw new Error(`read failed (${r.status}) ${(await r.text()).slice(0, 140)}`);
    const rows = await r.json(); let bad = 0;
    for (const row of rows) { S.last = row.id; try { apply(await decJ(row.data)); } catch { bad++; } }
    if (rows.length) { redraw(); renderStk(); renderLetters(); renderSaved(); renderNonsense(); renderHomeNonsense(); }
    if (S.dirtyImg) { S.dirtyImg = false; grid('gallery'); grid('screenshots'); home(); renderHomeNonsense(); }
    setSt(bad ? `live: ${bad} items could not be decrypted (different passphrase?)` : 'live ✓ connected', !bad);
  } catch (e) { setSt('live error: ' + e.message, false); } finally { busy = false; }
}

/* ---------- private image storage in Supabase (only encrypted bytes) ---------- */
async function stReq(name, opt) {
  let r;
  for (let i = 0; i < 2; i++) {
    if (!token) await lAuth();
    r = await fetch(`${BASE}/storage/v1/object/${opt.method ? '' : 'authenticated/'}uploads/${name}`, { ...opt, headers: { apikey: C.key, Authorization: 'Bearer ' + token, ...(opt.headers || {}) } });
    if (r.ok || (r.status !== 400 && r.status !== 401)) break;
    token = null;
  }
  if (!r.ok) throw new Error(`storage error (${r.status}) ${(await r.text()).slice(0, 120)}`);
  return r;
}
const stGet = async (name) => new Uint8Array(await (await stReq(name, {})).arrayBuffer());
const stPut = (name, bytes) => stReq(name, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
async function shrink(file, max, q) {
  const bm = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, max / Math.max(bm.width, bm.height)), c = document.createElement('canvas');
  c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
  c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/webp', q));
}
function mkUp(sec) {
  const section = $('#galleryUploadHost') || $('#v-' + sec);
  if (section.querySelector('.up')) return;
  const f = document.createElement('form'); f.className = 'up';
  f.innerHTML = '<input type="file" accept="image/*" required><input placeholder="title (optional)" maxlength="60"><label>frame <input type="color" value="#9b6dff"></label><button>add</button><small></small>';
  const [file, title, color] = f.querySelectorAll('input'), msg = f.querySelector('small'), btn = f.querySelector('button');
  f.onsubmit = async (e) => {
    e.preventDefault(); const fl = file.files[0]; if (!fl) return;
    if (fl.size > 25e6) { msg.textContent = 'that file is over 25 MB'; return; }
    btn.disabled = true; msg.textContent = 'resizing, encrypting, uploading…';
    try {
      const t = await shrink(fl, 400, .7), big = await shrink(fl, 1600, .8);
      const id = crypto.randomUUID();
      const et = await encB(new Uint8Array(await t.arrayBuffer())), eb = await encB(new Uint8Array(await big.arrayBuffer()));
      await stPut(id + '-t', et); await stPut(id + '-f', eb);
      const o = { t: 'img', u: crypto.randomUUID(), sec, id, title: title.value.trim() || fl.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '), date: today(), frame: color.value, mime: big.type || 'image/webp', sz: et.length + eb.length };
      S.imgs.set(o.u, o); grid(sec); home(); await send(o);
      f.reset(); msg.textContent = 'added ✓';
    } catch (err) { msg.textContent = err.message; }
    btn.disabled = false;
  };
  section.prepend(f);
}
function storageBar() {
  const up = [...S.imgs.values(), ...S.sav.values()].reduce((n, o) => n + (o.sz || 0), 0), mb = (x) => (x / 1048576).toFixed(1);
  $('#store').value = manifest.used || 0; $('#store2').value = up;
  $('#archiveUsed').textContent = `${mb(manifest.used || 0)} MB / 1 GB`;
  $('#uploadsUsed').textContent = `${mb(up)} MB / about 1 GB`;
  $('#storeTxt').textContent = `Built archive: ${mb(manifest.used || 0)} MB of 1 GB · uploads: ${mb(up)} MB of about 1 GB (encrypted sizes)`;
}

/* ---------- galleries (her build + anything either of you uploaded) ---------- */
const ink = (h) => { const n = parseInt(h.slice(1), 16); return (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) > 150 ? '#14101f' : '#fff'; };
const imgUrl = (it, suf) => (imgUrl.c[it.id + suf] ??= it.up
  ? stGet(it.id + suf).then(decBytes).then((d) => URL.createObjectURL(new Blob([d], { type: it.mime || 'image/webp' })))
  : blob(it.id + suf));
imgUrl.c = {};
/* the window frame around each drawing: pure CSS, the colour is one variable */
const FRAME_DEFAULT = '#f2a7cb';
const frameColor = (it) => S.frm.get(it.id) || (it.frame && it.frame.toLowerCase() !== '#9b6dff' ? it.frame : '') || FRAME_DEFAULT;   // the old default purple means "use the pink"
function imagesFor(sec) {
  return [...(manifest[sec] || []), ...[...S.imgs.values()].filter((o) => o.sec === sec).map((o) => ({ ...o, up: 1 }))]
    .filter((o) => !S.hid.has(o.id))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

function framedTile(it, im, open) {
  const t = document.createElement('div'); t.className = 'tile fr';
  const w = document.createElement('div'); w.className = 'frw'; w.style.setProperty('--fc', frameColor(it));
  const mk = (tag, cls, title, fn, txt) => { const b = document.createElement(tag); b.className = cls; if (txt) b.textContent = txt; if (fn) { b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.onclick = (e) => { e.stopPropagation(); fn(); }; } return b; };
  const del = mk('button', 'frx', 'delete this drawing', () => {
    if (!confirm('Delete "' + (it.title || 'this drawing') + '" for both of you?')) return;
    S.hid.add(it.id); keepFrm(); t.classList.add('gone'); setTimeout(() => { grid('gallery'); grid('screenshots'); storageBar(); }, 260); send({ t: 'hide', id: it.id });
  }, '\u2715');
  im.className = 'frpic'; im.onclick = open;
  const body = document.createElement('div'); body.className = 'frp'; body.dataset.stickerKey = 'gallery:' + it.id; body.append(im);
  w.append(del, body);
  const cap = document.createElement('div'); cap.className = 'cap';
  cap.innerHTML = '<span><b></b><small></small></span><label class="frcol" title="frame colour"><input type="color"></label>';
  cap.querySelector('b').textContent = it.title; cap.querySelector('small').textContent = it.date || '';
  const col = cap.querySelector('input'); col.value = frameColor(it);
  col.oninput = () => w.style.setProperty('--fc', col.value);
  col.onchange = () => { S.frm.set(it.id, col.value); keepFrm(); send({ t: 'frm', id: it.id, c: col.value }); };
  col.onclick = (e) => e.stopPropagation();
  t.append(w, cap); return t;
}
function grid(sec) {
  const el = $('#g-' + sec);
  const items = imagesFor(sec);
  el.innerHTML = '';
  if (!items.length) { el.innerHTML = '<p class="empty">nothing here yet.</p>'; return; }
  const io = new IntersectionObserver((es) => es.forEach(async (e) => {
    if (!e.isIntersecting) return; io.unobserve(e.target);
    try { e.target.src = await imgUrl(e.target.itm, '-t'); } catch { e.target.alt = '⚠ could not load'; }
  }), { rootMargin: '200px' });
  for (const it of items) {
    const im = new Image(); im.alt = it.title; im.itm = it;
    const open = async (e) => {
      const sticker = stickerAt(e.clientX, e.clientY);
      if (sticker) {
        e.preventDefault();
        e.stopPropagation();
        $$('.stk-wrap.selected').forEach((wrap) => stopEditingSticker(wrap));
        editSticker(sticker.closest('.stk-wrap'), S.stk.get(sticker.dataset.u));
        return;
      }
      $('#lb2').dataset.stickerKey = 'gallery:' + it.id;
      $('#lbImg').style.borderColor = frameColor(it);
      $('#lbCap').textContent = [it.title, it.date].filter(Boolean).join(' · ');
      $('#lbImg').src = im.src; $('#lb2').showModal(); renderStk();
      try { $('#lbImg').src = await imgUrl(it, '-f'); } catch {}
    };
    const b = framedTile(it, im, open);
    el.append(b); io.observe(im);
  }
}

/* ---------- stuff: gift boxes (letters, a download, a wordle, ...) ---------- */
const BOX = (c) => `<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="8" y="26" width="48" height="30" rx="3" fill="${c}" stroke="#2a1b4d" stroke-width="2"/><rect x="5" y="18" width="54" height="11" rx="3" fill="${c}" stroke="#2a1b4d" stroke-width="2"/><rect x="28" y="18" width="8" height="38" fill="#fff" opacity=".85"/><path d="M32 18c-4-12-18-10-14-2 2 4 10 3 14 2zM32 18c4-12 18-10 14-2-2 4-10 3-14 2z" fill="#fff" stroke="#2a1b4d" stroke-width="2"/></svg>`;
const BOXC = ['#b79cff', '#9fd8c4', '#f2b6d9', '#ffd89a', '#9cc4ff'];
const ENV = '<svg viewBox="0 0 200 150" aria-hidden="true"><rect x="5" y="15" width="190" height="125" rx="4" fill="#f3ecd9" stroke="#d3c7a8" stroke-width="2"/><path d="M5 140 82 78M195 140 118 78" stroke="#d3c7a8" stroke-width="2" fill="none"/><path d="M5 15 100 90 195 15z" fill="#efe6cf" stroke="#d3c7a8" stroke-width="2"/><path d="M100 68c10-1 18 6 17 16s-9 18-18 17-17-8-17-17 8-15 18-16z" fill="#a37be8" stroke="#7b52c9" stroke-width="2"/><text x="100" y="92" text-anchor="middle" font-size="17" fill="#eadfff">♡</text></svg>';
let wKey = null;
function gifts() {
  const extra = [];   // the emerald wall shows up by itself once wall.png is in content/minecraft/
  if (manifest.mc.wall && !manifest.gifts.some((g) => g.type === 'emerald')) extra.push({ type: 'emerald', title: 'Emerald wall', comment: 'ur my emerald btw', secret: 'to be continued...' });
  return [
    ...[...manifest.gifts, ...extra].map((g) => ({ ...g, kind: g.type, body: g.text })),
    ...manifest.letters.map((l) => ({ kind: 'letter', title: l.title, from: l.from, unlock: l.unlock, file: l.id })),
    ...[...S.letters.values()].map((l) => ({ kind: 'letter', title: l.title, from: l.from, unlock: l.unlock, sent: l.sent, body: l.body })),
  ];
}
function renderLetters() {
  const el = $('#inv'), t = today(); el.innerHTML = '';
  gifts().forEach((g, i) => {
    const sealed = g.unlock && g.unlock > t, b = document.createElement('button');
    const isL = g.kind === 'letter';
    b.className = 'slot' + (isL ? ' letter' : '') + (sealed ? ' sealed' : ''); b.title = g.title;
    b.innerHTML = (isL ? (D.envelope ? `<img src="${D.envelope}" alt="">` : ENV) : D.giftbox ? `<img src="${D.giftbox}" alt="">` : BOX(BOXC[i % BOXC.length])) + '<span></span>'; b.lastChild.textContent = (sealed ? '🔒 ' : '') + g.title;
    b.onclick = () => openGift(g, sealed); el.append(b);
  });
}
function openGift(g, sealed) {
  removeEventListener('keydown', wKey);
  const v = $('#gift'), stickerKey = g.file || `sent-${g.sent || ''}-${g.from || ''}-${g.title}`;
  v.dataset.stickerKey = stickerKey; v.hidden = false; v.innerHTML = '<button class="x2" aria-label="close">×</button><h3></h3><div class="gb"></div>';
  v.classList.toggle('isletter', g.kind === 'letter');
  v.querySelector('h3').textContent = g.title;
  v.querySelector('.x2').onclick = () => { v.hidden = true; removeEventListener('keydown', wKey); renderStk(); };
  const gb = v.querySelector('.gb');
  if (sealed) gb.textContent = '🔒 this one opens on ' + g.unlock;
  else if (g.kind === 'letter') letter(g, gb);
  else if (g.kind === 'download') dl(g, gb);
  else if (g.kind === 'wordle') wordle(g, gb);
  else if (g.kind === 'minecraft' && window.mcGift) window.mcGift(g, gb, { dec, manifest, D });
  else if (g.kind === 'emerald' && window.mcWall) window.mcWall(g, gb, { dec, manifest, D });
  else gb.textContent = 'still empty… maybe later 🎁';
  renderStk();
  v.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function letter(g, gb) {
  gb.innerHTML = '<button class="env" aria-label="open the letter">' + (D.envelope ? `<img src="${D.envelope}" alt="">` : ENV) + '<small>tap to open</small></button><div class="paper" hidden><div class="pb"></div><small></small></div>';
  gb.querySelector('.env').onclick = async () => {
    gb.querySelector('.env').hidden = true; const p = gb.querySelector('.paper'); p.hidden = false;
    p.querySelector('.pb').textContent = g.body ?? new TextDecoder().decode(await dec(g.file + '.enc'));
    p.querySelector('small').textContent = [g.from && 'from ' + g.from, g.sent || g.unlock].filter(Boolean).join(' · ');
    renderStk();
  };
}
function dl(g, gb) {
  gb.innerHTML = '<p class="gn"></p><img class="pv" alt=""><button class="btn">download</button>';
  gb.querySelector('.gn').textContent = g.note || '';
  const im = gb.querySelector('img'); let url; im.onerror = () => { im.hidden = true; };
  const ready = (async () => { url = URL.createObjectURL(new Blob([await dec(g.id + '.enc')], { type: g.mime || 'application/octet-stream' })); im.src = url; })();
  gb.querySelector('.btn').onclick = async () => { await ready; const a = document.createElement('a'); a.href = url; a.download = g.name; a.click(); };
}
function wordle(g, gb) {
  const w = (g.word || '').toLowerCase().replace(/[^a-z]/g, ''), N = w.length, MAX = 6, sk = 'pp-w-' + g.title;
  if (!N) { gb.textContent = 'no word set yet (edit content/gifts.json)'; return; }
  let gs = []; try { gs = JSON.parse(ls.get(sk) || '[]'); } catch {} let cur = '';
  const score = (x) => { const r = Array(N).fill(0), left = {}; for (let i = 0; i < N; i++) { if (x[i] === w[i]) r[i] = 2; else left[w[i]] = (left[w[i]] || 0) + 1; } for (let i = 0; i < N; i++) if (!r[i] && left[x[i]] > 0) { r[i] = 1; left[x[i]]--; } return r; };
  const won = () => gs.includes(w), over = () => won() || gs.length >= MAX;
  gb.innerHTML = '<p class="gn"></p><div class="wg"></div><div class="kb"></div><p class="wm"></p>';
  gb.querySelector('.gn').textContent = g.hint || `${N} letters, ${MAX} tries`;
  const grid = gb.querySelector('.wg'), kb = gb.querySelector('.kb'), msg = gb.querySelector('.wm');
  const press = (k) => {
    if (over()) return; msg.textContent = '';
    if (k === 'Enter') { if (cur.length === N) { gs.push(cur); cur = ''; ls.set(sk, JSON.stringify(gs)); } else msg.textContent = `need ${N} letters`; }
    else if (k === 'Backspace') cur = cur.slice(0, -1);
    else if (/^[a-z]$/i.test(k) && cur.length < N) cur += k.toLowerCase();
    draw();
  };
  function draw() {
    grid.innerHTML = ''; kb.innerHTML = ''; const best = {};
    for (let i = 0; i < MAX; i++) {
      const row = document.createElement('div'); row.className = 'wr';
      const x = gs[i] ?? (i === gs.length ? cur : ''), sc = gs[i] ? score(gs[i]) : null;
      for (let j = 0; j < N; j++) { const c = document.createElement('div'); c.className = 'wc' + (sc ? ' c' + sc[j] : ''); c.textContent = x[j] || ''; row.append(c); if (sc) best[x[j]] = Math.max(best[x[j]] ?? 0, sc[j]); }
      grid.append(row);
    }
    for (const r of ['qwertyuiop', 'asdfghjkl', '<zxcvbnm>']) {
      const d = document.createElement('div'); d.className = 'wr';
      for (const ch of r) { const b = document.createElement('button'); b.type = 'button'; b.className = 'wk' + (best[ch] !== undefined ? ' c' + best[ch] : ''); b.textContent = ch === '<' ? '⏎' : ch === '>' ? '⌫' : ch; b.onclick = () => press(ch === '<' ? 'Enter' : ch === '>' ? 'Backspace' : ch); d.append(b); }
      kb.append(d);
    }
    if (won()) msg.textContent = g.reward || 'you got it! 💜';
    else if (gs.length >= MAX) { msg.textContent = `out of tries. the word was “${w}”. `; const b = document.createElement('button'); b.className = 'btn'; b.textContent = 'try again'; b.onclick = () => { gs = []; cur = ''; ls.set(sk, '[]'); draw(); }; msg.append(b); }
  }
  wKey = (e) => { if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input,textarea')) return; press(e.key); };
  addEventListener('keydown', wKey); draw();
}

/* ---------- shared canvas ---------- */
const cv = $('#cv'), cx = cv.getContext('2d');
const pen = { c: '#1b1330', w: 6 }; let cur = null;
function drawStroke(s) {
  cx.strokeStyle = s.c; cx.lineWidth = s.w; cx.lineCap = cx.lineJoin = 'round'; cx.beginPath();
  s.p.forEach(([x, y], i) => (i ? cx.lineTo(x, y) : cx.moveTo(x, y)));
  if (s.p.length === 1) cx.lineTo(s.p[0][0] + 0.1, s.p[0][1]);
  cx.stroke();
}
function redraw() { cx.clearRect(0, 0, 1000, 640); S.str.forEach(drawStroke); }
const stickerImageCache = new Map();
async function stickerImage(s) {
  if (!stickerImageCache.has(s.i)) {
    stickerImageCache.set(s.i, (async () => {
      const im = new Image(); im.src = await blob(s.i + '-s'); await im.decode(); return im;
    })());
  }
  return stickerImageCache.get(s.i);
}
async function drawCanvasStickers(context) {
  const rect = cv.getBoundingClientRect(), scale = cv.width / rect.width;
  for (const s of S.stk.values()) {
    if (s.v !== curView || !s.anchor || s.anchor.id !== 'canvas') continue;
    const im = await stickerImage(s), width = (s.z || 6) * 16 * scale, height = width * im.naturalHeight / im.naturalWidth;
    context.save();
    context.translate(s.anchor.x * cv.width, s.anchor.y * cv.height);
    context.rotate((s.r || 0) * Math.PI / 180);
    context.drawImage(im, -width / 2, -height / 2, width, height);
    context.restore();
  }
}
const pt = (e) => { const r = cv.getBoundingClientRect(); return [Math.round((e.clientX - r.left) / r.width * 1000), Math.round((e.clientY - r.top) / r.height * 640)]; };
cv.onpointerdown = (e) => { if (!live || stickerAt(e.clientX, e.clientY)) return; cv.setPointerCapture(e.pointerId); cur = { t: 'str', u: crypto.randomUUID(), c: pen.c, w: pen.w, who: me(), p: [pt(e)] }; };
cv.onpointermove = (e) => { if (!cur) return; const p = pt(e), l = cur.p.at(-1); if (Math.hypot(p[0] - l[0], p[1] - l[1]) < 3) return; cur.p.push(p); redraw(); drawStroke(cur); };
cv.onpointerup = () => { if (!cur) return; const s = cur; cur = null; S.str.set(s.u, s); redraw(); send(s); };
$('#swatches').innerHTML = ['#1b1330', '#7b6f95', '#b9b0cf', '#ff7ea8', '#ff9fd0', '#ffc2e0', '#ffd88a', '#fff08a', '#a6ea8b', '#8ceac8', '#7fb5ff', '#9b8cff', '#c9a2ff', '#ffffff'].map((c, i) => `<button class="sw${i ? '' : ' on'}" style="background:${c}" data-c="${c}" aria-label="colour ${c}"></button>`).join('');
$$('.sw').forEach((b) => b.onclick = () => { pen.c = b.dataset.c; $$('.sw').forEach((x) => x.classList.toggle('on', x === b)); });
$('#size').oninput = (e) => pen.w = +e.target.value;
$('#undo').onclick = () => { const mine = [...S.str.values()].filter((s) => s.who === me()).at(-1); if (!mine) return; S.str.delete(mine.u); redraw(); send({ t: 'undo', u: mine.u }); };
$('#clear').onclick = () => { if (!confirm('Clear the whole canvas for both of you?')) return; S.str.clear(); redraw(); send({ t: 'clr' }); };

$('#paintTab').onclick = () => { $('#paint').classList.toggle('open'); redraw(); renderStk(); };
$('#paintX').onclick = () => { $('#paint').classList.remove('open'); renderStk(); };
/* saved drawings live inside the paint window (encrypted, shared), nothing is downloaded */
const svUrl = (o) => (svUrl.c[o.id] ??= stGet(o.id + '-v').then(decBytes).then((d) => URL.createObjectURL(new Blob([d], { type: 'image/webp' })))); svUrl.c = {};
$('#save').onclick = async () => {
  if (!live) return; const btn = $('#save'); btn.disabled = true;
  try {
    const c = document.createElement('canvas'); c.width = 1000; c.height = 640;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 1000, 640); x.drawImage(cv, 0, 0);
    await drawCanvasStickers(x);
    const w = await new Promise((r) => c.toBlob(r, 'image/webp', .85));
    const id = crypto.randomUUID(), eb = await encB(new Uint8Array(await w.arrayBuffer()));
    await stPut(id + '-v', eb);
    const o = { t: 'sav', u: crypto.randomUUID(), id, date: today(), sz: eb.length };
    S.sav.set(o.u, o); renderSaved(); storageBar(); await send(o);
  } catch (e) { setSt('could not save the drawing: ' + e.message, false); }
  btn.disabled = false;
};
function renderSaved() {
  const el = $('#saved'); if (!el) return; el.innerHTML = '';
  const list = [...S.sav.values()].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  if (!list.length) { el.innerHTML = '<small>nothing saved yet. press save to keep what is on the canvas.</small>'; return; }
  for (const o of list) {
    const d = document.createElement('div'); d.className = 'sv';
    const im = new Image(); im.alt = 'saved drawing ' + (o.date || ''); im.title = o.date || '';
    svUrl(o).then((u) => { im.src = u; }).catch(() => { im.alt = '⚠'; });
    im.onclick = async () => { $('#lb2').dataset.stickerKey = 'saved:' + o.id; $('#lbCap').textContent = 'saved drawing · ' + (o.date || ''); $('#lbImg').src = im.src; $('#lb2').showModal(); renderStk(); };
    const x = document.createElement('button'); x.type = 'button'; x.className = 'svx'; x.textContent = '×'; x.title = 'remove';
    x.onclick = () => { if (!confirm('Remove this saved drawing for both of you?')) return; S.sav.delete(o.u); renderSaved(); storageBar(); send({ t: 'sav', u: o.u, del: 1 }); };
    d.append(im, x); el.append(d);
  }
}

/* ---------- stickers: document-wide placement saved on this device and shared when live ---------- */
let curView = 'home';
let stickerLayer, stickerEditLayer;
const stickerEditPositions = new WeakMap();
const place = (wrap, s) => {
  const edit = wrap.parentElement === stickerEditLayer && stickerEditPositions.get(wrap);
  wrap.style.left = edit ? edit.x + '%' : s.anchor ? s.anchor.x * 100 + '%' : s.x + '%';
  wrap.style.top = edit ? edit.y + 'px' : s.anchor ? s.anchor.y * 100 + '%' : s.y + 'px';
  wrap.style.width = (s.z || 6) + 'rem'; wrap.style.transform = `translate(-50%,-50%) rotate(${s.r || 0}deg)`;
};
function saveSticker(s) { keepStk(); if (live) send(s); }
function stickerViewVisible(s) {
  return s.v === curView;
}
function setStickerEditPosition(wrap, x, y) {
  const bounds = stickerLayer.getBoundingClientRect();
  stickerEditPositions.set(wrap, { x: (x + scrollX - bounds.left) / bounds.width * 100, y: y + scrollY });
}
function editSticker(wrap, s) {
  const rect = wrap.getBoundingClientRect();
  setStickerEditPosition(wrap, rect.left + rect.width / 2, rect.top + rect.height / 2);
  stickerEditLayer.append(wrap);
  wrap.classList.add('selected');
  place(wrap, s);
}
function stopEditingSticker(wrap) {
  if (!wrap || !wrap.classList.contains('selected')) return;
  const s = S.stk.get(wrap.querySelector('.stk')?.dataset.u);
  if (!s) return;
  wrap.classList.remove('selected');
  stickerEditPositions.delete(wrap);
  const target = stickerTarget(s), parent = target || stickerLayer;
  parent.append(wrap);
  place(wrap, s);
  wrap.hidden = !stickerViewVisible(s) || !!(s.anchor && !stickerTargetOpen(s, target));
}
function stickerTarget(s) {
  const a = s.anchor; if (!a) return null;
  if (a.id === 'canvas') return $('#cvWrap');
  if (a.id === 'drawing') {
    const dialog = $('#lb2');
    if (dialog.open && dialog.dataset.stickerKey === a.key) return $('#lbImageWrap');
    return [...document.querySelectorAll('.frp[data-sticker-key]')].find((el) => el.dataset.stickerKey === a.key) || null;
  }
  if (a.id === 'gift' || a.id === 'paper') {
    const gift = $('#gift');
    if (gift.dataset.stickerKey !== a.key) return null;
    return a.id === 'paper' ? gift.querySelector('.paper') : gift;
  }
  if (a.id === 'lb2' && $('#lb2').dataset.stickerKey !== a.key) return null;
  return document.getElementById(a.id);
}
function stickerTargetOpen(s, target) {
  if (!target || target.hidden || target.closest('[hidden]')) return false;
  const id = s.anchor.id;
  if (id === 'paint' || id === 'canvas') return $('#paint').classList.contains('open');
  if (id === 'drawing') return target === $('#lbImageWrap')
    ? $('#lb2').open && $('#lb2').dataset.stickerKey === s.anchor.key
    : curView === 'gallery';
  if (id === 'mcBook') return !target.hidden;
  if (id === 'lb2') return target.open;
  return true;
}
function anchorForPoint(x, y) {
  const canvas = $('#cv'), canvasRect = canvas.getBoundingClientRect();
  if (x >= canvasRect.left && x <= canvasRect.right && y >= canvasRect.top && y <= canvasRect.bottom) {
    return { id: 'canvas', x, y, target: $('#cvWrap') };
  }
  const wrap = document.elementFromPoint(x, y);
  if (!wrap) return null;
  const cvWrap = wrap.closest('#cvWrap');
  if (cvWrap) return { id: 'canvas', x, y, target: cvWrap };
  const drawing = wrap.closest('.frp[data-sticker-key]');
  if (drawing) return { id: 'drawing', key: drawing.dataset.stickerKey, x, y, target: drawing };
  const lightboxImage = wrap.closest('#lbImageWrap');
  const lightboxKey = $('#lb2').dataset.stickerKey || '';
  if (lightboxImage && lightboxKey.startsWith('gallery:')) {
    return { id: 'drawing', key: lightboxKey, x, y, target: lightboxImage };
  }
  const paper = wrap.closest('#gift .paper');
  if (paper) return { id: 'paper', key: $('#gift').dataset.stickerKey, x, y, target: paper };
  for (const id of ['music', 'paint', 'lb2', 'mcBook', 'mcPanel']) {
    const target = wrap.closest('#' + id);
    if (target) return { id, key: id === 'lb2' ? target.dataset.stickerKey : undefined, x, y, target };
  }
  const gift = wrap.closest('#gift');
  if (gift && !gift.hidden) return { id: 'gift', key: gift.dataset.stickerKey, x, y, target: gift };
  const app = wrap.closest('#app');
  if (app) return { id: 'app', x, y, target: app };
  return null;
}
function attachStickerAt(s, wrap, x, y) {
  const wasHidden = wrap.hidden; wrap.hidden = true;
  const area = anchorForPoint(x, y);
  wrap.hidden = wasHidden;
  if (area && area.target) {
    const r = area.target.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
    const centerX = wr.left + wr.width / 2, centerY = wr.top + wr.height / 2;
    s.anchor = { id: area.id, key: area.key, x: Math.max(0, Math.min(1, (centerX - r.left) / r.width)), y: Math.max(0, Math.min(1, (centerY - r.top) / r.height)) };
  } else {
    s.anchor = null;
  }
  place(wrap, s);
}
function stickerGesture(control, wrap, s, mode, e, direction) {
  e.preventDefault(); e.stopPropagation();
  $$('.stk-wrap.selected').forEach((selected) => { if (selected !== wrap) selected.classList.remove('selected'); });
  const rect = wrap.getBoundingClientRect(), cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
  if (wrap.parentElement !== stickerEditLayer) {
    setStickerEditPosition(wrap, cx, cy);
    stickerEditLayer.append(wrap);
    place(wrap, s);
  }
  wrap.classList.add('selected');
  control.setPointerCapture(e.pointerId);
  const startX = e.clientX, startY = e.clientY, startSize = s.z || 6, startRotation = s.r || 0;
  const bounds = stickerLayer.getBoundingClientRect();
  const startXpct = (cx + scrollX - bounds.left) / bounds.width * 100, startYpx = cy + scrollY;
  const startAngle = Math.atan2(startY - cy, startX - cx) * 180 / Math.PI;
  let moved = false;
  control.onpointermove = (ev) => {
    if (!control.hasPointerCapture(ev.pointerId)) return;
    if (mode === 'move') {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 2) moved = true;
      if (moved) s.anchor = null;
      s.x = Math.max(0, Math.min(100, startXpct + (ev.clientX - startX) / bounds.width * 100));
      s.y = Math.max(0, Math.min(document.documentElement.scrollHeight, startYpx + ev.clientY - startY));
      stickerEditPositions.set(wrap, { x: s.x, y: s.y });
    } else if (mode === 'resize') {
      const sx = direction.includes('w') ? -1 : 1, sy = direction.includes('n') ? -1 : 1;
      const change = ((ev.clientX - startX) * sx + (ev.clientY - startY) * sy) / Math.sqrt(2) / 16;
      s.z = Math.max(2, Math.min(18, startSize + change));
    } else {
      const angle = Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180 / Math.PI;
      s.r = startRotation + angle - startAngle;
    }
    place(wrap, s);
  };
  const finish = (ev) => {
    if (control.hasPointerCapture(ev.pointerId)) control.releasePointerCapture(ev.pointerId);
    control.onpointermove = null; control.onpointerup = null; control.onpointercancel = null;
    if (mode === 'move' && moved) attachStickerAt(s, wrap, ev.clientX, ev.clientY);
    saveSticker(s);
  };
  control.onpointerup = finish; control.onpointercancel = finish;
}
function renderStk() {
  let migrated = false;
  S.stk.forEach((s, u) => {
    if (!stickerLayer || !s.i) return;
    if (!s.v) { s.v = 'home'; s.p = 1; migrated = true; }
    if (!s.p) {
      const oldView = document.querySelector('#v-' + s.v);
      if (oldView && oldView.hidden) return;
      if (oldView) s.y += oldView.getBoundingClientRect().top + scrollY;
      s.p = 1; migrated = true;
    }
    if (s.v === 'gallery' && !s.anchor && !s._drawingChecked && curView === 'gallery') {
      s._drawingChecked = true;
      const bounds = stickerLayer.getBoundingClientRect();
      const x = bounds.left + bounds.width * s.x / 100, y = s.y - scrollY;
      const hit = document.elementFromPoint(x, y), drawing = hit && hit.closest('.frp[data-sticker-key]');
      if (drawing) {
        const rect = drawing.getBoundingClientRect();
        s.anchor = {
          id: 'drawing',
          key: drawing.dataset.stickerKey,
          x: Math.max(0, Math.min(1, (x - rect.left) / rect.width)),
          y: Math.max(0, Math.min(1, (y - rect.top) / rect.height)),
        };
      }
      migrated = true;
    }
    const target = stickerTarget(s), parent = target || stickerLayer;
    let el = document.querySelector(`.stk[data-u="${u}"]`);
    if (!el) {
      const wrap = document.createElement('div'); wrap.className = 'stk-wrap';
      el = new Image(); el.className = 'stk'; el.draggable = false; el.alt = 'sticker'; el.dataset.u = u;
      el.onpointerdown = (e) => stickerGesture(el, wrap, s, 'move', e);
      const bounds = document.createElement('span'); bounds.className = 'stk-bounds'; bounds.setAttribute('aria-hidden', 'true');
      const rotate = document.createElement('button'); rotate.type = 'button'; rotate.className = 'stk-rotate'; rotate.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 6A5.5 5.5 0 1 0 14 9" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M10.5 2.5 14 6l-4.8.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'; rotate.title = 'rotate sticker'; rotate.setAttribute('aria-label', 'rotate sticker');
      rotate.onpointerdown = (e) => stickerGesture(rotate, wrap, s, 'rotate', e);
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'stk-remove'; remove.textContent = '×'; remove.title = 'remove sticker'; remove.setAttribute('aria-label', 'remove sticker');
      remove.onclick = () => { S.stk.delete(u); keepStk(); if (live) send({ t: 'stk', u, del: 1 }); renderStk(); };
      wrap.append(el, bounds, rotate, remove);
      for (const corner of ['nw', 'ne', 'sw', 'se']) {
        const handle = document.createElement('button'); handle.type = 'button'; handle.className = 'stk-handle ' + corner; handle.title = 'resize sticker'; handle.setAttribute('aria-label', 'resize sticker');
        handle.onpointerdown = (e) => stickerGesture(handle, wrap, s, 'resize', e, corner);
        wrap.append(handle);
      }
      parent.append(wrap);
      blob(s.i + '-s').then((x) => { el.src = x; }).catch(() => wrap.remove());
    }
    const wrap = el.parentElement;
    if (wrap.classList.contains('selected')) {
      if (wrap.parentElement !== stickerEditLayer) stickerEditLayer.append(wrap);
      if (s.anchor && target && stickerTargetOpen(s, target)) {
        const r = target.getBoundingClientRect(), bounds = stickerLayer.getBoundingClientRect();
        const x = r.left + s.anchor.x * r.width, y = r.top + s.anchor.y * r.height;
        stickerEditPositions.set(wrap, { x: (x + scrollX - bounds.left) / bounds.width * 100, y: y + scrollY });
      }
    } else if (wrap.parentElement !== parent) parent.append(wrap);
    wrap.hidden = !stickerViewVisible(s) || !!(s.anchor && !stickerTargetOpen(s, target));
    place(wrap, s);
  });
  if (migrated) keepStk();
  $$('.stk').forEach((el) => { if (!S.stk.has(el.dataset.u)) el.closest('.stk-wrap').remove(); });
}
function stickerAt(x, y) {
  return $$('.stk').reverse().find((im) => {
    const s = S.stk.get(im.dataset.u), r = im.getBoundingClientRect();
    return s && stickerViewVisible(s) && !im.closest('.stk-wrap').hidden &&
      x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  });
}
document.addEventListener('dblclick', (e) => {
  const hit = stickerAt(e.clientX, e.clientY);
  if (!hit) return;
  e.preventDefault(); e.stopImmediatePropagation();
  $$('.stk-wrap.selected').forEach((w) => stopEditingSticker(w));
  editSticker(hit.closest('.stk-wrap'), S.stk.get(hit.dataset.u));
}, true);
function buildPalette() {
  const p = $('#palette'); p.innerHTML = '';
  if (!manifest.stickers.length) { p.innerHTML = '<small>no stickers yet: put PNGs in content/stickers/ and run the build</small>'; return; }
  for (const st of manifest.stickers) {
    const b = document.createElement('button'), im = new Image(); im.alt = 'sticker'; b.append(im); blob(st.id + '-s').then((x) => { im.src = x; });
    b.onclick = () => {
      const s = { t: 'stk', u: crypto.randomUUID(), v: curView, p: 1, i: st.id, x: 40 + Math.random() * 20,
        y: scrollY + innerHeight * .45,
        r: Math.round(Math.random() * 30 - 15), z: 6 };
      if ($('#paint').classList.contains('open')) s.anchor = { id: 'canvas', x: .5, y: .5 };
      S.stk.set(s.u, s); renderStk(); saveSticker(s);
    };
    p.append(b);
  }
}

/* ---------- local songs: audio and covers are decrypted only when selected ---------- */
function initSongs() {
  const list = manifest.songs || [];
  if (!list.length) return;
  const player = $('#music'), tab = $('#musicTab'), audio = $('#songAudio'), select = $('#songSelect'), cover = $('#songCover');
  const seek = $('#songSeek'), currentTime = $('#songCurrentTime'), durationTime = $('#songDuration');
  $('#songCount').textContent = `${list.length} songs`;
  tab.hidden = false;
  tab.onclick = () => { player.hidden = false; tab.hidden = true; renderStk(); };
  $('#musicClose').onclick = () => { player.hidden = true; tab.hidden = false; renderStk(); };
  list.forEach((song, i) => { const o = document.createElement('option'); o.value = i; o.textContent = song.title; select.append(o); });
  let current = null, audioUrl = null;
  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
    return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  }
  function updateProgress() {
    const duration = audio.duration;
    const hasDuration = Number.isFinite(duration) && duration > 0;
    const position = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    seek.disabled = !hasDuration;
    seek.value = hasDuration ? String(Math.round(position / duration * 1000)) : '0';
    currentTime.textContent = formatTime(position);
    durationTime.textContent = formatTime(duration);
  }
  async function choose(index, autoplay) {
    const song = list[index]; current = song; audio.pause(); audio.removeAttribute('src'); audio.load();
    updateProgress();
    if (audioUrl) { URL.revokeObjectURL(audioUrl); audioUrl = null; }
    $('#songTitle').textContent = song.title;
    $('#songStatus').textContent = 'from our little playlist';
    cover.removeAttribute('src'); cover.hidden = !song.cover;
    if (song.cover) {
      blob(song.cover + '-sc').then((src) => { if (current === song) cover.src = src; })
        .catch((error) => { if (current === song) cover.hidden = true; console.error('Could not load song cover', error); });
    }
    if (autoplay && current === song) await play();
  }
  async function play() {
    const song = current;
    if (!song) return;
    try {
      if (!audio.src) {
        const bytes = await dec(song.id + '.enc');
        if (current !== song) return;
        audioUrl = URL.createObjectURL(new Blob([bytes], { type: song.mime || 'audio/mpeg' }));
        audio.src = audioUrl;
      }
      await audio.play(); $('#songStatus').textContent = 'now playing';
    } catch (error) {
      if (error.name === 'NotAllowedError' && audio.src) $('#songStatus').textContent = 'ready — press play again';
      else { $('#songStatus').textContent = 'could not play this song'; console.error('Could not play song', error); }
    }
  }
  select.onchange = () => choose(Number(select.value), false);
  $('#songPlay').onclick = () => { if (audio.paused) play(); else audio.pause(); };
  $('#songNext').onclick = () => { const i = (select.selectedIndex + 1) % list.length; select.value = i; choose(i, true); };
  $('#songStop').onclick = () => { audio.pause(); audio.currentTime = 0; $('#songStatus').textContent = 'stopped'; };
  seek.oninput = () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = Number(seek.value) / 1000 * audio.duration;
      updateProgress();
    }
  };
  audio.ontimeupdate = updateProgress;
  audio.onloadedmetadata = updateProgress;
  audio.ondurationchange = updateProgress;
  audio.onplay = () => {
    document.body.classList.add('is-playing');
    $('#songStatus').textContent = 'now playing';
    $('#songPlay').textContent = 'pause';
    $('#songPlay').setAttribute('aria-label', 'pause song');
  };
  audio.onpause = () => {
    document.body.classList.remove('is-playing');
    $('#songPlay').textContent = 'play';
    $('#songPlay').setAttribute('aria-label', 'play song');
    if (audio.currentTime > 0) $('#songStatus').textContent = 'paused';
  };
  audio.onended = () => {
    document.body.classList.remove('is-playing');
    $('#songStatus').textContent = 'finished';
    $('#songPlay').textContent = 'play';
    $('#songPlay').setAttribute('aria-label', 'play song');
    updateProgress();
  };
  audio.onerror = () => { document.body.classList.remove('is-playing'); $('#songStatus').textContent = 'could not play this song'; };
  select.value = '0'; choose(0, false);
}

/* ---------- home + little details ---------- */
function home() {
  const h = new Date().getHours(), m = manifest;
  $('#hello').textContent = h < 5 ? 'still up?' : h < 12 ? 'good morning' : h < 18 ? 'hi there' : 'good evening';
  const notes = C.notes || [];
  $('#note').textContent = notes.length ? '“' + notes[Math.floor(Date.now() / 864e5) % notes.length] + '”' : 'a quiet place for everything we want to keep.';
  $('#homeDrawingsCount').textContent = `${imagesFor('gallery').length} files`;
  const days = [];
  if (C.since) days.push(`${Math.floor((Date.now() - new Date(C.since)) / 864e5)} days of us 💜`);
  $('#days').textContent = days.join('  ·  ');
  const birthdayCountdown = $('#birthdayCountdown'), birthdayDate = $('#birthdayDate');
  const birthday = /^(\d{1,2})-(\d{1,2})$/.exec(C.birthday || '');
  const month = birthday ? Number(birthday[1]) : 0, date = birthday ? Number(birthday[2]) : 0;
  const checkDate = birthday && new Date(2000, month - 1, date);
  if (!birthday || checkDate.getMonth() !== month - 1 || checkDate.getDate() !== date) {
    birthdayCountdown.textContent = 'ideas welcome';
    birthdayDate.textContent = 'Add a birthday date in docs/config.js when you’re ready.';
  } else {
    const now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let year = now.getFullYear(), next;
    do { next = new Date(year++, month - 1, date); }
    while (next.getMonth() !== month - 1 || next.getDate() !== date || next < today);
    const left = Math.round((next - today) / 864e5);
    birthdayCountdown.textContent = left ? `${left} days to go` : 'It’s birthday time!';
    birthdayDate.textContent = `Next up: ${next.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`;
  }
  const featuredDrawing = imagesFor('gallery')[0], image = $('#heroFeaturedImg');
  image.hidden = !featuredDrawing;
  $('#heroImgTag').textContent = featuredDrawing ? [featuredDrawing.title, featuredDrawing.date].filter(Boolean).join(' · ') : 'our favorite frame';
  if (featuredDrawing) {
    image.alt = featuredDrawing.title || 'A drawing from our gallery';
    imgUrl(featuredDrawing, '-t').then((url) => { image.src = url; })
      .catch((error) => { image.hidden = true; console.warn('Could not load the featured drawing', error); });
  } else {
    image.removeAttribute('src');
  }
  renderHomeGallery();
  renderHomeNonsense();
  storageBar();
}
function renderHomeGallery() {
  const host = $('#homeGalleryPreview');
  if (!host || !manifest) return;
  host.replaceChildren();
  const items = imagesFor('gallery').slice(0, 2);
  if (!items.length) {
    const empty = document.createElement('button');
    empty.type = 'button'; empty.dataset.view = 'gallery'; empty.className = 'home-polaroid flex min-h-36 items-center justify-center text-2xl text-majorelle';
    empty.onclick = () => switchView('gallery');
    empty.textContent = '+';
    const caption = document.createElement('span'); caption.className = 'absolute bottom-3 z-10 font-mono text-[10px] text-ink'; caption.textContent = 'add a drawing';
    empty.append(caption); host.append(empty); return;
  }
  items.forEach((it) => {
    const card = document.createElement('button'), image = new Image(), caption = document.createElement('span');
    card.type = 'button'; card.dataset.view = 'gallery'; card.className = 'home-polaroid';
    card.onclick = () => switchView('gallery');
    image.alt = it.title || 'Gallery drawing'; image.loading = 'lazy';
    caption.className = 'home-caption'; caption.textContent = it.title || 'untitled';
    card.append(image, caption); host.append(card);
    imgUrl(it, '-t').then((url) => { image.src = url; })
      .catch((error) => { image.alt = 'Could not load drawing'; console.warn('Could not load a home gallery preview', error); });
  });
}
function renderHomeNonsense() {
  const host = $('#nonsense-pill-list');
  if (!host || !manifest) return;
  const saved = [...S.nns.values()].slice(-4).reverse();
  const photos = imagesFor('screenshots').slice(0, 4);
  host.replaceChildren();
  const form = document.createElement('form'), input = document.createElement('input'), submit = document.createElement('button'), icon = document.createElement('span'), status = document.createElement('p');
  form.className = 'easter-egg-form';
  input.type = 'text'; input.maxLength = 80; input.autocomplete = 'off'; input.spellcheck = false;
  input.placeholder = 'search a little secret…'; input.setAttribute('aria-label', 'Try an easter egg code');
  icon.textContent = '⌕'; icon.setAttribute('aria-hidden', 'true');
  submit.type = 'submit'; submit.textContent = '↗'; submit.setAttribute('aria-label', 'Try code');
  status.className = 'easter-egg-status'; status.setAttribute('role', 'status'); status.hidden = true;
  form.append(icon, input, submit);
  form.onsubmit = (event) => {
    event.preventDefault();
    const code = input.value.trim().toLocaleLowerCase();
    const eggs = C.easterEggs && typeof C.easterEggs === 'object' && !Array.isArray(C.easterEggs) ? C.easterEggs : {};
    const match = Object.entries(eggs).find(([word]) => word.trim().toLocaleLowerCase() === code);
    if (match && typeof match[1] === 'string' && match[1].trim()) {
      status.hidden = true;
      input.value = '';
      openNonsenseNote('A little secret', match[1]);
    } else {
      status.textContent = Object.keys(eggs).length ? 'Nothing tucked away under that word yet.' : 'No little codes set up yet — more secrets later.';
      status.hidden = false;
    }
  };
  host.append(form, status);
  const entries = saved.length ? saved.map((n) => ({ title: n.text, open: () => openNonsenseNote('Saved thought', n.text) }))
    : photos.map((p) => ({ title: p.title || 'saved moment', open: () => switchView('screenshots') }));
  const colors = ['pill-alice', 'pill-wisteria', 'pill-majorelle', 'pill-orchid'];
  entries.forEach((entry, i) => {
    const button = document.createElement('button'), marker = document.createElement('span'), text = document.createElement('span');
    button.type = 'button'; button.className = `w-full ${colors[i % colors.length]} flex items-center gap-3 rounded-full px-4 py-3 text-left text-xs shadow-sm transition-transform hover:translate-x-1`;
    marker.className = 'shrink-0 font-bold'; marker.textContent = '♡';
    text.className = 'truncate font-semibold'; text.textContent = entry.title;
    button.append(marker, text); button.onclick = entry.open; host.append(button);
  });
}
function showModal(title, content) {
  $('#modalTitle').textContent = title;
  const body = $('#modalBody'); body.replaceChildren();
  if (typeof content === 'string') body.textContent = content;
  else body.append(content);
  $('#modalBackdrop').classList.remove('hidden');
}
function closeModal() { $('#modalBackdrop').classList.add('hidden'); }
function openNonsenseNote(title, text) {
  const p = document.createElement('p');
  p.className = 'rounded-2xl border border-majorelle/15 bg-white/80 p-4 font-hand text-2xl leading-snug text-ink';
  p.textContent = text;
  showModal(title, p);
}
function addNewNonsensePrompt() {
  const form = document.createElement('form'), input = document.createElement('textarea'), button = document.createElement('button');
  form.className = 'grid gap-3'; input.rows = 4; input.maxLength = 500; input.required = true;
  input.placeholder = 'write a little thought...'; input.className = 'w-full rounded-xl border border-majorelle/25 bg-white p-3 text-sm text-ink';
  button.type = 'submit'; button.className = 'rounded-xl bg-majorelle px-4 py-2.5 text-sm font-semibold text-white hover:bg-orchid'; button.textContent = 'save to our corner';
  form.append(input, button);
  form.onsubmit = (e) => { e.preventDefault(); saveNonsense(input.value); };
  showModal('Add a bit of nonsense', form); input.focus();
}
function saveNonsense(text) {
  const value = (text || '').trim().slice(0, 500);
  if (!value) return;
  const item = { t: 'nns', u: crypto.randomUUID(), text: value, when: today() };
  S.nns.set(item.u, item); keepNns(); renderNonsense(); renderHomeNonsense(); closeModal();
  if (live) send(item);
}
function renderNonsense() {
  const board = $('#nonsense-board');
  if (!board) return;
  board.querySelectorAll('[data-user-note]').forEach((el) => el.remove());
  [...S.nns.values()].forEach((note, i) => {
    const card = document.createElement('article'), del = document.createElement('button'), stamp = document.createElement('div'), label = document.createElement('span'), marker = document.createElement('span'), text = document.createElement('p');
    card.className = 'sticky space-y-1.5 p-4'; card.dataset.userNote = '1'; card.style.transform = `rotate(${i % 2 ? .9 : -.8}deg)`;
    del.type = 'button'; del.className = 'del'; del.title = 'Delete this thought'; del.setAttribute('aria-label', 'Delete this thought'); del.textContent = '×';
    del.onclick = () => { if (!confirm('Delete this note for both of you?')) return; S.nns.delete(note.u); keepNns(); renderNonsense(); renderHomeNonsense(); if (live) send({ t: 'nndel', u: note.u }); };
    stamp.className = 'flex items-center justify-between pr-6 font-mono text-[10px] text-dusk'; label.textContent = `NEW ENTRY · ${note.when || ''}`; marker.textContent = '♡'; stamp.append(label, marker);
    text.className = 'font-hand text-2xl leading-snug text-ink'; text.textContent = note.text;
    card.append(del, stamp, text); board.prepend(card);
  });
}
function randomThought() {
  const thoughts = [
    'the moon looks better when someone is thinking about the same one.',
    'tiny rituals > big plans. keep the tiny ones.',
    'if a day was only quiet, it still counts.',
    'save the song that sounds like the evening.',
    'sunsets are just the sky showing off for whoever is looking.'
  ];
  const thought = thoughts[Math.floor(Math.random() * thoughts.length)];
  const wrap = document.createElement('div'), p = document.createElement('p'), button = document.createElement('button');
  wrap.className = 'grid gap-3'; p.className = 'rounded-2xl border border-majorelle/15 bg-white/80 p-4 font-hand text-2xl leading-snug text-ink'; p.textContent = thought;
  button.type = 'button'; button.className = 'rounded-xl bg-majorelle px-4 py-2.5 text-sm font-semibold text-white hover:bg-orchid'; button.textContent = 'keep this thought'; button.onclick = () => saveNonsense(thought);
  wrap.append(p, button); showModal('A random thought', wrap);
}
function openWishesModal() {
  const wrap = document.createElement('div'), list = document.createElement('div'), form = document.createElement('form'), input = document.createElement('input'), add = document.createElement('button');
  wrap.className = 'space-y-3';
  list.className = 'space-y-2';
  if (!wishes.length) { const empty = document.createElement('p'); empty.className = 'rounded-xl bg-white/80 p-3 text-sm text-dusk'; empty.textContent = 'No wishes written down yet.'; list.append(empty); }
  wishes.forEach((wish, i) => {
    const row = document.createElement('div'), label = document.createElement('span'), remove = document.createElement('button');
    row.className = 'flex items-center gap-3 rounded-xl border border-majorelle/15 bg-white/80 p-3 text-sm text-ink';
    label.className = 'flex-1'; label.textContent = wish;
    remove.type = 'button'; remove.className = 'rounded-full px-2 text-dusk hover:bg-blush hover:text-white'; remove.textContent = '×'; remove.setAttribute('aria-label', 'Remove wish');
    remove.onclick = () => { wishes.splice(i, 1); ls.set('pp-wishes', JSON.stringify(wishes)); openWishesModal(); };
    row.append(label, remove); list.append(row);
  });
  form.className = 'flex gap-2'; input.maxLength = 180; input.required = true; input.placeholder = 'add a little wish...'; input.className = 'min-w-0 flex-1 rounded-xl border border-majorelle/25 bg-white px-3 py-2 text-sm text-ink';
  add.type = 'submit'; add.className = 'rounded-xl bg-majorelle px-4 py-2 text-sm font-semibold text-white'; add.textContent = 'add';
  form.append(input, add);
  form.onsubmit = (e) => { e.preventDefault(); const value = input.value.trim(); if (!value) return; wishes.push(value); ls.set('pp-wishes', JSON.stringify(wishes)); openWishesModal(); };
  wrap.append(list, form); showModal('Our wishes', wrap);
}
function tickClock() {
  const time = new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).toLowerCase();
  $('#clockChip').textContent = '◷ ' + time;
  $('#heroClock').textContent = time + ' // 6A4DD4';
}
function toggleBlinds() {
  const down = document.body.classList.toggle('blinds-down');
  $('#blindsBtn').textContent = down ? '☰ open the blinds' : '☰ pull the blinds';
}
function rain(list) {
  for (let i = 0; i < 28; i++) setTimeout(() => {
    const s = document.createElement('span'); s.className = 'fall'; s.textContent = list[i % list.length]; s.style.left = Math.random() * 98 + 'vw'; document.body.append(s); setTimeout(() => s.remove(), 3200);
  }, i * 90);
}
$('#logo').onclick = () => rain(['💜', '🌿', '🌼']);                      // click the title
const code = 'ArrowUp,ArrowUp,ArrowDown,ArrowDown,ArrowLeft,ArrowRight,ArrowLeft,ArrowRight'.split(','); let ki = 0;
addEventListener('keydown', (e) => { ki = e.key === code[ki] ? ki + 1 : 0; if (ki === code.length) { ki = 0; rain(['🐸', '🍄', '🦋', '🌙']); } }); // secret
const title = document.title; document.addEventListener('visibilitychange', () => { if ($('#app').hidden) return; document.title = document.hidden ? 'come back 🌙' : 'A Little Place'; });

/* ---------- start ---------- */
const D = {};
function warnDecor(message, error) {
  let e = $('#decorSt');
  if (!e) { e = document.createElement('small'); e.id = 'decorSt'; $('header').after(e); }
  e.textContent = message;
  e.style.color = '#b0245a';
  if (error) console.error(message, error);
}
async function decorate() {
  const root = document.documentElement;
  if (!manifest.decor.bg) warnDecor('Your custom background is not in this build. Run npm.cmd run build, then refresh.');
  for (const [name, id] of Object.entries(manifest.decor)) {
    try {
      const u = await blob(id + '-d'); D[name] = u;
      root.style.setProperty('--d-' + name, `url(${u})`); root.classList.add('has-' + name);
      if (name === 'bow') root.style.setProperty('--bow', `url(${u})`);
    } catch (error) { warnDecor(`Could not load the "${name}" decoration. Run npm.cmd run build and refresh.`, error); }
  }
}
let started = false;
async function start() {
  $('#app').hidden = false; document.title = 'A Little Place';
  if (started) return;
  started = true;
  document.body.dataset.theme = 'home';
  await decorate();
  $('#lf').value = ls.get('pp-from') || ''; buildPalette();
  stickerLayer = document.createElement('div'); stickerLayer.id = 'stickerLayer';
  stickerEditLayer = document.createElement('div'); stickerEditLayer.id = 'stickerEditLayer';
  document.body.append(stickerLayer, stickerEditLayer);
  $('#trayBtn').onclick = () => { const b = $('#trayBox'); b.hidden = !b.hidden; };
  document.addEventListener('pointerdown', (e) => {
    const selected = $('.stk-wrap.selected');
    if (selected && !selected.contains(e.target)) stopEditingSticker(selected);
  });
  const targets = new Set(['music', 'paint', 'gift', 'mcPanel', 'mcBook', 'lb2']);
  new MutationObserver((changes) => {
    if (changes.some((change) => targets.has(change.target.id))) renderStk();
  }).observe(document.body, { attributes: true, attributeFilter: ['class', 'hidden', 'open'], subtree: true });
  $('#paint').addEventListener('transitionend', renderStk);
  initSongs(); renderStk();
  window.addEventListener('scroll', () => {
    $$('.stk-wrap.selected').forEach((wrap) => {
      const s = S.stk.get(wrap.querySelector('.stk').dataset.u), target = s && stickerTarget(s);
      if (!s || !s.anchor || !target || !stickerTargetOpen(s, target)) return;
      const r = target.getBoundingClientRect(), bounds = stickerLayer.getBoundingClientRect();
      const x = r.left + s.anchor.x * r.width, y = r.top + s.anchor.y * r.height;
      stickerEditPositions.set(wrap, { x: (x + scrollX - bounds.left) / bounds.width * 100, y: y + scrollY });
      place(wrap, s);
    });
  }, { passive: true });
  window.addEventListener('resize', renderStk, { passive: true });
  if (!$('#liveSt')) { const st = document.createElement('small'); st.id = 'liveSt'; $('header').after(st); }
  const missing = ['url', 'key', 'email'].filter((name) => !C[name]);
  setSt(live ? 'live: connecting…' : `live is off: add ${missing.join(', ')} in docs/config.js`, live);
  home(); grid('gallery'); grid('screenshots'); renderLetters(); renderSaved(); renderNonsense(); tickClock(); setInterval(tickClock, 30000); window.mcInit && window.mcInit({ dec, manifest, D }); window.mcBoot && window.mcBoot(gifts().find((g) => g.kind === 'minecraft'), { dec, manifest, D });
  if (live) { $('#paintDock').hidden = false; $('#paintTab').hidden = false; mkUp('gallery'); poll(); setInterval(() => { if (!document.hidden) poll(); }, 8000); }
  else { $('#paintDock').hidden = true; $('#paintTab').hidden = true; $('#lform').closest('details').hidden = true; }
}
$('#lform').addEventListener('submit', (e) => {
  e.preventDefault();
  const o = { t: 'letter', u: crypto.randomUUID(), title: $('#lt').value.trim(), body: $('#lb').value.trim(), from: $('#lf').value.trim(), unlock: $('#lu').value, sent: today() };
  S.letters.set(o.u, o); renderLetters(); send(o); ls.set('pp-from', o.from); e.target.reset(); $('#lf').value = o.from;
});
$$('[data-view]').forEach((b) => b.addEventListener('click', () => {
  switchView(b.dataset.view);
}));
function switchView(name) {
  const views = ['home', 'gallery', 'screenshots', 'stuff'];
  if (!views.includes(name)) return;
  views.forEach((view) => { $('#v-' + view).hidden = view !== name; });
  $$('nav button[data-view]').forEach((button) => {
    const active = button.dataset.view === name;
    button.classList.toggle('on', active);
    button.classList.toggle('is-active', active);
  });
  curView = name;
  document.body.dataset.theme = ({ home: 'home', gallery: 'drawings', screenshots: 'nonsense', stuff: 'stuff' })[name];
  renderStk();
  if (curView === 'canvas') redraw();
  window.mcView && window.mcView(curView);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeModal(); });
$('#modalBackdrop').addEventListener('click', (event) => { if (event.target === $('#modalBackdrop')) closeModal(); });
$('#lbClose').onclick = () => $('#lb2').close();
$('#lb2').addEventListener('click', (e) => { if (e.target.id === 'lb2') $('#lb2').close(); });
$('#lb2').addEventListener('close', renderStk);
const stored = () => { try { return sessionStorage.getItem('pp') || localStorage.getItem('pp'); } catch { return null; } };
const toGate = (message = '') => {
  try { sessionStorage.removeItem('pp'); } catch {}
  try { localStorage.removeItem('pp'); } catch {}
  if (message) { try { sessionStorage.setItem('pp-error', message); } catch {} }
  location.replace('index.html');
};
async function attempt(pass) {
  $('#loadErr').hidden = true;
  try {
    await login(pass);
    await start();
  } catch (e) {
    if (e.name === 'OperationError') return toGate("that's not it, try again");
    $('#loadErr').hidden = false;
    $('#loadErr').textContent = "Couldn't load the site. Check your connection and try again.";
  }
}
$('#lock').onclick = () => toGate();
const saved = stored();
if (saved) attempt(saved);
else location.replace('index.html');
