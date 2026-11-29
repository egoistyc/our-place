const C = window.CFG || {};
const BASE = (C.url || '').trim().replace(/\/+$/, '').replace(/\/(rest|auth)\/v1.*$/, ''); // tolerate trailing slash / pasted API path
const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const live = !!(C.url && C.key && C.email);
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
const S = { letters: new Map(), stk: new Map(), str: new Map(), imgs: new Map(), last: 0, dirtyImg: false };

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
}
let busy = false;
async function poll() {
  if (busy) return; busy = true;
  try {
    const r = await lApi(`items?id=gt.${S.last}&order=id.asc&limit=500`);
    if (!r.ok) throw new Error(`read failed (${r.status}) ${(await r.text()).slice(0, 140)}`);
    const rows = await r.json(); let bad = 0;
    for (const row of rows) { S.last = row.id; try { apply(await decJ(row.data)); } catch { bad++; } }
    if (rows.length) { redraw(); renderStk(); renderLetters(); }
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
  $('#v-' + sec).prepend(f);
}
function storageBar() {
  const up = [...S.imgs.values()].reduce((n, o) => n + (o.sz || 0), 0), mb = (x) => (x / 1048576).toFixed(1);
  $('#store').value = manifest.used || 0; $('#store2').value = up;
  $('#storeTxt').textContent = `GitHub files: ${mb(manifest.used || 0)} MB of 1 GB · uploads: ${mb(up)} MB of about 1 GB (encrypted sizes)`;
}

/* ---------- galleries (her build + anything either of you uploaded) ---------- */
const ink = (h) => { const n = parseInt(h.slice(1), 16); return (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) > 150 ? '#14101f' : '#fff'; };
const imgUrl = (it, suf) => (imgUrl.c[it.id + suf] ??= it.up
  ? stGet(it.id + suf).then(decBytes).then((d) => URL.createObjectURL(new Blob([d], { type: it.mime || 'image/webp' })))
  : blob(it.id + suf));
imgUrl.c = {};
function grid(sec) {
  const el = $('#g-' + sec);
  const items = [...manifest[sec], ...[...S.imgs.values()].filter((o) => o.sec === sec).map((o) => ({ ...o, up: 1 }))].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  el.innerHTML = '';
  if (!items.length) { el.innerHTML = '<p class="empty">nothing here yet.</p>'; return; }
  const io = new IntersectionObserver((es) => es.forEach(async (e) => {
    if (!e.isIntersecting) return; io.unobserve(e.target);
    try { e.target.src = await imgUrl(e.target.itm, '-t'); } catch { e.target.alt = '⚠ could not load'; }
  }), { rootMargin: '200px' });
  for (const it of items) {
    const b = document.createElement('button'), fr = it.frame || '#9b6dff';
    b.className = 'tile'; b.style.background = fr; b.style.color = ink(fr);
    const im = new Image(); im.alt = it.title; im.itm = it;
    const cap = document.createElement('div'); cap.className = 'cap';
    cap.innerHTML = '<b></b><small></small>'; cap.firstChild.textContent = it.title; cap.lastChild.textContent = it.date || '';
    b.append(im, cap);
    b.onclick = async () => {
      $('#lbImg').style.borderColor = fr;
      $('#lbCap').textContent = [it.title, it.date].filter(Boolean).join(' · ');
      $('#lbImg').src = im.src; $('#lb2').showModal();
      try { $('#lbImg').src = await imgUrl(it, '-f'); } catch {}
    };
    el.append(b); io.observe(im);
  }
}

/* ---------- letters ---------- */
function renderLetters() {
  const el = $('#letters'), t = today();
  const all = [...manifest.letters, ...S.letters.values()].sort((a, b) => (b.unlock || b.sent || '').localeCompare(a.unlock || a.sent || ''));
  el.innerHTML = '';
  if (!all.length) el.innerHTML = '<p class="empty">no letters yet.</p>';
  for (const l of all) {
    if (l.unlock && l.unlock > t) {
      const d = document.createElement('div'); d.className = 'letter locked';
      d.innerHTML = '<span></span><small></small>';
      d.children[0].textContent = '🔒 ' + l.title; d.children[1].textContent = 'opens on ' + l.unlock;
      el.append(d); continue;
    }
    const d = document.createElement('details'); d.className = 'letter';
    d.innerHTML = '<summary><span></span><small></small></summary><div class="body"></div>';
    d.querySelector('span').textContent = l.title;
    d.querySelector('small').textContent = [l.from && 'from ' + l.from, l.sent || l.unlock].filter(Boolean).join(' · ');
    d.addEventListener('toggle', async () => {
      const body = d.querySelector('.body');
      if (d.open && !body.textContent) body.textContent = l.body ?? new TextDecoder().decode(await dec(l.id + '.enc'));
    });
    el.append(d);
  }
}

/* ---------- shared canvas ---------- */
const cv = $('#cv'), cx = cv.getContext('2d');
const pen = { c: '#9b6dff', w: 6 }; let cur = null;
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
$('#swatches').innerHTML = ['#9b6dff', '#5fe3a1', '#ece6ff', '#ff8aa1', '#ffd84d', '#5aa9ff'].map((c, i) => `<button class="sw${i ? '' : ' on'}" style="background:${c}" data-c="${c}" aria-label="colour ${c}"></button>`).join('');
$$('.sw').forEach((b) => b.onclick = () => { pen.c = b.dataset.c; $$('.sw').forEach((x) => x.classList.toggle('on', x === b)); });
$('#size').oninput = (e) => pen.w = +e.target.value;
$('#undo').onclick = () => { const mine = [...S.str.values()].filter((s) => s.who === me()).at(-1); if (!mine) return; S.str.delete(mine.u); redraw(); send({ t: 'undo', u: mine.u }); };
$('#clear').onclick = () => { if (!confirm('Clear the whole canvas for both of you?')) return; S.str.clear(); redraw(); send({ t: 'clr' }); };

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
function start() {
  $('#gate').hidden = true; $('#app').hidden = false; document.title = 'A Little Place';
  $('#lf').value = ls.get('pp-from') || ''; buildPalette();
  $$('.view').forEach((v) => { const l = document.createElement('div'); l.className = 'slayer'; l.id = 'sl-' + v.id.slice(2); v.append(l); });
  $('#trayBtn').onclick = () => { const b = $('#trayBox'); b.hidden = !b.hidden; };
  const st = document.createElement('small'); st.id = 'liveSt'; $('header').after(st);
  setSt(live ? 'live: connecting…' : 'live is off: url / key / email in docs/config.js are empty (or the page is cached: press Ctrl+F5)', live);
  home(); grid('gallery'); grid('screenshots'); renderLetters(); fireflies();
  if (live) { mkUp('gallery'); mkUp('screenshots'); poll(); setInterval(() => { if (!document.hidden) poll(); }, 2500); }
  else { $('#cvOff').hidden = false; $('#lform').hidden = true; $('#tray').hidden = true; }
}
$('#lform').addEventListener('submit', (e) => {
  e.preventDefault();
  const o = { t: 'letter', u: crypto.randomUUID(), title: $('#lt').value.trim(), body: $('#lb').value.trim(), from: $('#lf').value.trim(), unlock: $('#lu').value, sent: today() };
  S.letters.set(o.u, o); renderLetters(); send(o); ls.set('pp-from', o.from); e.target.reset(); $('#lf').value = o.from;
});
async function attempt(pass, remember, silent) {
  const err = $('#err'); err.hidden = true;
  try { await login(pass); if (remember) ls.set('pp', pass); start(); }
  catch (e) {
    if (silent) { ls.del('pp'); return; }
    err.hidden = false;
    err.textContent = e.name === 'OperationError' ? "that's not it, try again" : "couldn't load the site (has it been built yet?)";
  }
}
$('#gateForm').addEventListener('submit', (e) => { e.preventDefault(); attempt($('#pass').value, $('#remember').checked); });
$$('nav button[data-view]').forEach((b) => b.addEventListener('click', () => {
  $$('nav button').forEach((x) => x.classList.toggle('on', x === b));
  $$('.view').forEach((v) => v.hidden = v.id !== 'v-' + b.dataset.view);
  curView = b.dataset.view; if (curView === 'canvas') redraw();
}));
$('#lbClose').onclick = () => $('#lb2').close();
$('#lb2').addEventListener('click', (e) => { if (e.target.id === 'lb2') $('#lb2').close(); });
const saved = ls.get('pp'); if (saved) attempt(saved, true, true);
