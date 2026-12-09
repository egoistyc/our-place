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
const S = { letters: new Map(), stk: new Map(), str: new Map(), imgs: new Map(), sav: new Map(), frm: new Map(), hid: new Set(), last: 0, dirtyImg: false };
try { JSON.parse(ls.get('pp-frm') || '[]').forEach(([k, v]) => S.frm.set(k, v)); JSON.parse(ls.get('pp-hid') || '[]').forEach((k) => S.hid.add(k)); } catch {}   // frame colours + deleted drawings (also kept on this device)
const keepFrm = () => { ls.set('pp-frm', JSON.stringify([...S.frm])); ls.set('pp-hid', JSON.stringify([...S.hid])); };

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
  manifest.gifts ??= []; manifest.stickers ??= []; manifest.decor ??= {}; manifest.mc ??= {}; // older builds lack these
}

/* ---------- live sync: an encrypted, append-only log in Supabase ---------- */
function setSt(t, ok) { const e = $('#liveSt'); if (e) { e.textContent = t; e.style.color = ok ? 'var(--green)' : '#ff8aa1'; } }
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
  else if (o.t === 'stk') o.del ? S.stk.delete(o.u) : S.stk.set(o.u, o);
  else if (o.t === 'str') { if (!S.str.has(o.u)) S.str.set(o.u, o); }
  else if (o.t === 'undo') S.str.delete(o.u);
  else if (o.t === 'clr') S.str.clear();
  else if (o.t === 'img') { S.imgs.set(o.u, o); S.dirtyImg = true; }
  else if (o.t === 'sav') o.del ? S.sav.delete(o.u) : S.sav.set(o.u, o);
  else if (o.t === 'frm') { S.frm.set(o.id, o.c); S.dirtyImg = true; keepFrm(); }
  else if (o.t === 'hide') { S.hid.add(o.id); S.dirtyImg = true; keepFrm(); }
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
    if (rows.length) { redraw(); renderStk(); renderLetters(); renderSaved(); }
    if (S.dirtyImg) { S.dirtyImg = false; grid('gallery'); grid('screenshots'); storageBar(); }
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
  const section = $('#v-' + sec);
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
      S.imgs.set(o.u, o); grid(sec); storageBar(); await send(o);
      f.reset(); msg.textContent = 'added ✓';
    } catch (err) { msg.textContent = err.message; }
    btn.disabled = false;
  };
  section.prepend(f);
}
function storageBar() {
  const up = [...S.imgs.values(), ...S.sav.values()].reduce((n, o) => n + (o.sz || 0), 0), mb = (x) => (x / 1048576).toFixed(1);
  $('#store').value = manifest.used || 0; $('#store2').value = up;
  $('#storeTxt').textContent = `GitHub files: ${mb(manifest.used || 0)} MB of 1 GB · uploads: ${mb(up)} MB of about 1 GB (encrypted sizes)`;
}

/* ---------- galleries (her build + anything either of you uploaded) ---------- */
const ink = (h) => { const n = parseInt(h.slice(1), 16); return (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) > 150 ? '#14101f' : '#fff'; };
const imgUrl = (it, suf) => (imgUrl.c[it.id + suf] ??= it.up
  ? stGet(it.id + suf).then(decBytes).then((d) => URL.createObjectURL(new Blob([d], { type: it.mime || 'image/webp' })))
  : blob(it.id + suf));
