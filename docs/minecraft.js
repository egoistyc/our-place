/* Minecraft gifts. app.js calls mcGift() (the inventory + side bar), mcWall() (the emerald wall) and mcBoot() on start.
   Sounds: define window.MCSFX = (name) => { ... } later. It is called with: pick drop mine break craft torch bow shoot eat drink place plant scope */
(() => {
  'use strict';
  const RES = ['paper', 'crafting', 'hotbar'], WALLS = ['wall', 'wall-2'], LS = 'pp-mc-';
  const PICK = ['golden-pickaxe', 'pickaxe'], SPY = ['spy-shi', 'spyglass', 'spy-glass'];
  const RECIPES = [
    { out: 'golden-pickaxe', pats: [[['gold', 'gold', 'gold'], [null, 'stick', null], [null, 'stick', null]]] },
    { out: 'pot', pats: [
      [['clay', null], [null, 'clay'], ['clay', null]],
      [[null, 'clay'], ['clay', null], [null, 'clay']],
      [['clay', null, 'clay'], [null, 'clay', null]],
    ] },
  ];
  const get = (k, d) => { try { return JSON.parse(localStorage.getItem(LS + k)) ?? d; } catch { return d; } };
  const set = (k, v) => { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch {} };
  const sfx = (n) => { try { window.MCSFX && window.MCSFX(n); } catch {} };
  const el = (t, c, p) => { const e = document.createElement(t); if (c) e.className = c; if (p) p.append(e); return e; };
  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const png = async (api, id) => URL.createObjectURL(new Blob([await api.dec(id + '.enc')], { type: 'image/png' }));

  let st = null, api = null, carry = null, lastDrop = 0, suppress = false, longT = 0;
  let panel = null, bookEl = null, W = null, aim = null, scope = null, mining = null;
  const mouse = { x: innerWidth / 2, y: innerHeight / 2 };
  const imgCache = {};
  const imgUrl = (n) => (api && api.manifest.mc[n] ? (imgCache[n] ??= png(api, api.manifest.mc[n])) : Promise.resolve(null));
  const label = (n) => (st && st.g.names && st.g.names[n]) || n.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  /* ---------------- little effects ---------------- */
  function burst(x, y, colors, n = 10, o = {}) {
    const sz = o.size || 6, sp = o.spread || 60, up = o.up ?? 30;
    for (let i = 0; i < n; i++) {
      const p = el('i', 'mc-pt', document.body), s = rnd(sz * .5, sz);
      p.style.cssText = `left:${x}px;top:${y}px;width:${s}px;height:${s}px;background:${colors[(Math.random() * colors.length) | 0]}`;
      const dx = rnd(-sp, sp), dy = rnd(-sp, sp * .4) - up;
      p.animate([
        { transform: 'translate(0,0)', opacity: 1 },
        { transform: `translate(${dx * .7}px,${dy}px)`, opacity: 1, offset: .45 },
        { transform: `translate(${dx}px,${dy + sp * 1.4}px) rotate(${rnd(-180, 180)}deg)`, opacity: 0 },
      ], { duration: rnd(500, 850), easing: 'cubic-bezier(.2,.7,.5,1)' }).onfinish = () => p.remove();
    }
  }
  function pop(text, x, y, color) {
    const t = el('div', 'mc-poptxt', document.body); t.textContent = text; t.style.left = x + 'px'; t.style.top = y + 'px'; t.style.color = color || '#fff';
    t.animate([{ transform: 'translate(-50%,0)', opacity: 0 }, { transform: 'translate(-50%,-14px)', opacity: 1, offset: .2 }, { transform: 'translate(-50%,-46px)', opacity: 0 }], { duration: 1100, easing: 'ease-out' }).onfinish = () => t.remove();
  }
  const bounce = (node) => node && node.animate([{ transform: 'translateY(-12px) scale(1.15)' }, { transform: 'translateY(0) scale(.92)', offset: .6 }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.3,1.5,.5,1)' });
  const shake = (node) => node && node.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }], { duration: 260 });

  /* ---------------- tooltip ---------------- */
  let tip = null;
  function tipOver(e) {
    if (carry) return;
    const t = e.target.closest && e.target.closest('[data-tip]'); if (!t) return;
    tip ??= el('div', 'mc-tip', document.body);
    tip.textContent = t.dataset.tip; tip.hidden = false; tipMove(e);
  }
  const tipMove = (e) => {
    if (!tip || tip.hidden) return;
    const w = tip.offsetWidth, flip = e.clientX + 14 + w > innerWidth - 8;     // near the right edge (the side bar) the name opens to the left
    tip.style.left = (flip ? e.clientX - w - 14 : e.clientX + 14) + 'px'; tip.style.top = e.clientY - 34 + 'px';
  };
  const tipOut = (e) => { if (tip && e.target.closest && e.target.closest('[data-tip]')) tip.hidden = true; };

  /* ---------------- boot: side bar + global handlers ---------------- */
  async function boot(g, apiIn) {
    api = apiIn;
    if (st) { st.g = g; return st; }
    const names = Object.keys(api.manifest.mc).filter((n) => !RES.includes(n) && !WALLS.includes(n));
    const urls = {};
    await Promise.all([...names, ...RES.filter((r) => api.manifest.mc[r])].map(async (n) => { urls[n] = await imgUrl(n); }));
    const results = RECIPES.map((r) => r.out), MAT = g.materials || ['clay', 'gold', 'stick', 'copper'];
    const first = (g.items || []).filter((n) => urls[n]);
    const listed = [...first, ...names.filter((n) => !first.includes(n))];   // every image in content/minecraft/ is in the inventory; g.items only sets the order
    const inv = [...new Set([...listed.filter((n) => !results.includes(n)), ...get('invAdd', [])])].filter((n) => urls[n]);   // infinite supply in the inventory window
    const bar0 = g.hotbar || listed.filter((n) => !results.includes(n) && !MAT.includes(n));
    const bar = (get('bar', null) || [...bar0, ...get('have', [])]).filter((n) => urls[n]);
    const missing = (g.items || []).filter((n) => !urls[n]);
    if (missing.length) console.warn('minecraft: no image for', missing.join(', '), '(put them in content/minecraft/ and rebuild)');
    st = { g, urls, inv, slots: {}, floats: {}, cg: Array(9).fill(null), ready: false };
    if (g.hidden === undefined) g.hidden = 'hi. you found the tiny text.';

    const tab = st.tab = el('button', '', document.body); tab.id = 'mcTab'; tab.type = 'button';
    const strip = st.strip = el('div', '', document.body); strip.id = 'mcStrip';
    st.invBtn = el('button', 'mc-inv', strip); st.invBtn.type = 'button'; st.invBtn.textContent = '🎒'; st.invBtn.dataset.tip = 'Inventory'; st.invBtn.onclick = () => openInv();
    bar.forEach((n) => addSlot(n));
    tab.onclick = () => setStrip(!strip.classList.contains('open'), true);
    setStrip(get('open', false), false);

    // the paint window and the side bar share the right edge: only one is open at a time
    const paint = document.getElementById('paint');
    if (paint) new MutationObserver(() => { if (paint.classList.contains('open')) setStrip(false, false); }).observe(paint, { attributes: true, attributeFilter: ['class'] });

    if (g.hidden) { const t = el('div', 'mc-tiny', document.body); t.textContent = g.hidden; t.setAttribute('aria-hidden', 'true'); st.tiny = t; }

    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onUp, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('contextmenu', onCtx, true);
    document.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('pointerover', tipOver); document.addEventListener('pointerout', tipOut);
    addEventListener('keydown', onKey);

    const pos = get('pos', {});
    for (const n of Object.keys(pos)) if (urls[n] && st.slots[n]) float(n, pos[n].x, pos[n].y);
    st.ready = true;
    return st;
  }

  function addSlot(n) {
    if (st.slots[n] || !st.urls[n]) return st.slots[n];
    const s = el('div', 'mc-slot'); s.dataset.n = n; s.dataset.tip = label(n); s.style.setProperty('--i', Object.keys(st.slots).length);
    s.innerHTML = `<img src="${st.urls[n]}" alt="${label(n)}">`;
    st.strip.insertBefore(s, st.invBtn); st.slots[n] = s;
    if (st.ready) { saveBar(); if (panel && !panel.hidden) fillGrid(); }
    s.onclick = (e) => { if (carry || st.floats[n]) return; pick(n, s, 'strip', e); };
    return s;
  }
  const saveBar = () => set('bar', [...st.strip.querySelectorAll('.mc-slot')].map((x) => x.dataset.n));
  function removeSlot(n) { const sl = st.slots[n]; if (sl) { sl.remove(); delete st.slots[n]; } removeWorld(n); saveBar(); if (panel && !panel.hidden) fillGrid(); }
  function addInv(n) {
    if (st.inv.includes(n)) return;
    st.inv.push(n); set('invAdd', [...new Set([...get('invAdd', []), n])]);
    if (panel && !panel.hidden) fillGrid();
  }
  function removeInv(n) {
    st.inv = st.inv.filter((item) => item !== n);
    set('invAdd', get('invAdd', []).filter((item) => item !== n));
    if (panel && !panel.hidden) fillGrid();
  }
  function setStrip(open, save) {
    const { strip, tab } = st;
    if (open) { const p = document.getElementById('paint'); if (p) p.classList.remove('open'); }
    strip.classList.toggle('open', open); tab.classList.toggle('open', open); tab.textContent = open ? '✕' : '⛏ items';
    if (save) set('open', open);
  }
  const inStrip = (x, y) => { const r = st.strip.getBoundingClientRect(); return st.strip.classList.contains('open') && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
  const savePos = () => { const p = {}; for (const [n, f] of Object.entries(st.floats)) p[n] = { x: parseFloat(f.style.left), y: parseFloat(f.style.top) }; set('pos', p); };

  /* ---------------- carrying: click an item, it follows the pointer, click again to put it down ---------------- */
  function itemEl(n, cls) {
    const f = el('div', cls); f.dataset.n = n; f.innerHTML = `<img src="${st.urls[n]}" alt="">`; return f;
  }
  function pick(n, from, src, ev) {
    const r = from.getBoundingClientRect();
    if (ev) { mouse.x = ev.clientX; mouse.y = ev.clientY; }
    if (src === 'strip' && st.slots[n]) st.slots[n].classList.add('empty');
    if (src === 'world') removeWorld(n);
    const f = itemEl(n, 'mc-fl carry'); document.body.append(f);
    const x = r.width ? r.left + r.width / 2 : mouse.x, y = r.width ? r.top + r.height / 2 : mouse.y;
    carry = { n, f, src, x, y, t: performance.now(), sx: mouse.x, sy: mouse.y, bite: 0 };
    f.style.transform = `translate(${x - 28}px,${y - 28}px) scale(1.1)`;
    document.body.classList.add('mc-carrying'); if (tip) tip.hidden = true;
    bounce(f.firstChild); sfx('pick'); carryLoop();
  }
  function carryLoop() {
    if (!carry) return;
    const c = carry, now = performance.now(), dt = Math.min(50, now - c.t); c.t = now;
    const k = 1 - Math.exp(-dt / 50), nx = c.x + (mouse.x - c.x) * k, ny = c.y + (mouse.y - c.y) * k, vx = nx - c.x;
    c.x = nx; c.y = ny;
    c.f.style.transform = `translate(${nx - 28}px,${ny - 28}px) rotate(${clamp(vx * 1.4, -16, 16)}deg) scale(1.1)`;
    requestAnimationFrame(carryLoop);
  }
  function endCarry() {
    const c = carry; carry = null; mining = null;
    stopAim(); stopScope();
    document.body.classList.remove('mc-carrying');
    c.f.remove(); return c;
  }
  function removeWorld(n) { const f = st.floats[n]; if (f) { f.remove(); delete st.floats[n]; savePos(); } }
  function float(n, x, y, animate) {
    const f = st.floats[n] = itemEl(n, 'mc-fl'); document.body.append(f);
    f.style.left = x + 'px'; f.style.top = y + 'px'; f.dataset.tip = label(n);
    f.onclick = (e) => { if (!carry) pick(n, f, 'world', e); };
    if (animate) bounce(f.firstChild);
    return f;
  }
  function backToStrip(c) {
    if (c.src === 'copy' || c.src === 'inventory') { burst(mouse.x, mouse.y, ['#bbb', '#888', '#eee'], 6, { spread: 30 }); return; }
    const s = addSlot(c.n); if (!s) return;
    s.classList.remove('empty'); removeWorld(c.n); bounce(s.firstChild); sfx('drop');
  }
  function dropAt(cx, cy, t) {
    const c = endCarry(), same = Math.hypot(cx - c.sx, cy - c.sy) < 8;
    lastDrop = performance.now();
    if (c.n === 'book' && same) showBook();                                    // click the book, click it again without moving = read it
    const cell = t.closest && t.closest('.mc-craft i[data-i]');
    if (cell && panel && !panel.hidden) {
      st.cg[+cell.dataset.i] = c.n; renderCraft(); sfx('place');
      if (c.src === 'strip' || c.src === 'world') backToStrip(c);               // the grid only holds copies
      return;
    }
    const panelUp = !!(panel && !panel.hidden);
    if (inStrip(cx, cy)) {
      if (c.src === 'inventory') {
        removeInv(c.n);
        const s = addSlot(c.n);
        if (s) { bounce(s.firstChild); pop('moved to your bar', cx - 50, cy - 10, '#fff'); sfx('place'); }
        return;
      }
      if (c.src !== 'copy') return backToStrip(c);
      if (st.slots[c.n]) return backToStrip(c);                                   // already in the bar
      const s = addSlot(c.n); if (s) { bounce(s.firstChild); pop('added to your bar', cx - 50, cy - 10, '#fff'); sfx('place'); } return;
    }
    if (c.src === 'inventory') return;
    if (panelUp && c.src !== 'copy' && t.closest && t.closest('.mc-win') && !t.closest('.mc-craft') && !t.closest('.mc-res')) {
      addInv(c.n); removeSlot(c.n); pop('moved to inventory', cx, cy - 10, '#fff'); sfx('place'); return;   // sidebar -> inventory
    }
    if (!panelUp && c.n === 'tulip') {                                            // a tulip only fits in a pot
      const pd = t.closest && t.closest('.mc-pot');
      if (pd) plantIn(pd, cx, cy); else pop('it only fits in a pot', cx, cy - 10, '#ffd0d0');
      return backToStrip(c);
    }
    if (!panelUp && c.n === 'pot') { placePot(cx, cy, t); return backToStrip(c); }
    if (panelUp || c.src === 'copy') return backToStrip(c);
    float(c.n, cx + scrollX - 28, cy + scrollY - 28, true); savePos(); sfx('drop');
  }
  function giveBack() { const c = endCarry(); backToStrip(c); }

  /* ---------------- pointer / keyboard routing ---------------- */
  function onMove(e) {
    mouse.x = e.clientX; mouse.y = e.clientY; tipMove(e);
    if (scope) updateScope();
    if (longT && Math.hypot(e.clientX - longT.x, e.clientY - longT.y) > 12) { clearTimeout(longT.id); longT = 0; }
  }
  function overBlock(x, y) { const t = document.elementFromPoint(x, y); return t && t.closest && t.closest('.mc-blk') && !t.closest('.mc-blk').classList.contains('gone'); }
  function onDown(e) {
    if (!carry) return;
    if (e.button === 0 && PICK.includes(carry.n) && wallOk() && overBlock(e.clientX, e.clientY)) {
      e.preventDefault(); suppress = true; startMining(); return;
    }
    if (e.pointerType === 'touch') {                                           // long press = right click on touch screens
      const x = e.clientX, y = e.clientY;
      longT = { x, y, id: setTimeout(() => { longT = 0; suppress = true; secondary(x, y, document.elementFromPoint(x, y) || document.body); }, 520) };
    }
  }
  function onUp() {
    mining = null; if (carry) carry.f.classList.remove('swing');
    if (longT) { clearTimeout(longT.id); longT = 0; }
    setTimeout(() => { suppress = false; }, 0);
  }
  function onClick(e) {
    if (suppress) { suppress = false; e.preventDefault(); e.stopPropagation(); return; }
    if (aim) { e.preventDefault(); e.stopPropagation(); fire(); return; }
    if (!carry) return;
    e.preventDefault(); e.stopPropagation();
    if (PICK.includes(carry.n) && wallOk() && e.target.closest && e.target.closest('.mc-wall')) return;   // a stray click on the wall never drops the pickaxe
    dropAt(e.clientX, e.clientY, e.target);
  }
  function onCtx(e) {
    if (!carry) return;
    e.preventDefault(); e.stopPropagation(); secondary(e.clientX, e.clientY, e.target);
  }
  function onWheel(e) {
    if (!scope) return; e.preventDefault();
    scope.z = clamp(scope.z * (e.deltaY < 0 ? 1.12 : .89), 3, 14); updateScope();
  }
  function onKey(e) {
    if (e.key !== 'Escape') return;
    if (aim) return stopAim();
    if (scope) return stopScope();
    if (bookEl && !bookEl.hidden) { bookEl.hidden = true; return; }
    if (carry) return giveBack();
    if (panel && !panel.hidden) closeInv();
  }

  /* ---------------- right click: every item does something ---------------- */
  function secondary(cx, cy, target) {
    const n = carry.n, f = carry.f;
    if (n === 'torch') {
      if (wallOk() && W.torchAt(cx, cy)) return;
      pop('only in the dark', cx, cy - 10, '#ffd0d0'); shake(f.firstChild);
    } else if (n === 'bow') { aim ? stopAim() : startAim(); }
    else if (SPY.includes(n)) { scope ? stopScope() : startScope(); }
    else if (n === 'cake') eat();
    else if (n === 'pot') placePot(cx, cy, target);
    else if (n === 'tulip') { const pd = target.closest && target.closest('.mc-pot'); if (pd) plantIn(pd, cx, cy); else { pop('it only fits in a pot', cx, cy - 10, '#ffd0d0'); shake(f.firstChild); } }
    else if (n === 'potion') {
      sfx('drink'); burst(cx, cy - 10, ['#ff7ac8', '#ffb3e6', '#fff'], 14, { spread: 40, up: 40, size: 7 }); pop('glug glug', cx, cy - 20, '#ffb3e6');
      f.firstChild.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(-35deg) translateY(-6px)' }, { transform: 'rotate(0)' }], { duration: 650, easing: 'ease-in-out' });
    } else if (n === 'enchanted') {
      burst(cx, cy, ['#d9a8ff', '#a86bff', '#fff', '#ffe27a'], 16, { spread: 50, up: 30, size: 6 }); pop('✦', cx, cy - 10, '#d9a8ff');
    } else { burst(cx, cy, ['#fff', '#ddd'], 6, { spread: 28, size: 4 }); }
  }

  /* ---- cake ---- */
  const BITES = [
    'none',
    'polygon(0 0,62% 0,62% 22%,78% 22%,78% 40%,100% 40%,100% 100%,0 100%)',
    'polygon(0 0,40% 0,40% 25%,55% 25%,55% 55%,100% 55%,100% 100%,0 100%)',
    'polygon(0 58%,30% 58%,30% 72%,100% 72%,100% 100%,0 100%)',
  ];
  function eat() {
    const c = carry, img = c.f.firstChild; c.bite++; sfx('eat');
    burst(c.x + 10, c.y - 6, ['#fff6e0', '#ffd9a0', '#7a4a2a', '#d33'], 12, { spread: 38, up: 26, size: 6 });
    pop(['nom', 'nom nom', '*munch*', 'yum'][c.bite % 4], c.x, c.y - 28, '#ffe9b0');
    if (c.bite >= BITES.length) {
      c.bite = 0; img.style.clipPath = 'none';
      for (let i = 0; i < 6; i++) setTimeout(() => pop('♥', c.x + rnd(-24, 24), c.y - 8, '#ff5a7a'), i * 70);
      img.animate([{ transform: 'scale(.2)' }, { transform: 'scale(1.25)', offset: .6 }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' });
      return;
    }
    img.style.clipPath = BITES[c.bite];
    img.animate([{ transform: 'scale(.88)' }, { transform: 'scale(1)' }], { duration: 160 });
  }

  /* ---- flower pots: shared through the live log, so you both see them ---- */
  const pots = new Map(), POT = 64;
  const viewNow = () => (typeof curView === 'string' ? curView : 'home');
  const bbCache = {};
  const bbox = (url) => (bbCache[url] ??= new Promise((res) => {              // where the visible pixels of a picture are
    const im = new Image();
    im.onload = () => {
      const w = im.naturalWidth, h = im.naturalHeight, c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
      const d = x.getImageData(0, 0, w, h).data; let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) if (d[(i * w + j) * 4 + 3] > 20) { if (j < x0) x0 = j; if (j > x1) x1 = j; if (i < y0) y0 = i; if (i > y1) y1 = i; }
      if (x1 < 0) { x0 = 0; y0 = 0; x1 = w - 1; y1 = h - 1; }
      res({ x0: x0 / w, y0: y0 / h, x1: (x1 + 1) / w, y1: (y1 + 1) / h, w, h });
    };
    im.onerror = () => res({ x0: 0, y0: 0, x1: 1, y1: 1, w: 1, h: 1 }); im.src = url;
  }));
  // pots are pinned to the window: dx from its centre, dy from its top, so they land in the same spot on both screens
  const winBox = () => (document.querySelector('#app .win') || document.body).getBoundingClientRect();
  function potXY(p) {
    const r = winBox(); let dx = p.dx, dy = p.dy;
    if (dx === undefined) { dx = ((p.x ?? 50) - 50) / 100 * r.width; dy = (p.y ?? 0) + 120; }
    return { x: r.left + scrollX + r.width / 2 + dx, y: r.top + scrollY + dy };
  }
  function emitPot(o) {
    if (o.del) pots.delete(o.u); else pots.set(o.u, o);
    if (typeof live !== 'undefined' && live && typeof send === 'function') send(o); else set('pots2', [...pots.values()]);
  }
  async function drawPot(p, animate) {
    let d = document.querySelector(`.mc-pot[data-id="${p.u}"]`);
    const [potU, tulU] = await Promise.all([imgUrl('pot'), imgUrl('tulip')]);
    if (!potU || !pots.has(p.u)) return;
    p = pots.get(p.u);
    const [pb, tb] = await Promise.all([bbox(potU), tulU ? bbox(tulU) : null]);
    if (!d) {
      d = el('div', 'mc-pot', document.body); d.dataset.id = p.u; d.dataset.tip = 'Flower Pot';
      d.oncontextmenu = (e) => {                                                // right click with empty hands = pick the pot up
        if (carry || !st || !st.urls.pot) return; e.preventDefault();
        emitPot({ t: 'pot', u: p.u, v: p.v, del: 1 }); const r = d.getBoundingClientRect(); mouse.x = e.clientX; mouse.y = e.clientY; d.remove();
        const s = addSlot('pot'); if (s) pick('pot', s, 'strip', e);
        burst(r.left + r.width / 2, r.top + r.height / 2, ['#b5835a', '#8a5a36'], 8, { spread: 28 });
      };
    }
    const q = potXY(p), H = POT * pb.h / pb.w;
    d.style.left = q.x + 'px'; d.style.top = q.y + 'px'; d.style.width = POT + 'px'; d.style.height = H + 'px'; d.hidden = p.v !== viewNow();
    const want = p.tl ? '1' : '0';
    if (d.dataset.tl !== want) {
      const grew = d.dataset.tl === '0' && p.tl; d.dataset.tl = want;
      d.innerHTML = `<img class="mc-potimg" src="${potU}" alt="">`;
      if (p.tl && tb) {                                                         // the flower stands in the middle of the pot, in front, going into the opening
        const potH = (pb.y1 - pb.y0) * H, cxp = (pb.x0 + pb.x1) / 2 * POT, rimY = (pb.y0 + .3 * (pb.y1 - pb.y0)) * H;
        const hT = potH * 1.5, Ht = hT / (tb.y1 - tb.y0), Wt = Ht * tb.w / tb.h;
        const left = cxp - (tb.x0 + tb.x1) / 2 * Wt, top = rimY + .1 * hT - tb.y1 * Ht;
        const im = el('img', 'mc-tul', d); im.src = tulU; im.alt = '';
        im.style.cssText = `left:${left}px;top:${top}px;width:${Wt}px;height:${Ht}px;clip-path:inset(0 0 ${Math.max(0, Ht - (rimY - top))}px 0);transform-origin:50% ${rimY - top}px`;
        if (grew) im.animate([{ transform: 'scale(.15)', opacity: 0 }, { transform: 'scale(1.12)', offset: .7, opacity: 1 }, { transform: 'scale(1)' }], { duration: 520, easing: 'ease-out' });
      }
    }
    if (animate) bounce(d);
  }
  function placePot(cx, cy, target) {
    if ((target.closest && target.closest('#mcStrip,#mcTab,#mcPanel,.mc-wall,.mc-pot')) || cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) {
      pop('not here', cx, cy - 10, '#ffd0d0'); if (carry) shake(carry.f.firstChild); return false;
    }
    const r = winBox();
    const p = { t: 'pot', u: crypto.randomUUID(), v: viewNow(), dx: Math.round(cx + scrollX - (r.left + scrollX + r.width / 2)), dy: Math.round(cy + scrollY - (r.top + scrollY)), tl: false };
    emitPot(p); drawPot(p, true); sfx('place');
    burst(cx, cy + 14, ['#b5835a', '#8a5a36', '#d9b38c'], 10, { spread: 34, up: 8 });
    return true;
  }
  function plantIn(pd, cx, cy) {
    const p = pots.get(pd.dataset.id); if (!p) return;
    if (p.tl) { pop('already planted', cx, cy - 10, '#fff'); return; }
    const np = { ...p, tl: true }; emitPot(np); drawPot(np); sfx('plant');
    burst(cx, cy, ['#5fb85f', '#3b8a3b', '#ffb3d1'], 12, { spread: 36, up: 20 });
  }
  window.mcPot = (o) => {                                                       // called by app.js for every pot event in the log
    if (o.del) { pots.delete(o.u); const d = document.querySelector(`.mc-pot[data-id="${o.u}"]`); if (d) d.remove(); return; }
    pots.set(o.u, o); if (api) drawPot(o);
  };
  window.mcView = (v) => {                                                      // called by app.js when you switch tabs
    pots.forEach((p) => { const d = document.querySelector(`.mc-pot[data-id="${p.u}"]`); if (d) { d.hidden = p.v !== v; const q = potXY(p); d.style.left = q.x + 'px'; d.style.top = q.y + 'px'; } });
  };
  window.mcInit = (apiIn) => {                                                  // called by app.js on start, even if this gift was never opened
    api = apiIn;
    if (!(typeof live !== 'undefined' && live)) get('pots2', []).forEach((p) => pots.set(p.u, p));
    pots.forEach((p) => drawPot(p));
    addEventListener('resize', () => window.mcView(viewNow()));
  };

  /* ---------------- aim (bow) ---------------- */
  function startAim() {
    if (!wallOk()) { pop('nothing to aim at here', mouse.x, mouse.y - 10, '#ffd0d0'); return; }
    const ui = el('div', 'mc-aim', document.body);
    ui.innerHTML = '<div class="mc-ring"></div><i class="a"></i><i class="b"></i><i class="c"></i><i class="d"></i>';
    aim = { ui, x: mouse.x, y: mouse.y, px: mouse.x, py: mouse.y, lock: 0, cd: 0, t: performance.now() };
    document.body.classList.add('mc-aiming'); carry.f.classList.add('aiming'); sfx('bow');
    requestAnimationFrame(aimLoop);
  }
  function stopAim() {
    if (!aim) return; aim.ui.remove(); aim = null; document.body.classList.remove('mc-aiming'); if (carry) carry.f.classList.remove('aiming');
  }
  function onTarget(x, y) {
    if (!wallOk() || W.broken2) return false;
    const t = document.elementFromPoint(x, y);
    return !!(t && t.closest && t.closest('.mc-wall') === W.wall && !t.closest('.mc-blk') && W.lit(x, y));
  }
  function aimLoop(now) {
    if (!aim) return;
    const dt = Math.min(60, now - aim.t); aim.t = now;
    const k = 1 - Math.exp(-dt / 260);                                           // heavy: it trails the pointer
    aim.x += (mouse.x - aim.x) * k; aim.y += (mouse.y - aim.y) * k;
    aim.px = aim.x + Math.sin(now / 430) * 5 + Math.sin(now / 170) * 1.5; aim.py = aim.y + Math.cos(now / 380) * 4;
    aim.ui.style.transform = `translate(${aim.px}px,${aim.py}px)`;
    const on = onTarget(aim.px, aim.py);
    aim.lock = on ? aim.lock + dt / 900 : Math.max(0, aim.lock - dt / 350);
    aim.ui.style.setProperty('--p', Math.min(1, aim.lock)); aim.ui.classList.toggle('on', on);
    if (aim.lock >= 1 && now > aim.cd) fire();
    requestAnimationFrame(aimLoop);
  }
  function fire() {
    if (!aim || performance.now() < aim.cd) return;
    const tx = aim.px, ty = aim.py, sx = carry ? carry.x : mouse.x, sy = carry ? carry.y : mouse.y, hit = onTarget(tx, ty);
    aim.cd = performance.now() + 700; aim.lock = 0; sfx('shoot');
    const ang = Math.atan2(ty - sy, tx - sx) * 180 / Math.PI;
    const a = el('div', 'mc-arrow', document.body);
    a.innerHTML = '<svg viewBox="0 0 56 8" width="56" height="8"><rect x="6" y="3" width="42" height="2" fill="#8a5a2b"/><path d="M48 0l8 4-8 4z" fill="#9a9a9a"/><path d="M0 0l8 0 -2 4 2 4-8 0 2-4z" fill="#eee"/></svg>';
    const an = a.animate([{ transform: `translate(${sx}px,${sy}px) rotate(${ang}deg)` }, { transform: `translate(${tx}px,${ty}px) rotate(${ang}deg)` }], { duration: 230, easing: 'cubic-bezier(.3,.6,.7,1)', fill: 'forwards' });
    an.onfinish = () => {
      if (hit && wallOk()) W.shatter(tx, ty);
      else burst(tx, ty, ['#ccc', '#999'], 6, { spread: 24, size: 4 });
      a.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, delay: 500, fill: 'forwards' }).onfinish = () => a.remove();
    };
  }

  /* ---------------- spyglass: a real magnifier, it zooms the page ---------------- */
  const LENS = 260, RI = (LENS - 16) / 2;                                       // outer size, radius of the glass itself
  const FIXED = '#mcStrip,#mcTab,#tray,#paint,#ff,#mcPanel,#mcBook,.mc-tiny,.mc-fl,.mc-pt,.mc-poptxt,.mc-tip,.mc-aim,.mc-lens,.mc-arrow,dialog,script,#loadErr';
  function startScope() {
    if (!st.tiny) { pop('nothing to see…', mouse.x, mouse.y - 10, '#fff'); return; }
    // a snapshot of the page, scaled up inside the glass
    const view = el('div', 'mc-zv'); view.style.width = innerWidth + 'px'; view.style.height = innerHeight + 'px';
    const body = document.body.cloneNode(true);
    body.querySelectorAll(FIXED).forEach((n) => n.remove());
    body.removeAttribute('id'); body.className = document.body.className.replace(/mc-\S+/g, '').trim();
    body.style.cssText = `position:absolute;left:0;top:0;margin:0;width:${document.documentElement.clientWidth}px;height:${document.documentElement.scrollHeight}px;transform:translate(${-scrollX}px,${-scrollY}px);pointer-events:none`;
    view.append(body);
    for (const q of ['#mcStrip', '#mcTab', '#tray']) { const n = document.querySelector(q); if (n && !n.hidden) view.append(n.cloneNode(true)); }   // things fixed to the screen
    const t = st.tiny.cloneNode(true); t.classList.add('mc-tinyz'); view.append(t);
    const lens = el('div', 'mc-lens', document.body), lc = el('div', 'mc-lc', lens); lc.append(view); el('div', 'mc-lx', lens);
    scope = { lens, view, z: 5 };
    document.body.classList.add('mc-scoping'); if (carry) carry.f.style.opacity = 0; sfx('scope');
    updateScope();
    lens.animate([{ opacity: 0, scale: '.4' }, { opacity: 1, scale: '1' }], { duration: 200, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
  }
  function updateScope() {
    const { lens, view, z } = scope, h = LENS / 2;
    lens.style.transform = `translate(${mouse.x - h}px,${mouse.y - h}px)`;
    view.style.transform = `translate(${RI - mouse.x * z}px,${RI - mouse.y * z}px) scale(${z})`;
  }
  function stopScope() {
    if (!scope) return; scope.lens.remove(); scope = null; document.body.classList.remove('mc-scoping'); if (carry) carry.f.style.opacity = '';
  }

  /* ---------------- the book ---------------- */
  async function showBook() {
    if (!bookEl) { bookEl = el('div', '', document.body); bookEl.id = 'mcBook'; bookEl.onclick = (e) => { if (!e.target.closest('.mc-sheet')) bookEl.hidden = true; }; }
    const g = st.g; bookEl.hidden = false; bookEl.innerHTML = '';
    const sheet = el('div', 'mc-sheet', bookEl), body = el('div', 'mc-sbody', sheet);
    body.textContent = g.message || g.body || '…';
    if (g.from) { const s = el('div', 'mc-sfrom', body); s.textContent = '— ' + g.from; }
    const x = el('button', 'mc-x', sheet); x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', 'close'); x.onclick = () => (bookEl.hidden = true);
    if (st.urls.paper) {
      const im = new Image();
      im.onload = () => {
        const ratio = im.naturalWidth / im.naturalHeight;
        sheet.classList.add('has-img'); sheet.style.backgroundImage = `url(${st.urls.paper})`;
        sheet.style.aspectRatio = String(ratio); sheet.style.width = `min(92vw, ${Math.round(innerHeight * .86 * ratio)}px, 560px)`;
      };
      im.src = st.urls.paper;
    }
    sheet.animate([{ transform: 'translateY(14px) scale(.96)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'ease-out' });
  }

  /* ---------------- inventory window with the crafting table ---------------- */
  function match() {
    const g = st.cg, rows = [0, 1, 2].map((r) => [0, 1, 2].map((c) => g[r * 3 + c]));
    const rs = [0, 1, 2].filter((r) => rows[r].some(Boolean)), cs = [0, 1, 2].filter((c) => rows.some((r) => r[c]));
    if (!rs.length) return null;
    const t = [];
    for (let r = rs[0]; r <= rs.at(-1); r++) { const row = []; for (let c = cs[0]; c <= cs.at(-1); c++) row.push(rows[r][c] || null); t.push(row); }
    const key = JSON.stringify(t);
    for (const rc of RECIPES) if (rc.pats.some((p) => JSON.stringify(p) === key)) return rc.out;
    return null;
  }
  function renderCraft() {
    if (!panel) return;
    panel.querySelectorAll('.mc-craft i').forEach((c, i) => {
      const n = st.cg[i]; c.innerHTML = n && st.urls[n] ? `<img src="${st.urls[n]}" alt="">` : ''; c.dataset.tip = n ? label(n) : ''; if (!n) c.removeAttribute('data-tip');
    });
    const out = match(), res = panel.querySelector('.mc-res');
    const had = res.dataset.out || '';
    res.dataset.out = out && st.urls[out] ? out : '';
    res.innerHTML = res.dataset.out ? `<img src="${st.urls[out]}" alt="">` : '';
    if (res.dataset.out) { res.dataset.tip = label(out); res.classList.add('ready'); if (had !== out) { bounce(res.firstChild); burst(res.getBoundingClientRect().left + 28, res.getBoundingClientRect().top + 28, ['#fff', '#ffe27a', '#9bf'], 10, { spread: 36, up: 18 }); } }
    else { res.classList.remove('ready'); res.removeAttribute('data-tip'); }
  }
  function openInv() {
    if (!panel) { panel = el('div', '', document.body); panel.id = 'mcPanel'; }
    panel.hidden = false; panel.innerHTML = ''; document.body.classList.add('mc-inv-open');
    panel.onclick = (e) => { if (e.target === panel && !carry) closeInv(); };
    const w = el('div', 'mc-win', panel);
    el('h4', '', w).textContent = 'Crafting';
    const row = el('div', 'mc-crow', w), c = el('div', 'mc-craft', row);
    for (let i = 0; i < 9; i++) {
      const cell = el('i', '', c); cell.dataset.i = i;
      cell.onclick = (e) => { if (carry || !st.cg[i]) return; const n = st.cg[i]; st.cg[i] = null; renderCraft(); pick(n, cell, 'copy', e); };
    }
    el('span', 'mc-arrow2', row).textContent = '➜';
    const res = el('i', 'mc-res', row);
    res.onclick = (e) => {
      if (carry || !res.dataset.out) return; const n = res.dataset.out;
      const had = !!st.slots[n], s = addSlot(n); if (!s) return;
      st.cg.fill(null); renderCraft(); sfx('craft'); const r = res.getBoundingClientRect();
      burst(r.left + 28, r.top + 28, ['#fff', '#ffe27a', '#9bf', '#f9c'], 18, { spread: 60, up: 24, size: 7 }); pop('crafted!', r.left + 28, r.top, '#ffe27a');
      setStrip(true, true);
      pick(n, s, 'strip', e);
    };
    const hint = el('p', 'mc-soon', w); hint.textContent = 'move items between your inventory and bar by dragging them. click an item to carry it.';
    el('h4', '', w).textContent = 'Inventory';
    el('div', 'mc-grid', w); fillGrid();
    const x = el('button', 'mc-x', w); x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', 'close'); x.onclick = () => { if (!carry) closeInv(); };
    renderCraft();
    w.animate([{ transform: 'translateY(16px) scale(.97)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: 'ease-out' });
  }
  function fillGrid() {
    const g = panel.querySelector('.mc-grid'), available = st.inv.filter((n) => !st.slots[n]), total = Math.max(27, Math.ceil(available.length / 9) * 9);
    g.innerHTML = '';
    for (let i = 0; i < total; i++) {
      const s = el('div', 'mc-cell', g), n = available[i];
      if (n) { s.dataset.n = n; s.dataset.tip = label(n); s.innerHTML = `<img src="${st.urls[n]}" alt="${label(n)}">`; s.onclick = (e) => { if (!carry) pick(n, s, 'inventory', e); }; }
    }
  }
  function closeInv() {
    if (carry && carry.src === 'copy') endCarry();
    panel.hidden = true; document.body.classList.remove('mc-inv-open'); setStrip(true, true);
  }

  /* ---------------- the emerald wall ---------------- */
  const wallOk = () => !!(W && W.wall.isConnected);
  const BREAK = 420;
  function startMining() { mining = { last: performance.now(), cell: null, p: 0, tick: 0 }; requestAnimationFrame(mineLoop); }
  function setCrack(c, p) { c.dataset.crack = p <= 0 ? 0 : Math.min(4, Math.ceil(p * 4)); c.classList.toggle('mining', p > 0); }
  function mineLoop(now) {
    if (!mining || !carry) return;
    const dt = Math.min(60, now - mining.last); mining.last = now;
    const t = document.elementFromPoint(mouse.x, mouse.y), b = t && t.closest && t.closest('.mc-blk');
    if (b !== mining.cell) { if (mining.cell) setCrack(mining.cell, 0); mining.cell = b && !b.classList.contains('gone') ? b : null; mining.p = 0; }
    carry.f.classList.toggle('swing', !!mining.cell);
    if (mining.cell) {
      mining.p += dt / BREAK; setCrack(mining.cell, mining.p);
      mining.tick += dt; if (mining.tick > 130) { mining.tick = 0; sfx('mine'); const r = mining.cell.getBoundingClientRect(); burst(r.left + r.width / 2, r.top + r.height / 2, W.colors(mining.cell), 2, { spread: 22, size: 4, up: 6 }); }
      if (mining.p >= 1) { const c = mining.cell; mining.cell = null; mining.p = 0; W.breakBlock(c); }
    }
    requestAnimationFrame(mineLoop);
  }

  window.mcWall = async (g, gb, apiIn) => {
    api = apiIn; gb.textContent = '…';
    const [wallU, w2U] = await Promise.all([imgUrl('wall'), imgUrl('wall-2')]);
    if (!wallU) { gb.textContent = 'put wall.png (and wall 2.png) in content/minecraft/ and run the build'; return; }
    const im = new Image(); im.src = wallU; await im.decode().catch(() => {});
    const iw = im.naturalWidth || 736, ih = im.naturalHeight || 414, cols = 8, rows = Math.max(3, Math.round(cols * ih / iw));
    const cv = document.createElement('canvas'); cv.width = iw; cv.height = ih; const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(im, 0, 0);

    gb.innerHTML = '';
    const wrap = el('div', 'mc-wallbox', gb), wall = el('div', 'mc-wall', wrap);
    wall.style.aspectRatio = `${iw} / ${ih}`;
    el('div', 'mc-dark', wall);
    const w2 = el('div', 'mc-w2', wall); if (w2U) w2.style.backgroundImage = `url(${w2U})`;
    const glow = el('div', 'mc-glow', wall), secret = el('div', 'mc-secret', wall), tl = el('div', 'mc-torches', wall), blocks = el('div', 'mc-blocks', wall);
    secret.textContent = g.secret || '…';
    blocks.style.gridTemplate = `repeat(${rows},1fr) / repeat(${cols},1fr)`;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const b = el('div', 'mc-blk', blocks); b.dataset.k = r + ',' + c; b.dataset.r = r; b.dataset.c = c;
      b.style.backgroundImage = `url(${wallU})`; b.style.backgroundSize = `${cols * 100}% ${rows * 100}%`;
      b.style.backgroundPosition = `${c / (cols - 1) * 100}% ${rows > 1 ? r / (rows - 1) * 100 : 0}%`;
    }
    const cm = el('p', 'mc-cmt', wrap); cm.textContent = g.comment ?? 'ur my emerald btw';
    const foot = el('div', 'mc-wfoot', wrap), hint = el('small', '', foot), rst = el('button', '', foot); rst.type = 'button'; rst.textContent = '↻ reset the wall';
    const toolHint = () => { hint.textContent = st ? '' : 'open the Minecraft gift first, you will need tools for this one.'; }; toolHint();

    const S0 = get('wall', { b: [], t: [], x: false });
    const save = () => set('wall', { b: [...W.broken], t: W.torches, x: W.broken2 });
    W = {
      wall, broken: new Set(S0.b), torches: S0.t || [], broken2: !!S0.x,
      colors(cell) {
        const r = +cell.dataset.r, c = +cell.dataset.c, out = [];
        for (let i = 0; i < 6; i++) { const x = ((c + Math.random()) / cols * iw) | 0, y = ((r + Math.random()) / rows * ih) | 0, d = cx.getImageData(clamp(x, 0, iw - 1), clamp(y, 0, ih - 1), 1, 1).data; out.push(`rgb(${d[0]},${d[1]},${d[2]})`); }
        return out;
      },
      breakBlock(cell) {
        const r = cell.getBoundingClientRect(); cell.classList.add('gone'); setCrack(cell, 0); W.broken.add(cell.dataset.k); save(); sfx('break');
        burst(r.left + r.width / 2, r.top + r.height / 2, W.colors(cell), 14, { spread: 70, up: 26, size: 9 });
        wall.animate([{ transform: 'translate(0,0)' }, { transform: 'translate(-1.5px,1px)' }, { transform: 'translate(1px,-1px)' }, { transform: 'none' }], { duration: 120 });
      },
      light() {
        const w = wall.clientWidth || 400, R = w * .27;
        const ls = W.torches.map((t) => `radial-gradient(circle ${R}px at ${t.x * 100}% ${t.y * 100}%,#000 0,#000 28%,rgba(0,0,0,.55) 62%,transparent 100%)`);
        const m = ls.length ? ls.join(',') : 'linear-gradient(transparent,transparent)';
        w2.style.webkitMaskImage = w2.style.maskImage = m;
        glow.style.background = W.torches.map((t) => `radial-gradient(circle ${R * 1.1}px at ${t.x * 100}% ${t.y * 100}%,rgba(255,168,60,.34),transparent 70%)`).join(',');
        wall.classList.toggle('lit', W.torches.length > 0);
      },
      lit(x, y) {
        const r = wall.getBoundingClientRect(), R = r.width * .27 * .9;
        return W.torches.some((t) => Math.hypot(r.left + t.x * r.width - x, r.top + t.y * r.height - y) < R);
      },
      addTorch(t, animate) {
        const d = el('div', 'mc-torch', tl); d.style.left = t.x * 100 + '%'; d.style.top = t.y * 100 + '%';
        d.innerHTML = `<img src="${st.urls.torch}" alt="">`;
        if (animate) d.firstChild.animate([{ transform: 'translateY(-26px) scale(1.4)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.3,1.4,.5,1)' });
      },
      torchAt(cx, cy) {
        if (!st || !st.urls.torch) return false;
        const t = document.elementFromPoint(cx, cy), r = wall.getBoundingClientRect();
        if (!t || !t.closest || t.closest('.mc-wall') !== wall) return false;
        if (t.closest('.mc-blk')) return false;
        if (W.torches.length >= 14) { pop('that is plenty of light', cx, cy - 10, '#fff'); return true; }
        const tt = { x: clamp((cx - r.left) / r.width, .03, .97), y: clamp((cy - r.top) / r.height, .1, .97) };
        W.torches.push(tt); W.addTorch(tt, true); W.light(); save(); sfx('torch');
        burst(cx, cy, ['#ffd27a', '#ff9a3c', '#fff3b0'], 12, { spread: 36, up: 20, size: 5 });
        return true;
      },
      shatter(hx, hy, instant) {
        if (W.broken2) return; W.broken2 = true; save();
        const r = wall.getBoundingClientRect(), n = 8, m = 5;
        if (!instant) {
          sfx('break');
          for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
            const s = el('div', 'mc-shard', document.body), sw = r.width / n, sh = r.height / m;
            s.style.cssText = `left:${r.left + i * sw}px;top:${r.top + j * sh}px;width:${sw}px;height:${sh}px;background-image:url(${w2U});background-size:${n * 100}% ${m * 100}%;background-position:${i / (n - 1) * 100}% ${j / (m - 1) * 100}%`;
            const dx = (r.left + (i + .5) * sw - hx) * rnd(.4, 1), dy = (r.top + (j + .5) * sh - hy) * rnd(.4, 1);
            s.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${dx}px,${dy - 30}px) rotate(${rnd(-90, 90)}deg)`, opacity: 1, offset: .35 }, { transform: `translate(${dx * 1.3}px,${dy + 260}px) rotate(${rnd(-240, 240)}deg)`, opacity: 0 }], { duration: rnd(700, 1100), easing: 'cubic-bezier(.2,.6,.5,1)' }).onfinish = () => s.remove();
          }
          burst(hx, hy, ['#e8d9a8', '#b89a5a', '#6b5a38'], 24, { spread: 120, up: 40, size: 8 });
          wall.animate([{ transform: 'translate(0,0)' }, { transform: 'translate(-4px,2px)' }, { transform: 'translate(3px,-2px)' }, { transform: 'translate(-2px,1px)' }, { transform: 'none' }], { duration: 260 });
        }
        w2.classList.add('gone'); secret.classList.add('on');
      },
    };
    W.broken.forEach((k) => { const b = blocks.querySelector(`[data-k="${k}"]`); if (b) b.classList.add('gone'); });
    if (st && st.urls.torch) W.torches.forEach((t) => W.addTorch(t));
    W.light(); if (W.broken2) W.shatter(0, 0, true);
    new ResizeObserver(() => W && W.wall === wall && W.light()).observe(wall);
    rst.onclick = () => {
      if (!confirm('Put the wall back the way it was?')) return;
      set('wall', { b: [], t: [], x: false }); window.mcWall(g, gb, apiIn);
    };
  };

  window.mcGift = async (g, gb, apiIn) => {
    gb.textContent = 'opening…';
    try { await boot(g, apiIn); } catch (e) { gb.textContent = 'could not load the minecraft box (' + e.message + ')'; console.error(e); return; }
    set('on', true);
    gb.innerHTML = '<p class="gn"></p>';
    gb.firstChild.textContent = 'Close the inventory and your items slide in on the right. Click an item to pick it up, click again to put it down. Right click uses it. Click the book twice to read it.';
    openInv();
  };
  window.mcBoot = (g, apiIn) => { if (g && get('on', false)) boot(g, apiIn).catch((e) => console.error(e)); };
})();
