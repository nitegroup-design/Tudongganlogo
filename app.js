'use strict';
/* Tự Gắn Logo — xử lý hoàn toàn trên trình duyệt, không upload ảnh đi đâu. */

/* ───────────────────────── Hằng số & trạng thái ───────────────────────── */
const IMG_EXT = new Set(['jpg','jpeg','jpe','jfif','png','webp','gif','bmp','avif','heic','heif','tif','tiff']);
const RAW_EXT = new Set(['dng','arw','cr2','cr3','nef','nrw','orf','rw2','raf','srw','pef','3fr','erf','kdc','mrw','x3f']);
const LIB = {
  jszip: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  heic:  'https://cdnjs.cloudflare.com/ajax/libs/heic2any/0.0.4/heic2any.min.js',
};
const STORE_KEY = 'tuganlogo.v1';
const ZIP_PART_BYTES = 400 * 1024 * 1024;

const DEFAULTS = {
  logo: { pos: 'bl', size: 55, margin: 5, opacity: 100, tint: false, color: '#ffffff', shadow: false },
  wm:   { enabled: false, text: '', color: '#ffffff', mode: 'tile', size: 18, opacity: 25, angle: -30, gap: 80 },
  line: { enabled: false, pos: 50, thickness: 6, length: 100, opacity: 80, color: '#ffffff', style: 'solid' },
  out:  { format: 'original', quality: 92, max: '0' },
};
let S = structuredClone(DEFAULTS);

let files = [];          // {id, path, name, ext, file, selected}
let skipped = 0;
let root = null;         // cây thư mục
let expanded = new Set();
let visibleFiles = [];
let currentId = -1;
let curBmp = null;
let showOriginal = false;
let logoSrc = null, wmSrc = null;   // {el,w,h,id,data}
let uid = 0;

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const getExt = n => { const i = n.lastIndexOf('.'); return i < 0 ? '' : n.slice(i + 1).toLowerCase(); };
const getPath = (o, p) => p.split('.').reduce((a, k) => a[k], o);
const setPath = (o, p, v) => { const ks = p.split('.'); const l = ks.pop(); ks.reduce((a, k) => a[k], o)[l] = v; };

function toast(msg, ms = 3200) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, ms);
}
function loadScript(src) {
  loadScript._c = loadScript._c || {};
  return loadScript._c[src] ||= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src; s.onload = res;
    s.onerror = () => { delete loadScript._c[src]; rej(new Error('Không tải được thư viện: ' + src)); };
    document.head.appendChild(s);
  });
}

/* ───────────────────────── Quét thư mục ───────────────────────── */
function isIgnorable(name) { return name.startsWith('.') || name.startsWith('$') || name === 'Thumbs.db'; }

function makeScan() {
  const items = []; let skip = 0;
  return {
    add(path, file) {
      const name = path.split('/').pop();
      if (isIgnorable(name)) return;
      const ext = getExt(name);
      const okType = IMG_EXT.has(ext) || RAW_EXT.has(ext) || (!ext && file.type.startsWith('image/'));
      if (okType) items.push({ path, name, ext, file });
      else skip++;
      if ((items.length + skip) % 200 === 0) $('#stats').textContent = `Đang quét… ${items.length} ảnh`;
    },
    get items() { return items; }, get skipped() { return skip; },
  };
}

async function scanHandle(dir, prefix, scan) {
  for await (const [name, h] of dir.entries()) {
    if (isIgnorable(name)) continue;
    if (h.kind === 'file') scan.add(prefix + name, await h.getFile());
    else await scanHandle(h, prefix + name + '/', scan);
  }
}
async function scanEntry(e, prefix, scan) {
  if (e.isFile) {
    const f = await new Promise((res, rej) => e.file(res, rej));
    scan.add(prefix + e.name, f);
  } else if (e.isDirectory) {
    if (isIgnorable(e.name)) return;
    const r = e.createReader(); let batch;
    do {
      batch = await new Promise((res, rej) => r.readEntries(res, rej));
      for (const c of batch) await scanEntry(c, prefix + e.name + '/', scan);
    } while (batch.length);
  }
}

