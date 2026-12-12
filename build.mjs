// Compresses images, encrypts everything, writes it to docs/data/.
// Run with:  npm run build
import { readdir, readFile, writeFile, mkdir, stat, access, unlink } from 'node:fs/promises';
import { createHash, randomBytes, pbkdf2Sync, createCipheriv, createDecipheriv } from 'node:crypto';
import path from 'node:path';
import { promptHidden } from './hidden-prompt.js';
import sharp from 'sharp';

const ITER = 600000;
const DATA = 'docs/data';
const IMG = /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i;
const sha = (b) => createHash('sha256').update(b).digest('hex').slice(0, 20);
const exists = (p) => access(p).then(() => true, () => false);

// ---- passphrase + key ----
let pass = process.env.PASSPHRASE;
if (!pass) {
  try { pass = await promptHidden('Passphrase : '); }
  catch (error) {
    if (error.code === 'ABORT_ERR') process.exit(130);
    throw error;
  }
}
if (pass.length < 12) { console.error('Too short. Use 4+ random words (12+ characters).'); process.exit(1); }

await mkdir(DATA, { recursive: true });
const saltFile = 'docs/salt.txt';
if (!(await exists(saltFile))) await writeFile(saltFile, randomBytes(16).toString('base64'));
const salt = Buffer.from((await readFile(saltFile, 'utf8')).trim(), 'base64');
const km = pbkdf2Sync(pass, salt, ITER, 64, 'sha256'); // first 32 bytes = encryption key, last 32 = shared Supabase password
const key = km.subarray(0, 32);
const authPw = km.subarray(32).toString('hex');

const encrypt = (buf) => {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, ct, c.getAuthTag()]); // iv | ciphertext | tag
};
const decrypt = (buf) => {
  const d = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]);
};

// If a site already exists, make sure this is the same passphrase.
const manifestFile = `${DATA}/manifest.enc`;
let oldManifest = null;
if (await exists(manifestFile)) {
  try { oldManifest = decrypt(await readFile(manifestFile)).toString(); }
  catch {
    console.error('\nThis passphrase does not match the existing site.\n' +
      'If you want a NEW passphrase, delete docs/salt.txt and everything inside docs/data/, then run again.');
    process.exit(1);
  }
}

// ---- helpers ----
const used = new Set(['manifest.enc']);
async function ensure(name, make) {
  used.add(`${name}.enc`);
  const out = `${DATA}/${name}.enc`;
  if (await exists(out)) return;            // already built: skip (keeps git small)
  await writeFile(out, encrypt(await make()));
  console.log('  + ' + name);
}

async function images(section) {
  const dir = `content/${section}`;
  await mkdir(dir, { recursive: true });
  const metaFile = `content/${section}.json`;   // edit this file: title, date, frame colour per image
  const meta = (await exists(metaFile)) ? JSON.parse(await readFile(metaFile, 'utf8')) : {};
  const items = [];
  for (const f of (await readdir(dir)).filter((f) => IMG.test(f))) {
    const p = path.join(dir, f);
    const src = await readFile(p);
    const st = await stat(p);
    const id = sha(src);
    const base = () => sharp(src).rotate();
    await ensure(`${id}-t`, () => base().resize({ width: 400, withoutEnlargement: true }).webp({ quality: 70 }).toBuffer());
    await ensure(`${id}-f`, () => base().resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer());
    const m = (meta[f] ??= { title: path.parse(f).name.replace(/[-_]+/g, ' '), date: new Date(st.mtimeMs).toISOString().slice(0, 10), frame: '#9b6dff' });
    items.push({ id, title: m.title, date: m.date, frame: m.frame });
  }
  await writeFile(metaFile, JSON.stringify(meta, null, 2));
  return items.sort((a, b) => b.date.localeCompare(a.date));
}