imgUrl.c = {};
/* the window frame (decor "frame"): recoloured on a canvas, so any colour works */
const FRAME = { box: [86, 30, 1880, 2004], src: 2048, pink: '#e9c1d5' };   // where the window sits inside frame.png (pixels of the 2048 original)
const frameCache = {};
function rgb2hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0; let hh = 0;
  if (d) hh = (mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  return [(hh + 360) % 360, s, l];
}
const hex2hsl = (h) => { const n = parseInt(h.slice(1), 16); return rgb2hsl(n >> 16, (n >> 8) & 255, n & 255); };
function hsl2rgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
function frameUrl(color) {
  const key = color || 'orig';
  return (frameCache[key] ??= (async () => {
    const im = new Image(); im.src = D.frame; await im.decode();
    const k = im.naturalWidth / FRAME.src, [bx, by, bw, bh] = FRAME.box, cw = 520, ch = Math.round(cw * bh / bw);
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, bx * k, by * k, bw * k, bh * k, 0, 0, cw, ch);
    const id = x.getImageData(0, 0, cw, ch), p = id.data;
    let hasTransparency = false;
    for (let i = 3; i < p.length; i += 4) if (p[i] < 255) { hasTransparency = true; break; }
    if (!hasTransparency) {
      const seen = new Uint8Array(cw * ch), st = [], white = (i) => { const r = p[i * 4], g = p[i * 4 + 1], b = p[i * 4 + 2], mn = Math.min(r, g, b); return mn > 218 && Math.max(r, g, b) - mn < 16; };
      const push = (i) => { if (!seen[i] && white(i)) { seen[i] = 1; st.push(i); } };
      for (let i = 0; i < cw; i++) { push(i); push((ch - 1) * cw + i); } for (let j = 0; j < ch; j++) { push(j * cw); push(j * cw + cw - 1); }
      while (st.length) { const i = st.pop(), xx = i % cw; if (xx > 0) push(i - 1); if (xx < cw - 1) push(i + 1); if (i >= cw) push(i - cw); if (i < cw * (ch - 1)) push(i + cw); }
      for (let i = 0; i < cw * ch; i++) if (seen[i]) p[i * 4 + 3] = 0;
    }
    if (color) {                                                          // pink pixels get the new hue, shading is kept; the red X, black outline and white stay
      const [th, ts, tl] = hex2hsl(color), refL = .835, refS = .47;
      for (let i = 0; i < cw * ch; i++) {
        if (!p[i * 4 + 3]) continue;
        const [h, s, l] = rgb2hsl(p[i * 4], p[i * 4 + 1], p[i * 4 + 2]);
        if (s < .1 || h < 290 || h > 350) continue;
        const nl = tl <= refL ? l * tl / refL : 1 - (1 - l) * (1 - tl) / (1 - refL), ns = Math.min(1, s * ts / refS);
        const [r, g, b] = hsl2rgb(th, ns, Math.max(0, Math.min(1, nl))); p[i * 4] = r; p[i * 4 + 1] = g; p[i * 4 + 2] = b;
      }
    }
    x.putImageData(id, 0, 0);
    return URL.createObjectURL(await new Promise((r) => c.toBlob(r, 'image/png')));
  })());
}
const frameColor = (it) => S.frm.get(it.id) || (it.frame && it.frame.toLowerCase() !== '#9b6dff' ? it.frame : '');   // the old default purple means "leave it pink"