async function pickFolder() {
  if (window.showDirectoryPicker) {
    try {
      const dir = await showDirectoryPicker({ mode: 'read' });
      const scan = makeScan();
      $('#stats').textContent = 'Đang quét…';
      await scanHandle(dir, dir.name + '/', scan);
      return applyScan(scan);
    } catch (e) { if (e.name === 'AbortError') return; console.warn(e); }
  }
  $('#dirInput').click();   // Safari / Firefox / macOS Finder
}
$('#dirInput').addEventListener('change', e => {
  const scan = makeScan();
  for (const f of e.target.files) scan.add(f.webkitRelativePath || f.name, f);
  e.target.value = '';
  applyScan(scan);
});

function applyScan(scan) {
  if (!scan.items.length) { toast('Không tìm thấy ảnh nào trong thư mục này.'); renderAll(); return; }
  files = scan.items.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }))
    .map((f, i) => ({ ...f, id: i, selected: true }));
  skipped = scan.skipped;
  buildTree();
  expanded = new Set(); markExpanded(root, 0);
  currentId = -1; setCurrentBmp(null);
  renderAll();
  openFile(files[0].id);
}

/* drag & drop thư mục */
let dragDepth = 0;
addEventListener('dragenter', e => { if (e.dataTransfer?.types.includes('Files')) { dragDepth++; $('#dropOverlay').hidden = false; } });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#dropOverlay').hidden = true; } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', async e => {
  e.preventDefault(); dragDepth = 0; $('#dropOverlay').hidden = true;
  const entries = [...(e.dataTransfer.items || [])].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
  const scan = makeScan();
  if (entries.length) { $('#stats').textContent = 'Đang quét…'; for (const en of entries) await scanEntry(en, '', scan); }
  else for (const f of e.dataTransfer.files) scan.add(f.name, f);
  applyScan(scan);
});

/* ───────────────────────── Cây thư mục (giống File Explorer) ───────────────────────── */
function buildTree() {
  root = { name: '', path: '', children: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.split('/'); parts.pop();
    let node = root, acc = '';
    for (const p of parts) {
      acc += (acc ? '/' : '') + p;
      if (!node.children.has(p)) node.children.set(p, { name: p, path: acc, children: new Map(), files: [] });
      node = node.children.get(p);
    }
    node.files.push(f);
  }
}
function markExpanded(node, d) { if (d < 2) for (const c of node.children.values()) { expanded.add(c.path); markExpanded(c, d + 1); } }
function filesOf(node, out = []) { node.files.forEach(f => out.push(f)); node.children.forEach(c => filesOf(c, out)); return out; }

const I_CARET = '<svg class="caret %c" width="12" height="12" viewBox="0 0 12 12"><path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
const I_FOLDER = '<svg class="fi" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
const I_IMG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 18l5-5 4 4 3-3 4 4"/></svg>';