async function stickers() {
  const dir = 'content/stickers';
  await mkdir(dir, { recursive: true });
  const items = [];
  for (const f of (await readdir(dir)).filter((f) => IMG.test(f))) {
    const src = await readFile(path.join(dir, f)); const id = sha(src);
    await ensure(`${id}-s`, () => sharp(src).resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85, alphaQuality: 100 }).toBuffer());
    items.push({ id });
  }
  return items;
}

const AUDIO = /\.(mp3|m4a|aac|ogg|oga|wav|flac|webm)$/i;
const SONG_MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', webm: 'audio/webm' };
async function songs() {
  const dir = 'content/songs';
  await mkdir(dir, { recursive: true });
  const files = await readdir(dir);
  const covers = new Map(files.filter((f) => IMG.test(f)).map((f) => [path.parse(f).name.toLowerCase(), f]));
  const items = [];
  for (const f of files.filter((name) => AUDIO.test(name))) {
    const src = await readFile(path.join(dir, f)), id = sha(src) + '-song';
    await ensure(id, async () => src);
    const coverFile = covers.get(path.parse(f).name.toLowerCase());
    let cover;
    if (coverFile) {
      const image = await readFile(path.join(dir, coverFile));
      cover = sha(image);
      await ensure(`${cover}-sc`, () => sharp(image).resize({ width: 480, height: 480, fit: 'cover', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer());
    }
    const ext = path.extname(f).slice(1).toLowerCase();
    items.push({ id, title: path.parse(f).name.replace(/[-_]+/g, ' '), mime: SONG_MIME[ext] || 'application/octet-stream', cover });
  }
  return items;
}

async function gifts() {
  const f = 'content/gifts.json';              // your gift boxes: edit this file
  await mkdir('content/gifts', { recursive: true });
  if (!(await exists(f))) await writeFile(f, JSON.stringify([
    { type: 'download', title: 'A picture for you', file: 'put-your-image-here.jpg', note: 'There is more to this picture than meets the eye.' },
    { type: 'wordle', title: 'Guess it', word: 'change', hint: 'Edit content/gifts.json to set your own word.', reward: 'You got it! 💜' },
    { type: 'empty', title: 'Later…' },
    { type: 'letter', title: 'A tiny letter', from: 'Me', unlock: '', text: 'Edit me in content/gifts.json.' },
  ], null, 2));
  const list = JSON.parse(await readFile(f, 'utf8'));
  const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', mp3: 'audio/mpeg' };
  for (const g of list) {
    if (g.type !== 'download') continue;
    const p = path.join('content/gifts', g.file || '');
    if (!g.file || !(await exists(p))) { console.log(`  ! gift "${g.title}": no file "${g.file}" in content/gifts/, showing it as empty`); g.type = 'empty'; continue; }
    const src = await readFile(p);
    g.id = sha(src) + '-g'; g.name = g.file; g.mime = MIME[path.extname(g.file).slice(1).toLowerCase()] || 'application/octet-stream';
    await ensure(g.id, async () => src);       // original bytes on purpose: metadata stays intact
  }
  return list;
}

const DECOR = ['bg', 'bg-tile', 'window', 'titlebar', 'lace-top', 'lace-bottom', 'bow', 'frame', 'envelope', 'giftbox', 'paper'];
async function decor() {
  const dir = 'content/decor';                 // drop decoration images here, named exactly like the list above
  await mkdir(dir, { recursive: true });
  const readme = `${dir}/README.txt`;
  if (!(await exists(readme))) await writeFile(readme, 'Name your images exactly like this (png, jpg or webp), then run: npm run build\n\n' + DECOR.join('\n') + '\n');
  const out = {};
  for (const f of (await readdir(dir)).filter((f) => IMG.test(f))) {
    const name = path.parse(f).name.toLowerCase();
    if (!DECOR.includes(name)) { console.log(`  ! decor: "${f}" is not a known name, ignored (known: ${DECOR.join(', ')})`); continue; }
    const src = await readFile(path.join(dir, f)), id = sha(src), cap = name === 'bg' ? 1920 : name === 'bg-tile' ? 600 : 1400;
    await ensure(`${id}-d`, () => sharp(src).resize({ width: cap, withoutEnlargement: true }).webp({ quality: 85, alphaQuality: 100 }).toBuffer());
    out[name] = id;
  }
  return out;
}


const MC_RESERVED = ['paper', 'crafting', 'hotbar'];
// Minecraft items: content/minecraft/<name>.png. White background is removed and the item is cropped
// to its edges, so it fills its inventory square exactly.
async function minecraft() {
  const dir = 'content/minecraft';
  await mkdir(dir, { recursive: true });
  const out = {};
  for (const f of (await readdir(dir)).filter((f) => IMG.test(f))) {
    const name = path.parse(f).name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
    const src = await readFile(path.join(dir, f)), id = sha(src) + '-m';
    await ensure(id, async () => {
      if (name === 'crafting' || name === 'hotbar' || name === 'paper') return sharp(src).resize({ width: 900, withoutEnlargement: true }).png().toBuffer();
      const { data, info } = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const { width: w, height: h } = info, seen = new Uint8Array(w * h), stack = [];
      const bg = (i) => data[i * 4 + 3] < 20 || (data[i * 4] > 232 && data[i * 4 + 1] > 232 && data[i * 4 + 2] > 232);
      const push = (i) => { if (!seen[i] && bg(i)) { seen[i] = 1; stack.push(i); } };
      for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
      for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
      while (stack.length) { const i = stack.pop(), x = i % w; if (x > 0) push(i - 1); if (x < w - 1) push(i + 1); if (i >= w) push(i - w); if (i < w * (h - 1)) push(i + w); }
      let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let i = 0; i < w * h; i++) { if (seen[i]) data[i * 4 + 3] = 0; else { const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
      if (x1 < 0) return sharp(src).resize(128, 128, { fit: 'contain' }).png().toBuffer();
      return sharp(data, { raw: info }).extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 })
        .resize(128, 128, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }, kernel: 'nearest' }).png().toBuffer();
    });
    out[name] = id;
  }
  console.log('  minecraft items: ' + (Object.keys(out).join(', ') || '(none yet, put images in content/minecraft/)'));
  return out;
}

