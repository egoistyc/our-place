const C = window.CFG || {};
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
const me = () => $('#who').value;
let key, authPw, manifest, token;
const S = { letters: new Map(), stk: new Map(), str: new Map(), last: 0 };

/* ---------- crypto (all in the browser) ---------- */
async function dec(file, fresh) {
  const r = await fetch(`data/${file}`, { cache: fresh ? 'no-cache' : 'default' });
  if (!r.ok) throw new Error('missing ' + file);
  const b = new Uint8Array(await r.arrayBuffer());
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12));
}
const blob = async (n) => URL.createObjectURL(new Blob([await dec(n + '.enc')], { type: 'image/webp' }));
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
  const r = await fetch(`${C.url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: C.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: C.email, password: authPw }) });
  if (!r.ok) { let m = ''; try { const j = await r.json(); m = j.msg || j.error_description || j.message || ''; } catch {} throw new Error(`login failed (${r.status}) ${m}`); }
  token = (await r.json()).access_token;
}
async function lApi(path, opt = {}) {
  let r;
  for (let i = 0; i < 2; i++) {
    if (!token) await lAuth();
    r = await fetch(`${C.url}/rest/v1/${path}`, { ...opt, headers: { apikey: C.key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(opt.headers || {}) } });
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
    setSt(bad ? `live: ${bad} items could not be decrypted (different passphrase?)` : 'live ✓ connected', !bad);
  } catch (e) { setSt('live error: ' + e.message, false); } finally { busy = false; }
}

/* ---------- galleries ---------- */
const ink = (h) => { const n = parseInt(h.slice(1), 16); return (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) > 150 ? '#14101f' : '#fff'; };
function grid(sec) {
  const el = $('#g-' + sec), items = manifest[sec];
  el.innerHTML = '';
  if (!items.length) { el.innerHTML = '<p class="empty">nothing here yet. add something and run the build.</p>'; return; }
  const io = new IntersectionObserver((es) => es.forEach(async (e) => {
    if (!e.isIntersecting) return; io.unobserve(e.target);
    e.target.src = await blob(e.target.dataset.id + '-t');
  }), { rootMargin: '200px' });
  for (const it of items) {
    const b = document.createElement('button');
    b.className = 'tile'; b.style.background = it.frame || '#9b6dff'; b.style.color = ink(it.frame || '#9b6dff');
    const im = new Image(); im.alt = it.title; im.dataset.id = it.id;
    const cap = document.createElement('div'); cap.className = 'cap';
    cap.innerHTML = '<b></b><small></small>'; cap.firstChild.textContent = it.title; cap.lastChild.textContent = it.date || '';
    b.append(im, cap);
    b.onclick = async () => {
      $('#lbImg').style.borderColor = it.frame || '#9b6dff';
      $('#lbCap').textContent = [it.title, it.date].filter(Boolean).join(' · ');
      $('#lbImg').src = im.src; $('#lb2').showModal();
      $('#lbImg').src = await blob(it.id + '-f');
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

/* ---------- stickers on the home wall ---------- */
const wall = $('#wall');
const place = (el, s) => { el.style.left = s.x + '%'; el.style.top = s.y + '%'; el.style.fontSize = (s.z || 2.4) + 'rem'; el.style.transform = `translate(-50%,-50%) rotate(${s.r || 0}deg)`; };
function wire(el, u) {
  el.onpointerdown = (e) => { el.setPointerCapture(e.pointerId); el.dragging = true; };
  el.onpointermove = (e) => {
    if (!el.dragging) return; const r = wall.getBoundingClientRect(), s = S.stk.get(u); if (!s) return;
    s.x = Math.min(100, Math.max(0, (e.clientX - r.left) / r.width * 100)); s.y = Math.min(100, Math.max(0, (e.clientY - r.top) / r.height * 100)); place(el, s);
  };
  el.onpointerup = () => { el.dragging = false; const s = S.stk.get(u); if (s) send(s); };
  el.ondblclick = () => { S.stk.delete(u); renderStk(); send({ t: 'stk', u, del: 1 }); };
}
function renderStk() {
  const seen = new Set();
  S.stk.forEach((s, u) => {
    seen.add(u); let el = wall.querySelector(`[data-u="${u}"]`);
    if (!el) { el = document.createElement('span'); el.className = 'stk'; el.dataset.u = u; wire(el, u); wall.append(el); }
    if (!el.dragging) { el.textContent = s.e; place(el, s); }
  });
  [...wall.children].forEach((el) => { if (el.dataset.u && !seen.has(el.dataset.u)) el.remove(); });
}
$('#palette').innerHTML = ['🌙', '⭐', '🍄', '🐸', '🌿', '💜', '🦋', '🔮', '✨', '🕯️', '🐛', '🍀', '🦉', '🫧'].map((e) => `<button>${e}</button>`).join('');
$$('#palette button').forEach((b) => b.onclick = () => {
  if (!live) return;
  const s = { t: 'stk', u: crypto.randomUUID(), e: b.textContent, x: 25 + Math.random() * 50, y: 25 + Math.random() * 50, r: Math.round(Math.random() * 40 - 20), z: 2.4 };
  S.stk.set(s.u, s); renderStk(); send(s);
});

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
  const mb = (m.used || 0) / 1048576;
  $('#store').value = m.used || 0;
  $('#storeTxt').textContent = `${mb.toFixed(1)} MB of 1 GB used by our encrypted files (the repo's history counts a bit too)`;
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
  $('#who').innerHTML = (C.names || ['you', 'me']).map((n) => `<option>${n}</option>`).join('');
  $('#who').value = ls.get('pp-who') || $('#who option').value; $('#who').onchange = () => ls.set('pp-who', me());
  const st = document.createElement('small'); st.id = 'liveSt'; $('header').after(st);
  setSt(live ? 'live: connecting…' : 'live is off: url / key / email in docs/config.js are empty (or the page is cached: press Ctrl+F5)', live);
  home(); grid('gallery'); grid('screenshots'); renderLetters(); fireflies();
  if (live) { poll(); setInterval(() => { if (!document.hidden) poll(); }, 2500); }
  else { $('#cvOff').hidden = false; $('#lform').hidden = true; wall.querySelector('.off').hidden = false; $$('#palette button').forEach((b) => b.disabled = true); }
}
$('#lform').addEventListener('submit', (e) => {
  e.preventDefault();
  const o = { t: 'letter', u: crypto.randomUUID(), title: $('#lt').value.trim(), body: $('#lb').value.trim(), from: me(), unlock: $('#lu').value, sent: today() };
  S.letters.set(o.u, o); renderLetters(); send(o); e.target.reset();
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
  if (b.dataset.view === 'canvas') redraw();
}));
$('#lbClose').onclick = () => $('#lb2').close();
$('#lb2').addEventListener('click', (e) => { if (e.target.id === 'lb2') $('#lb2').close(); });
const saved = ls.get('pp'); if (saved) attempt(saved, true, true);