function renderTree() {
  const q = $('#search').value.trim().toLowerCase();
  visibleFiles = [];
  const html = [];
  const walk = (node, depth) => {
    const out = [];
    for (const c of [...node.children.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
      const inner = walk(c, depth + 1);
      if (q && !inner.length) continue;
      const all = filesOf(c), sel = all.filter(f => f.selected).length;
      const open = q || expanded.has(c.path);
      out.push(`<div class="row folder" style="--d:${depth}" data-folder="${esc(c.path)}">${I_CARET.replace('%c', open ? 'open' : '')}` +
        `<input type="checkbox" ${sel === all.length ? 'checked' : ''} ${sel && sel < all.length ? 'data-ind="1"' : ''} aria-label="Chọn thư mục">` +
        `${I_FOLDER}<span class="nm" title="${esc(c.name)}">${esc(c.name)}</span><span class="cnt">${sel}/${all.length}</span></div>`);
      if (open) out.push(...inner);
    }
    for (const f of node.files) {
      if (q && !f.name.toLowerCase().includes(q)) continue;
      visibleFiles.push(f);
      out.push(`<div class="row file ${f.id === currentId ? 'active' : ''}" style="--d:${depth + 0.9}" data-id="${f.id}">` +
        `<input type="checkbox" ${f.selected ? 'checked' : ''} aria-label="Chọn ảnh">${I_IMG}<span class="nm" title="${esc(f.name)}">${esc(f.name)}</span>` +
        `<span class="ext">${esc(f.ext || 'img')}</span></div>`);
    }
    return out;
  };
  html.push(...walk(root, 0));
  const tree = $('#tree'), st = tree.scrollTop;
  tree.innerHTML = html.join('') || '<div class="hint" style="padding:14px">Không có kết quả.</div>';
  tree.scrollTop = st;
  $$('input[data-ind]', tree).forEach(i => i.indeterminate = true);
}

$('#tree').addEventListener('click', e => {
  const row = e.target.closest('.row'); if (!row) return;
  if (row.dataset.folder !== undefined) {
    const p = row.dataset.folder;
    if (e.target.matches('input')) return;
    expanded.has(p) ? expanded.delete(p) : expanded.add(p);
    renderTree();
  } else if (!e.target.matches('input')) openFile(+row.dataset.id);
});
$('#tree').addEventListener('change', e => {
  const row = e.target.closest('.row'); if (!row) return;
  if (row.dataset.folder !== undefined) {
    const node = findNode(row.dataset.folder);
    filesOf(node).forEach(f => f.selected = e.target.checked);
  } else files[+row.dataset.id].selected = e.target.checked;
  renderTree(); renderStats();
});
function findNode(path) { let n = root; for (const p of path.split('/')) n = n.children.get(p); return n; }

$('#btnAll').onclick = () => { files.forEach(f => f.selected = true); renderTree(); renderStats(); };
$('#btnNone').onclick = () => { files.forEach(f => f.selected = false); renderTree(); renderStats(); };
$('#search').addEventListener('input', renderTree);

addEventListener('keydown', e => {
  if (e.target.matches('input[type=text],input[type=search],select')) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); }
});
function step(d) {
  if (!visibleFiles.length) return;
  const i = visibleFiles.findIndex(f => f.id === currentId);
  const n = visibleFiles[Math.min(visibleFiles.length - 1, Math.max(0, i + d))];
  if (n) { openFile(n.id); $('.row.active')?.scrollIntoView({ block: 'nearest' }); }
}
$('#btnPrev').onclick = () => step(-1);
$('#btnNext').onclick = () => step(1);

function renderStats() {
  const el = $('#stats');
  if (!files.length) { el.textContent = ''; return; }
  const sel = files.filter(f => f.selected).length;
  el.textContent = `${files.length} ảnh · đã chọn ${sel}` + (skipped ? ` · bỏ qua ${skipped} file khác` : '');
  $('#btnZip').disabled = $('#btnDir').disabled = !sel;
}
function renderAll() {
  const has = files.length > 0;
  $('#empty').hidden = has; $('#tree').hidden = !has;
  $('.pane-head', $('.explorer')).style.display = has ? '' : 'none';
  if (has) renderTree();
  renderStats();
}

/* ───────────────────────── Giải mã ảnh (JPG/PNG/HEIC/RAW…) ───────────────────────── */
async function decodeFile(file) {
  const ext = getExt(file.name);
  if (RAW_EXT.has(ext)) return decodeRaw(file);
  for (const opt of [{ imageOrientation: 'from-image' }, undefined]) {
    try { return await createImageBitmap(file, opt); } catch (_) {}
  }
  if (ext === 'heic' || ext === 'heif' || /hei[cf]/.test(file.type)) {
    await loadScript(LIB.heic);
    const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.95 });
    return createImageBitmap(Array.isArray(out) ? out[0] : out);
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    return await createImageBitmap(img);
  } catch (_) { throw new Error('Trình duyệt không giải mã được định dạng này'); }
  finally { URL.revokeObjectURL(url); }
}

/* RAW/DNG: lấy ảnh JPEG xem trước lớn nhất nhúng trong file */
async function decodeRaw(file) {
  try { return await createImageBitmap(file); } catch (_) {}
  const buf = new Uint8Array(await file.arrayBuffer());
  const starts = [];
  for (let i = 0; i < buf.length - 3 && starts.length < 16; i++) {
    i = buf.indexOf(0xFF, i); if (i < 0) break;
    if (buf[i + 1] === 0xD8 && buf[i + 2] === 0xFF) starts.push(i);
  }
  let best = null;
  for (const s of starts) {
    try {
      const b = await createImageBitmap(file.slice(s, file.size, 'image/jpeg'), { imageOrientation: 'from-image' });
      if (!best || b.width * b.height > best.width * best.height) { best?.close(); best = b; } else b.close();
    } catch (_) {}
  }
  if (!best) throw new Error('File RAW không có ảnh xem trước dùng được');
  return best;
}