async function letters() {
  const dir = 'content/letters';
  const items = [];
  for (const f of (await readdir(dir)).filter((f) => f.endsWith('.txt'))) {
    const raw = (await readFile(path.join(dir, f), 'utf8')).replace(/\r/g, '');
    const [head, ...rest] = raw.split(/\n---\n/);
    const meta = Object.fromEntries(head.split('\n').filter((l) => l.includes(':'))
      .map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
    const id = sha(raw) + '-l';
    await ensure(id, async () => Buffer.from(rest.join('\n---\n').trim()));
    items.push({ id, title: meta.title || path.parse(f).name, from: meta.from || '', unlock: meta.unlock || '' });
  }
  return items.sort((a, b) => (b.unlock || '').localeCompare(a.unlock || ''));
}

// ---- build ----
console.log('Building…');
const content = {
  gallery: await images('gallery'),
  screenshots: await images('screenshots'),
  letters: await letters(),
  stickers: await stickers(),
  songs: await songs(),
  gifts: await gifts(),
  decor: await decor(),
  mc: await minecraft(),
};
let usedBytes = 0;
for (const f of used) if (f !== 'manifest.enc') usedBytes += (await stat(`${DATA}/${f}`)).size;
content.used = usedBytes;
const manifest = JSON.stringify(content);
if (manifest !== oldManifest) await writeFile(manifestFile, encrypt(Buffer.from(manifest)));

for (const f of await readdir(DATA)) if (!used.has(f)) await unlink(`${DATA}/${f}`); // remove stale files
console.log('Done. Now: npm run preview  (then git commit + push)');
console.log('\nShared Supabase account password (only needed once, see LIVE_SETUP.md):\n' + authPw);