function framedTile(it, im, open) {
  const t = document.createElement('div'); t.className = 'tile fr';
  const w = document.createElement('div'); w.className = 'frw';
  const fi = new Image(); fi.className = 'frimg'; fi.alt = ''; fi.draggable = false;
  const paint = (c) => frameUrl(c).then((u) => { fi.src = u; });
  paint(frameColor(it));
  im.className = 'frpic'; im.onclick = open;
  const mk = (cls, title, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.title = title; b.setAttribute('aria-label', title); b.onclick = (e) => { e.stopPropagation(); fn(); }; return b; };
  const mx = mk('frmax', 'bigger', open);
  const del = mk('frx', 'delete this drawing', () => {
    if (!confirm('Delete "' + (it.title || 'this drawing') + '" for both of you?')) return;
    S.hid.add(it.id); keepFrm(); t.classList.add('gone'); setTimeout(() => { grid('gallery'); grid('screenshots'); storageBar(); }, 260); send({ t: 'hide', id: it.id });
  });
  const cap = document.createElement('div'); cap.className = 'cap';
  cap.innerHTML = '<span><b></b><small></small></span><label class="frcol" title="frame colour"><input type="color"></label>';
  cap.querySelector('b').textContent = it.title; cap.querySelector('small').textContent = it.date || '';
  const col = cap.querySelector('input'); col.value = frameColor(it) || FRAME.pink;
  let pending = 0; col.oninput = () => { cancelAnimationFrame(pending); pending = requestAnimationFrame(() => paint(col.value)); };
  col.onchange = () => { S.frm.set(it.id, col.value); keepFrm(); send({ t: 'frm', id: it.id, c: col.value }); };
  col.onclick = (e) => e.stopPropagation();
  w.append(fi, im, mx, del); t.append(w, cap); return t;
}
function grid(sec) {
  const el = $('#g-' + sec);
  const items = [...manifest[sec], ...[...S.imgs.values()].filter((o) => o.sec === sec).map((o) => ({ ...o, up: 1 }))].filter((o) => !S.hid.has(o.id)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  el.innerHTML = '';
  if (!items.length) { el.innerHTML = '<p class="empty">nothing here yet.</p>'; return; }
  const io = new IntersectionObserver((es) => es.forEach(async (e) => {
    if (!e.isIntersecting) return; io.unobserve(e.target);
    try { e.target.src = await imgUrl(e.target.itm, '-t'); } catch { e.target.alt = '⚠ could not load'; }
  }), { rootMargin: '200px' });
  for (const it of items) {
    const fr = it.frame || '#9b6dff', im = new Image(); im.alt = it.title; im.itm = it;
    const open = async () => {
      $('#lbImg').style.borderColor = S.frm.get(it.id) || fr;
      $('#lbCap').textContent = [it.title, it.date].filter(Boolean).join(' · ');
      $('#lbImg').src = im.src; $('#lb2').showModal();
      try { $('#lbImg').src = await imgUrl(it, '-f'); } catch {}
    };
    let b;
    if (D.frame) b = framedTile(it, im, open);
    else {
      b = document.createElement('button'); b.className = 'tile'; b.style.backgroundColor = fr; b.style.color = ink(fr);
      const cap = document.createElement('div'); cap.className = 'cap';
      cap.innerHTML = '<b></b><small></small>'; cap.firstChild.textContent = it.title; cap.lastChild.textContent = it.date || '';
      b.append(im, cap); b.onclick = open;
    }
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
  const v = $('#gift'); v.hidden = false; v.innerHTML = '<button class="x2" aria-label="close">×</button><h3></h3><div class="gb"></div>';
  v.classList.toggle('isletter', g.kind === 'letter');
  v.querySelector('h3').textContent = g.title;
  v.querySelector('.x2').onclick = () => { v.hidden = true; removeEventListener('keydown', wKey); };
  const gb = v.querySelector('.gb');
  if (sealed) gb.textContent = '🔒 this one opens on ' + g.unlock;
  else if (g.kind === 'letter') letter(g, gb);
  else if (g.kind === 'download') dl(g, gb);
  else if (g.kind === 'wordle') wordle(g, gb);
  else if (g.kind === 'minecraft' && window.mcGift) window.mcGift(g, gb, { dec, manifest, D });
  else if (g.kind === 'emerald' && window.mcWall) window.mcWall(g, gb, { dec, manifest, D });
  else gb.textContent = 'still empty… maybe later 🎁';
  v.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function letter(g, gb) {
  gb.innerHTML = '<button class="env" aria-label="open the letter">' + (D.envelope ? `<img src="${D.envelope}" alt="">` : ENV) + '<small>tap to open</small></button><div class="paper" hidden><div class="pb"></div><small></small></div>';
  gb.querySelector('.env').onclick = async () => {
    gb.querySelector('.env').hidden = true; const p = gb.querySelector('.paper'); p.hidden = false;
    p.querySelector('.pb').textContent = g.body ?? new TextDecoder().decode(await dec(g.file + '.enc'));
    p.querySelector('small').textContent = [g.from && 'from ' + g.from, g.sent || g.unlock].filter(Boolean).join(' · ');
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
const pt = (e) => { const r = cv.getBoundingClientRect(); return [Math.round((e.clientX - r.left) / r.width * 1000), Math.round((e.clientY - r.top) / r.height * 640)]; };
cv.onpointerdown = (e) => { if (!live) return; cv.setPointerCapture(e.pointerId); cur = { t: 'str', u: crypto.randomUUID(), c: pen.c, w: pen.w, who: me(), p: [pt(e)] }; };
cv.onpointermove = (e) => { if (!cur) return; const p = pt(e), l = cur.p.at(-1); if (Math.hypot(p[0] - l[0], p[1] - l[1]) < 3) return; cur.p.push(p); redraw(); drawStroke(cur); };
cv.onpointerup = () => { if (!cur) return; const s = cur; cur = null; S.str.set(s.u, s); redraw(); send(s); };
$('#swatches').innerHTML = ['#1b1330', '#7b6f95', '#b9b0cf', '#ff7ea8', '#ff9fd0', '#ffc2e0', '#ffd88a', '#fff08a', '#a6ea8b', '#8ceac8', '#7fb5ff', '#9b8cff', '#c9a2ff', '#ffffff'].map((c, i) => `<button class="sw${i ? '' : ' on'}" style="background:${c}" data-c="${c}" aria-label="colour ${c}"></button>`).join('');
$$('.sw').forEach((b) => b.onclick = () => { pen.c = b.dataset.c; $$('.sw').forEach((x) => x.classList.toggle('on', x === b)); });
$('#size').oninput = (e) => pen.w = +e.target.value;
$('#undo').onclick = () => { const mine = [...S.str.values()].filter((s) => s.who === me()).at(-1); if (!mine) return; S.str.delete(mine.u); redraw(); send({ t: 'undo', u: mine.u }); };
$('#clear').onclick = () => { if (!confirm('Clear the whole canvas for both of you?')) return; S.str.clear(); redraw(); send({ t: 'clr' }); };

$('#paintTab').onclick = () => { $('#paint').classList.toggle('open'); redraw(); };
$('#paintX').onclick = () => $('#paint').classList.remove('open');
/* saved drawings live inside the paint window (encrypted, shared), nothing is downloaded */
const svUrl = (o) => (svUrl.c[o.id] ??= stGet(o.id + '-v').then(decBytes).then((d) => URL.createObjectURL(new Blob([d], { type: 'image/webp' })))); svUrl.c = {};
$('#save').onclick = async () => {
  if (!live) return; const btn = $('#save'); btn.disabled = true;
  try {
    const c = document.createElement('canvas'); c.width = 1000; c.height = 640;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 1000, 640); x.drawImage(cv, 0, 0);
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
    im.onclick = async () => { $('#lbCap').textContent = 'saved drawing · ' + (o.date || ''); $('#lbImg').src = im.src; $('#lb2').showModal(); };
    const x = document.createElement('button'); x.type = 'button'; x.className = 'svx'; x.textContent = '×'; x.title = 'remove';
    x.onclick = () => { if (!confirm('Remove this saved drawing for both of you?')) return; S.sav.delete(o.u); renderSaved(); storageBar(); send({ t: 'sav', u: o.u, del: 1 }); };
    d.append(im, x); el.append(d);
  }
}

/* ---------- stickers: a tray in the corner; a sticker stays on the page where you put it ---------- */
let curView = 'home';
const place = (el, s) => { el.style.left = s.x + '%'; el.style.top = s.y + 'px'; el.style.width = (s.z || 6) + 'rem'; el.style.transform = `translate(-50%,-50%) rotate(${s.r || 0}deg)`; };
function wire(el, u) {
  el.onpointerdown = (e) => { el.setPointerCapture(e.pointerId); el.dragging = true; };
  el.onpointermove = (e) => {
    if (!el.dragging) return; const s = S.stk.get(u); if (!s) return;
    const r = el.parentElement.getBoundingClientRect();
    s.x = Math.min(100, Math.max(0, (e.clientX - r.left) / r.width * 100)); s.y = Math.max(0, e.clientY - r.top); place(el, s);
  };
  el.onpointerup = () => { el.dragging = false; const s = S.stk.get(u); if (s) send(s); };
  el.ondblclick = () => { S.stk.delete(u); renderStk(); send({ t: 'stk', u, del: 1 }); };
}
function renderStk() {
  S.stk.forEach((s, u) => {
    const par = $('#sl-' + (s.v || 'home')); if (!par || !s.i) return;
    let el = document.querySelector(`.stk[data-u="${u}"]`);
    if (!el) { el = new Image(); el.className = 'stk'; el.draggable = false; el.alt = ''; el.dataset.u = u; wire(el, u); blob(s.i + '-s').then((x) => { el.src = x; }).catch(() => el.remove()); }
    if (el.parentElement !== par) par.append(el);
    if (!el.dragging) place(el, s);
  });
  $$('.stk').forEach((el) => { if (!S.stk.has(el.dataset.u)) el.remove(); });
}
function buildPalette() {
  const p = $('#palette'); p.innerHTML = '';
  if (!manifest.stickers.length) { p.innerHTML = '<small>no stickers yet: put PNGs in content/stickers/ and run the build</small>'; return; }
  for (const st of manifest.stickers) {
    const b = document.createElement('button'), im = new Image(); im.alt = 'sticker'; b.append(im); blob(st.id + '-s').then((x) => { im.src = x; });
    b.onclick = () => {
      if (!live) return;
      const vw = $('#v-' + curView), top = vw.getBoundingClientRect().top;
      const y = Math.min(Math.max(innerHeight * 0.45 - top, 60), Math.max(vw.offsetHeight - 60, 60));
      const s = { t: 'stk', u: crypto.randomUUID(), v: curView, i: st.id, x: 25 + Math.random() * 50, y, r: Math.round(Math.random() * 30 - 15), z: 6 };
      S.stk.set(s.u, s); renderStk(); send(s);
    };
    p.append(b);
  }
}

/* ---------- home + little details ---------- */
function home() {
  const h = new Date().getHours(), m = manifest;
  $('#hello').textContent = (h < 5 ? 'still up? 🌙' : h < 12 ? 'good morning ☀️' : h < 18 ? 'hi there 🌿' : 'good evening 🌙') + ' welcome to our corner.';
  const notes = C.notes || [];
  if (notes.length) $('#note').textContent = '“' + notes[Math.floor(Date.now() / 864e5) % notes.length] + '”';
  $('#counts').textContent = `${m.gallery.length} drawings · ${m.screenshots.length} bits of nonsense · ${m.letters.length} letters`;
  const days = [];
  if (C.since) days.push(`${Math.floor((Date.now() - new Date(C.since)) / 864e5)} days of us 💜`);
  if (C.birthday) {
    const n = new Date(), [mo, d] = C.birthday.split('-').map(Number); let t = new Date(n.getFullYear(), mo - 1, d);
    if (t < new Date(n.getFullYear(), n.getMonth(), n.getDate())) t = new Date(n.getFullYear() + 1, mo - 1, d);
    const left = Math.round((t - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5);
    days.push(left ? `${left} days until the birthday 🎂` : 'HAPPY BIRTHDAY 🎂🎉');
  }
  $('#days').textContent = days.join('  ·  ');
  storageBar();
}
function fireflies() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = $('#ff'), x = c.getContext('2d'); let w, h;
  const rs = () => { w = c.width = innerWidth; h = c.height = innerHeight; }; rs(); addEventListener('resize', rs);
  const f = Array.from({ length: 26 }, () => ({ x: Math.random() * w, y: Math.random() * h, a: Math.random() * 6.28, s: .15 + Math.random() * .35, p: Math.random() * 6.28 }));
  (function t() {
    x.clearRect(0, 0, w, h); x.shadowColor = '#5fe3a1'; x.shadowBlur = 12;
    for (const o of f) { o.a += (Math.random() - .5) * .1; o.x = (o.x + Math.cos(o.a) * o.s + w) % w; o.y = (o.y + Math.sin(o.a) * o.s + h) % h; o.p += .03;
      x.fillStyle = `rgba(95,227,161,${.35 + .35 * Math.sin(o.p)})`; x.beginPath(); x.arc(o.x, o.y, 2, 0, 6.28); x.fill(); }
    requestAnimationFrame(t);
  })();
}
function rain(list) {
  for (let i = 0; i < 28; i++) setTimeout(() => {
    const s = document.createElement('span'); s.className = 'fall'; s.textContent = list[i % list.length]; s.style.left = Math.random() * 98 + 'vw'; document.body.append(s); setTimeout(() => s.remove(), 3200);
  }, i * 90);
}
$('#logo').onclick = () => rain(['💜', '✨', '🌿']);                      // click the title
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
  await decorate();
  $('#lf').value = ls.get('pp-from') || ''; buildPalette();
  $$('.view').forEach((v) => { const l = document.createElement('div'); l.className = 'slayer'; l.id = 'sl-' + v.id.slice(2); v.append(l); });
  $('#trayBtn').onclick = () => { const b = $('#trayBox'); b.hidden = !b.hidden; };
  if (!$('#liveSt')) { const st = document.createElement('small'); st.id = 'liveSt'; $('header').after(st); }
  const missing = ['url', 'key', 'email'].filter((name) => !C[name]);
  setSt(live ? 'live: connecting…' : `live is off: add ${missing.join(', ')} in docs/config.js`, live);
  home(); grid('gallery'); grid('screenshots'); renderLetters(); renderSaved(); fireflies(); window.mcInit && window.mcInit({ dec, manifest, D }); window.mcBoot && window.mcBoot(gifts().find((g) => g.kind === 'minecraft'), { dec, manifest, D });
  if (live) { mkUp('gallery'); poll(); setInterval(() => { if (!document.hidden) poll(); }, 2500); }
  else { $('#paint').hidden = true; $('#lform').closest('details').hidden = true; $('#tray').hidden = true; }
}
$('#lform').addEventListener('submit', (e) => {
  e.preventDefault();
  const o = { t: 'letter', u: crypto.randomUUID(), title: $('#lt').value.trim(), body: $('#lb').value.trim(), from: $('#lf').value.trim(), unlock: $('#lu').value, sent: today() };
  S.letters.set(o.u, o); renderLetters(); send(o); ls.set('pp-from', o.from); e.target.reset(); $('#lf').value = o.from;
});
$$('nav button[data-view]').forEach((b) => b.addEventListener('click', () => {
  $$('nav button').forEach((x) => x.classList.toggle('on', x === b));
  $$('.view').forEach((v) => v.hidden = v.id !== 'v-' + b.dataset.view);
  curView = b.dataset.view; if (curView === 'canvas') redraw(); window.mcView && window.mcView(curView);
}));
$('#lbClose').onclick = () => $('#lb2').close();
$('#lb2').addEventListener('click', (e) => { if (e.target.id === 'lb2') $('#lb2').close(); });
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