/* ───────────────────────── Vẽ: logo / watermark / line ───────────────────────── */
const tintCache = new Map();
function tinted(src, color) {
  const k = src.id + color;
  if (!tintCache.has(k)) {
    const c = document.createElement('canvas'); c.width = src.w; c.height = src.h;
    const x = c.getContext('2d'); x.drawImage(src.el, 0, 0, src.w, src.h);
    x.globalCompositeOperation = 'source-in'; x.fillStyle = color; x.fillRect(0, 0, src.w, src.h);
    if (tintCache.size > 8) tintCache.clear();
    tintCache.set(k, c);
  }
  return tintCache.get(k);
}

function composite(ctx, bmp, W, H, plain) {
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(bmp, 0, 0, W, H);
  if (plain) return;
  drawLine(ctx, W, H);
  drawWatermark(ctx, W, H);
  drawLogo(ctx, W, H);
}

function drawLine(ctx, W, H) {
  const L = S.line; if (!L.enabled) return;
  const lw = Math.max(1, L.thickness * W / 1000);
  const len = W * L.length / 100, x0 = (W - len) / 2, y = H * L.pos / 100;
  ctx.save();
  ctx.globalAlpha = L.opacity / 100; ctx.strokeStyle = L.color; ctx.lineWidth = lw;
  if (L.style === 'dashed') ctx.setLineDash([lw * 4, lw * 3]);
  ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + len, y); ctx.stroke();
  ctx.restore();
}

function drawWatermark(ctx, W, H) {
  const M = S.wm; if (!M.enabled) return;
  const text = M.text.trim();
  if (!wmSrc && !text) return;
  const w = W * M.size / 100;
  let h, draw;
  if (wmSrc) {
    h = w * wmSrc.h / wmSrc.w;
    const el = wmSrc.el;
    draw = (cx, cy) => ctx.drawImage(el, cx - w / 2, cy - h / 2, w, h);
  } else {
    ctx.save(); ctx.font = '700 100px system-ui,"Segoe UI",Arial,sans-serif';
    const tw = ctx.measureText(text).width || 1; ctx.restore();
    const fs = 100 * w / tw; h = fs * 1.15;
    draw = (cx, cy) => { ctx.font = `700 ${fs}px system-ui,"Segoe UI",Arial,sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = M.color; ctx.fillText(text, cx, cy); };
  }
  ctx.save();
  ctx.globalAlpha = M.opacity / 100;
  ctx.translate(W / 2, H / 2); ctx.rotate(M.angle * Math.PI / 180);
  if (M.mode === 'center') draw(0, 0);
  else {
    const gap = w * M.gap / 100;
    const sx = w + gap, sy = h + gap * 0.6, D = Math.hypot(W, H);
    let row = 0;
    for (let y = -D / 2 - sy; y <= D / 2 + sy; y += sy, row++)
      for (let x = -D / 2 - sx + (row % 2 ? sx / 2 : 0); x <= D / 2 + sx; x += sx) draw(x, y);
  }
  ctx.restore();
}

function drawLogo(ctx, W, H) {
  const L = S.logo; if (!logoSrc) return;
  let lw = W * L.size / 100, lh = lw * logoSrc.h / logoSrc.w;
  if (lh > H * 0.8) { lh = H * 0.8; lw = lh * logoSrc.w / logoSrc.h; }
  const m = W * L.margin / 100, [r, c] = [L.pos[0], L.pos[1]];
  const x = c === 'l' ? m : c === 'r' ? W - lw - m : (W - lw) / 2;
  const y = r === 't' ? m : r === 'b' ? H - lh - m : (H - lh) / 2;
  ctx.save();
  ctx.globalAlpha = L.opacity / 100;
  if (L.shadow) { ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = lw * 0.03; ctx.shadowOffsetY = lw * 0.008; }
  ctx.drawImage(L.tint ? tinted(logoSrc, L.color) : logoSrc.el, x, y, lw, lh);
  ctx.restore();
}

/* ───────────────────────── Xem trước ───────────────────────── */
const pv = $('#pv'), pctx = pv.getContext('2d');
let sample = null;
function getSample() {
  if (sample) return sample;
  const c = document.createElement('canvas'); c.width = 1600; c.height = 1067;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 1067); g.addColorStop(0, '#9fc4e8'); g.addColorStop(.62, '#e4ecf2'); g.addColorStop(.62, '#7b6a5a'); g.addColorStop(1, '#4a3f35');
  x.fillStyle = g; x.fillRect(0, 0, 1600, 1067);
  x.fillStyle = 'rgba(255,255,255,.55)'; x.font = '600 34px system-ui,sans-serif'; x.textAlign = 'center';
  x.fillText('Ảnh mẫu — chọn thư mục để xem trước trên ảnh thật', 800, 420);
  return sample = c;
}
let raf = 0;
function schedule() { cancelAnimationFrame(raf); raf = requestAnimationFrame(renderPreview); }
function renderPreview() {
  const bmp = curBmp || getSample();
  const sc = Math.min(1, 1800 / bmp.width);
  const w = Math.round(bmp.width * sc), h = Math.round(bmp.height * sc);
  if (pv.width !== w || pv.height !== h) { pv.width = w; pv.height = h; }
  composite(pctx, bmp, w, h, showOriginal);
}
function setCurrentBmp(b) { curBmp?.close?.(); curBmp = b; }

let openToken = 0;
async function openFile(id) {
  const f = files[id]; if (!f) return;
  currentId = id; renderTree();
  const tok = ++openToken, msg = $('#pvMsg');
  $('#pvName').textContent = f.path; $('#pvMeta').textContent = '';
  msg.textContent = 'Đang tải ảnh…'; msg.hidden = false;
  try {
    const bmp = await decodeFile(f.file);
    if (tok !== openToken) { bmp.close(); return; }
    setCurrentBmp(bmp); msg.hidden = true;
    $('#pvMeta').textContent = `${bmp.width}×${bmp.height} · ${(f.file.size / 1048576).toFixed(1)} MB`;
    schedule();
  } catch (err) {
    if (tok !== openToken) return;
    setCurrentBmp(null); msg.textContent = `Không mở được “${f.name}”: ${err.message}`; schedule();
  }
}
const orig = $('#btnOrig');
orig.addEventListener('pointerdown', () => { showOriginal = true; schedule(); });
['pointerup', 'pointerleave', 'pointercancel'].forEach(t => orig.addEventListener(t, () => { if (showOriginal) { showOriginal = false; schedule(); } }));

/* ───────────────────────── Cấu hình & lưu trữ ───────────────────────── */
function onChange() { schedule(); save(); }
function save() {
  clearTimeout(save._t);
  save._t = setTimeout(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ S, logo: logoSrc?.data || null, wm: wmSrc?.data || null })); } catch (_) {}
  }, 300);
}
function updOut(k) {
  const o = $(`output[data-for="${k}"]`); if (!o) return;
  o.textContent = getPath(S, k) + o.dataset.unit;
}
function syncControls() {
  $$('[data-k]').forEach(el => {
    const v = getPath(S, el.dataset.k);
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
    updOut(el.dataset.k);
  });
  $$('#posGrid button').forEach(b => b.classList.toggle('on', b.dataset.pos === S.logo.pos));
}
function bindControls() {
  $$('[data-k]').forEach(el => {
    el.addEventListener('input', () => {
      const k = el.dataset.k;
      const v = el.type === 'checkbox' ? el.checked : (el.type === 'range' ? +el.value : el.value);
      setPath(S, k, v); updOut(k); onChange();
    });
  });
  $('#posGrid').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    S.logo.pos = b.dataset.pos; syncControls(); onChange();
  });
  $$('.swatches').forEach(sw => sw.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    setPath(S, sw.dataset.target, b.dataset.c); syncControls(); onChange();
  }));
  $('#btnReset').onclick = () => { S = structuredClone(DEFAULTS); syncControls(); onChange(); toast('Đã đặt lại cấu hình (giữ nguyên logo).'); };
}

function trimTransparent(el, w, h, data) {
  try {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d'); x.drawImage(el, 0, 0, w, h);
    const px = x.getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let i = 0; i < w; i++) {
        if (px[(y * w + i) * 4 + 3] > 2) {
          if (i < minX) minX = i;
          if (i > maxX) maxX = i;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || (minX === 0 && minY === 0 && maxX === w - 1 && maxY === h - 1)) {
      return { el, w, h, data };
    }
    const cw = maxX - minX + 1, ch = maxY - minY + 1;
    const out = document.createElement('canvas'); out.width = cw; out.height = ch;
    out.getContext('2d').drawImage(c, minX, minY, cw, ch, 0, 0, cw, ch);
    return { el: out, w: cw, h: ch, data: out.toDataURL('image/png') };
  } catch (_) {
    return { el, w, h, data };
  }
}
function loadImageSrc(data) {
  return new Promise((res, rej) => {
    const el = new Image();
    el.onload = () => {
      const t = trimTransparent(el, el.naturalWidth || 512, el.naturalHeight || 512, data);
      res({ ...t, id: ++uid });
    };
    el.onerror = () => rej(new Error('Không đọc được ảnh'));
    el.src = data;
  });
}
function readDataURL(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
}
function setThumb(id, src, clearId) {
  const t = $(id);
  t.innerHTML = src ? `<img alt="" src="${src.data}">` : `<span>${id === '#logoThumb' ? 'Chưa có logo' : 'Chưa có ảnh'}</span>`;
  $(clearId).hidden = !src;
}
async function importLogo(kind, file) {
  try {
    const src = await loadImageSrc(await readDataURL(file));
    if (kind === 'logo') { logoSrc = src; setThumb('#logoThumb', src, '#logoClear'); }
    else { wmSrc = src; S.wm.enabled = true; syncControls(); setThumb('#wmThumb', src, '#wmClear'); }
    onChange();
  } catch (e) { toast(e.message); }
}
$('#logoFile').addEventListener('change', e => { if (e.target.files[0]) importLogo('logo', e.target.files[0]); e.target.value = ''; });
$('#wmFile').addEventListener('change', e => { if (e.target.files[0]) importLogo('wm', e.target.files[0]); e.target.value = ''; });
$('#logoClear').onclick = () => { logoSrc = null; setThumb('#logoThumb', null, '#logoClear'); onChange(); };
$('#wmClear').onclick = () => { wmSrc = null; setThumb('#wmThumb', null, '#wmClear'); onChange(); };

async function restore() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); if (!d) return;
    for (const k of Object.keys(DEFAULTS)) Object.assign(S[k], d.S?.[k] || {});
    if (d.logo) { logoSrc = await loadImageSrc(d.logo); setThumb('#logoThumb', logoSrc, '#logoClear'); }
    if (d.wm) { wmSrc = await loadImageSrc(d.wm); setThumb('#wmThumb', wmSrc, '#wmClear'); }
  } catch (_) {}
}

/* ───────────────────────── Xuất hàng loạt ───────────────────────── */
const modal = { box: $('#modal'), cancel: false };
function modalOpen(title) {
  modal.cancel = false;
  $('#mTitle').textContent = title; $('#mBar').style.width = '0'; $('#mText').textContent = '';
  $('#mLog').hidden = true; $('#mLog').textContent = '';
  $('#mCancel').hidden = false; $('#mClose').hidden = true; modal.box.hidden = false;
}
$('#mCancel').onclick = () => { modal.cancel = true; $('#mCancel').disabled = true; };
$('#mClose').onclick = () => modal.box.hidden = true;

function outExt(f) {
  const fmt = S.out.format;
  if (fmt === 'jpeg') return 'jpg';
  if (fmt === 'original') return f.ext === 'png' ? 'png' : f.ext === 'webp' ? 'webp' : 'jpg';
  return fmt;
}
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

function outputRoot() {
  const tops = new Set(files.map(f => f.path.split('/')[0]));
  const single = tops.size === 1 && files.every(f => f.path.includes('/'));
  return { single, top: single ? [...tops][0] : null };
}

async function runExport(mode) {
  const items = files.filter(f => f.selected);
  if (!items.length) return toast('Chưa chọn ảnh nào để xuất.');
  if (!logoSrc && !(S.wm.enabled && (wmSrc || S.wm.text.trim())) && !S.line.enabled &&
      !confirm('Chưa có logo / watermark / đường kẻ nào. Vẫn xuất ảnh?')) return;

  let outDir = null, JSZipCtor = null, zip = null, zipBytes = 0, part = 1;
  try {
    if (mode === 'dir') outDir = await showDirectoryPicker({ mode: 'readwrite' });
    else { await loadScript(LIB.jszip); JSZipCtor = JSZip; zip = new JSZipCtor(); }
  } catch (e) { if (e.name !== 'AbortError') toast(e.message); return; }

  const { single, top } = outputRoot();
  const outTop = (single ? top : 'output') + '_logo';
  const mapPath = p => single ? outTop + p.slice(top.length) : outTop + '/' + p;
  const dirCache = new Map();
  const getDir = async parts => {
    let h = outDir, key = '';
    for (const p of parts) {
      key += '/' + p;
      if (!dirCache.has(key)) dirCache.set(key, await h.getDirectoryHandle(p, { create: true }));
      h = dirCache.get(key);
    }
    return h;
  };
  const used = new Set(), errors = [];
  const cv = document.createElement('canvas'), ctx = cv.getContext('2d');
  const maxSide = +S.out.max || 0;

  const flushZip = async final => {
    if (!zip || !zipBytes) return;
    $('#mText').textContent = 'Đang nén ZIP…';
    const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
    const name = `${outTop}${final && part === 1 ? '' : '_phan' + part}.zip`;
    download(blob, name); part++; zip = new JSZipCtor(); zipBytes = 0;
    await new Promise(r => setTimeout(r, 600));
  };

  modalOpen(mode === 'dir' ? 'Đang lưu vào thư mục…' : 'Đang tạo ảnh…');
  let done = 0;
  for (const f of items) {
    if (modal.cancel) break;
    $('#mText').textContent = `${done + 1}/${items.length} — ${f.path}`;
    try {
      const bmp = await decodeFile(f.file);
      let sc = maxSide ? Math.min(1, maxSide / Math.max(bmp.width, bmp.height)) : 1;
      const px = bmp.width * bmp.height * sc * sc; if (px > 120e6) sc *= Math.sqrt(120e6 / px);
      const W = Math.max(1, Math.round(bmp.width * sc)), H = Math.max(1, Math.round(bmp.height * sc));
      cv.width = W; cv.height = H;
      composite(ctx, bmp, W, H, false); bmp.close();
      const ext = outExt(f);
      const blob = await new Promise(r => cv.toBlob(r, MIME[ext], S.out.quality / 100));
      if (!blob) throw new Error('Không tạo được ảnh đầu ra');

      let p = mapPath(f.path).replace(/\.[^./]+$/, '') ;
      let name = p + '.' + ext, n = 1;
      while (used.has(name.toLowerCase())) name = `${p}_${++n}.${ext}`;
      used.add(name.toLowerCase());

      if (outDir) {
        const parts = name.split('/'), fn = parts.pop();
        const fh = await (await getDir(parts)).getFileHandle(fn, { create: true });
        const w = await fh.createWritable(); await w.write(blob); await w.close();
      } else {
        zip.file(name, blob, { compression: 'STORE' }); zipBytes += blob.size;
        if (zipBytes >= ZIP_PART_BYTES) await flushZip(false);
      }
    } catch (err) { errors.push(`${f.path}: ${err.message}`); }
    done++; $('#mBar').style.width = (done / items.length * 100) + '%';
  }
  if (zip && !modal.cancel) await flushZip(true);

  const ok = done - errors.length;
  $('#mTitle').textContent = modal.cancel ? 'Đã huỷ' : 'Hoàn tất';
  $('#mText').textContent = `Đã xuất ${ok}/${items.length} ảnh` + (mode === 'dir' ? ` vào thư mục “${outTop}”.` : '.') + (errors.length ? ` Lỗi: ${errors.length}.` : '');
  if (errors.length) { $('#mLog').hidden = false; $('#mLog').textContent = errors.join('\n'); }
  $('#mCancel').hidden = true; $('#mCancel').disabled = false; $('#mClose').hidden = false;
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
$('#btnZip').onclick = () => runExport('zip');
$('#btnDir').onclick = () => runExport('dir');

/* ───────────────────────── Khởi động ───────────────────────── */
$('#btnPick').onclick = $('#btnPick2').onclick = pickFolder;
(async function init() {
  await restore();
  bindControls(); syncControls();
  if (!window.showDirectoryPicker) {
    $('#btnDir').hidden = true;
    $('#exportHint').textContent = 'Trình duyệt này không hỗ trợ lưu thẳng vào thư mục — dùng ZIP (tự chia phần nếu quá lớn). Dùng Chrome/Edge để lưu trực tiếp.';
  } else $('#exportHint').textContent = 'Giữ nguyên cấu trúc thư mục con. Ảnh gốc không bị thay đổi.';
  renderAll(); schedule();
})();
