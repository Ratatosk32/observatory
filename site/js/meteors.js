import * as K from './kit.js';
import { PICK, ZONES } from './places.js';
import * as SKY from './skycalc.js';

const DEG = Math.PI / 180, RE = 6371;
const { esc, fmtN, MON, clamp } = K;
const clear = (h, a = '00') => (/^#[0-9a-f]{6}$/i.test(h) ? h + a : h);

export const M = { ready: false, err: '', d: null, n: 0, nf: 0, feat: -1, span: { a: 45, b: 125, ma: 80, mb: 110 }, front: [], segs: null, nSeg: 0, drawn: 0, total: 0 };
export const handoff = { toOrbit: -1, toTrail: -1 };
let loading = null;

export function load() {
  if (!loading) loading = K.loadJson('data/meteors.json').then(decode).catch((e) => { M.err = 'did not load'; throw e; });
  return loading;
}

function pct(h, p) {
  const tot = h.n.reduce((a, b) => a + b, 0);
  let acc = 0;
  for (let k = 0; k < h.n.length; k++) { acc += h.n[k]; if (acc >= p * tot) return h.lo + (k + 0.5) * h.step; }
  return h.lo + h.n.length * h.step;
}
const r5 = (v, f = Math.round) => f(v / 5) * 5;

function decode(d) {
  const fg = d.fg, bg = d.bg, sc = d.meta.bgScale, nf = fg.length, nb = bg.t.length, n = nf + nb;
  const ix = new Map(d.showers.map((s, k) => [s.c, k]));
  const F = () => new Float32Array(n);
  const A = { t: new Float64Array(n), la0: F(), lo0: F(), h0: F(), la1: F(), lo1: F(), h1: F(), mag: F(), vg: F(), q: F(), e: F(), inc: F(), node: F(), peri: F(), sh: new Int16Array(n), u: new Float32Array(n * 6) };
  for (let k = 0; k < nf; k++) {
    const f = fg[k];
    A.t[k] = f.t; A.la0[k] = f.b[0]; A.lo0[k] = f.b[1]; A.h0[k] = f.b[2]; A.la1[k] = f.e[0]; A.lo1[k] = f.e[1]; A.h1[k] = f.e[2];
    A.mag[k] = f.mag == null ? 99 : f.mag; A.vg[k] = f.vg; A.sh[k] = f.sh && ix.has(f.sh) ? ix.get(f.sh) : -1;
    A.q[k] = f.q; A.e[k] = f.el[1]; A.inc[k] = f.el[2]; A.node[k] = f.el[3]; A.peri[k] = f.el[4];
  }
  for (let j = 0; j < nb; j++) {
    const k = nf + j;
    A.t[k] = bg.t[j] / sc.t; A.la0[k] = bg.latb[j] / sc.latb; A.lo0[k] = bg.lonb[j] / sc.lonb;
    A.la1[k] = A.la0[k] + bg.dlat[j] / sc.dlat; A.lo1[k] = A.lo0[k] + bg.dlon[j] / sc.dlon;
    A.h0[k] = bg.hb[j] / sc.hb; A.h1[k] = bg.he[j] / sc.he; A.mag[k] = bg.mag[j] / sc.mag; A.vg[k] = bg.vg[j] / sc.vg; A.sh[k] = bg.sh[j];
    A.q[k] = bg.q[j] / sc.q; A.e[k] = bg.e[j] / sc.e; A.inc[k] = bg.i[j] / sc.i; A.node[k] = bg.node[j] / sc.node; A.peri[k] = bg.peri[j] / sc.peri;
  }
  for (let k = 0; k < n; k++) {
    for (const [o, la, lo] of [[0, A.la0[k], A.lo0[k]], [3, A.la1[k], A.lo1[k]]]) {
      const cl = Math.cos(la * DEG);
      A.u[k * 6 + o] = cl * Math.cos(lo * DEG); A.u[k * 6 + o + 1] = cl * Math.sin(lo * DEG); A.u[k * 6 + o + 2] = Math.sin(la * DEG);
    }
  }
  const top = d.showers[0], mf = d.meta.featured;
  M.feat = mf && ix.has(mf.c) ? ix.get(mf.c) : top && top.est && top.n >= 300 && top.n >= 0.2 * d.meta.n ? 0 : -1;
  const rank = (k) => (A.sh[k] === M.feat && M.feat >= 0 ? 0 : A.sh[k] >= 0 ? 1 : 2);
  const hash = (k) => ((Math.imul(k + 1, 2654435761) >>> 0) % 1000) / 1000;
  M.order = Int32Array.from([...Array(n).keys()].sort((a, b) => rank(a) + hash(a) - rank(b) - hash(b)));
  M.span = { a: r5(pct(d.hist.htEnd, 0.005), Math.floor), b: r5(pct(d.hist.htBeg, 0.995), Math.ceil), ma: r5(pct(d.hist.htEnd, 0.1)), mb: r5(pct(d.hist.htBeg, 0.9)) };
  M.cover = new Set();
  const cs = d.cover.cell;
  for (const [la, lo] of d.cover.cells) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) M.cover.add(`${la + a * cs},${(((lo + b * cs) + 540) % 360) - 180}`);
  M.T0 = Date.parse(d.meta.t0) / 1000;
  M.A = A; M.d = d; M.n = n; M.nf = nf; M.segs = new Float32Array(n * 5); M.ready = true;
  return M;
}

export const isFg = (k) => k >= 0 && k < M.nf;
export const fgOf = (k) => (isFg(k) ? M.d.fg[k] : null);
export const showerOf = (k) => (M.A.sh[k] >= 0 ? M.d.showers[M.A.sh[k]] : null);
export const featured = () => (M.ready && M.feat >= 0 ? M.d.showers[M.feat] : null);
const single = (name) => name.replace(/ids$/, 'id').replace(/ids /, 'id ');
export const utcOf = (k) => M.T0 + M.A.t[k];
export const mjdOf = (k) => utcOf(k) / 86400 + 40587;
const pad = (v) => String(v).padStart(2, '0');
export const hhmm = (s) => { const d = new Date(s * 1000); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
export const dayOf = (s) => { const d = new Date(s * 1000); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
export const windowText = () => `${dayOf(Date.parse(M.d.meta.t0) / 1000)} ${hhmm(Date.parse(M.d.meta.t0) / 1000)} – ${dayOf(Date.parse(M.d.meta.t1) / 1000)} ${hhmm(Date.parse(M.d.meta.t1) / 1000)} UTC`;
const minus = (v, d = 1) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(d);
const llStr = (lat, lon) => `${Math.abs(lat).toFixed(1)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(1)}° ${lon >= 0 ? 'E' : 'W'}`;
function gcKm(a, b, c, d) {
  const p1 = a * DEG, p2 = c * DEG, dl = (d - b) * DEG;
  return 2 * RE * Math.asin(Math.sqrt(Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2));
}
const PLACES = [...new Map([...PICK, ...Object.values(ZONES)].map((p) => [p.label, p])).values()];
export function placeOf(k) {
  const la = M.A.la1[k], lo = M.A.lo1[k];
  let best = null, bd = 600;
  for (const p of PLACES) { const g = gcKm(la, lo, p.lat, p.lon); if (g < bd) { bd = g; best = p; } }
  if (!best) return `at ${llStr(la, lo)}`;
  if (bd < 100) return `near ${best.label}`;
  const y = Math.sin((lo - best.lon) * DEG) * Math.cos(la * DEG), x = Math.cos(best.lat * DEG) * Math.sin(la * DEG) - Math.sin(best.lat * DEG) * Math.cos(la * DEG) * Math.cos((lo - best.lon) * DEG);
  const dir = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((Math.atan2(y, x) / DEG + 360) % 360) / 45) % 8];
  return `${Math.round(bd / 10) * 10} km ${dir} of ${best.label}`;
}
export function kindOf(k) { const m = M.A.mag[k]; return m <= -4 ? 'Fireball' : m <= -2 ? 'Bright meteor' : 'Meteor'; }
export const titleOf = (k) => `${kindOf(k)} ${placeOf(k)}`;
export function showerLine(k) {
  const s = showerOf(k);
  return s ? `${single(s.name)}${s.est ? '' : ', not yet a confirmed shower'}` : 'Not linked to a shower';
}
export const orbitOpen = (k) => !(M.A.e[k] < 1) || !(M.A.q[k] > 0);
export function orbitOf(k) {
  if (orbitOpen(k)) return null;
  const A = M.A;
  return [A.q[k] / (1 - A.e[k]), A.e[k], A.inc[k], A.node[k], A.peri[k]];
}

export function chips(k) {
  const A = M.A, f = fgOf(k), s = showerOf(k), out = [s ? single(s.name) : 'Not linked to a shower'];
  if (s && !s.est) out.push('Not yet a confirmed shower');
  if (!f) { if (A.mag[k] <= -2 && A.mag[k] < 90) out.push(`${A.mag[k] <= -4 ? 'Fireball' : 'Bright'}, ${minus(A.mag[k])} mag`); out.push(`${Math.round(A.vg[k])} km/s`); return out; }
  const short = {
    fireball: () => `Fireball, ${minus(f.mag)} mag`, bright: () => `Bright, ${minus(f.mag)} mag`, deep: () => `Down to ${Math.round(f.e[2])} km`,
    fast: () => `${Math.round(f.vg)} km/s`, slow: () => `Slow, ${f.vg.toFixed(1)} km/s`, grazer: () => 'Earth-grazer', long: () => `Long, ${Math.round(f.len)} km`,
    unbound: () => 'Open orbit', sunskim: () => `Sun-skimmer, q ${f.q.toFixed(3)} AU`, stations: () => `${f.ns} stations`,
  };
  for (const [key] of f.why) if (short[key]) out.push(short[key]());
  return out;
}
const chipsHtml = (list) => `<div class="why">${list.slice(0, 3).map((c, i) => `<span class="chip${i === 0 ? ' lead' : ''}" title="${esc(c)}">${esc(c)}</span>`).join('')}</div>`;

const grid = { cells: null, w: 0, h: 0, cell: 0 };
function P(v, k, o, s, out, j) {
  const b = v.b, x = M.A.u[k * 6 + o], y = M.A.u[k * 6 + o + 1], z = M.A.u[k * 6 + o + 2];
  const dz = x * b.c[0] + y * b.c[1] + z * b.c[2];
  const px = (x * b.e[0] + y * b.e[1] + z * b.e[2]) * s, py = (x * b.n[0] + y * b.n[1] + z * b.n[2]) * s;
  out[j] = v.cx + v.r * px; out[j + 1] = v.cy - v.r * py;
  return dz > 0 || px * px + py * py > 1;
}
const seg = new Float32Array(4);
function segOf(v, k, minLen) {
  if (!P(v, k, 0, 1 + M.A.h0[k] / RE, seg, 0) || !P(v, k, 3, 1 + M.A.h1[k] / RE, seg, 2)) return false;
  const dx = seg[2] - seg[0], dy = seg[3] - seg[1], L = Math.hypot(dx, dy);
  if (L < minLen) {
    const ux = L > 0.01 ? dx / L : 0, uy = L > 0.01 ? dy / L : 1, mx = (seg[0] + seg[2]) / 2, my = (seg[1] + seg[3]) / 2;
    seg[0] = mx - ux * minLen / 2; seg[1] = my - uy * minLen / 2; seg[2] = mx + ux * minLen / 2; seg[3] = my + uy * minLen / 2;
  }
  return !(Math.max(seg[0], seg[2]) < -4 || Math.min(seg[0], seg[2]) > v.w + 4 || Math.max(seg[1], seg[3]) < -4 || Math.min(seg[1], seg[3]) > v.h + 4);
}

export function draw(g, v) {
  if (!M.ready) return;
  const A = M.A, cell = v.moving ? 14 : 9, gw = Math.ceil(v.w / cell) + 1, gh = Math.ceil(v.h / cell) + 1, minLen = 5;
  if (!grid.cells || grid.cells.length < gw * gh) grid.cells = new Uint8Array(gw * gh); else grid.cells.fill(0, 0, gw * gh);
  const paths = [new Path2D(), new Path2D(), new Path2D()];
  let nSeg = 0, total = 0;
  for (let q = 0; q < M.n; q++) {
    const k = M.order[q];
    if (!segOf(v, k, minLen)) continue;
    total++;
    const ci = Math.floor((seg[0] + seg[2]) / 2 / cell) + Math.floor((seg[1] + seg[3]) / 2 / cell) * gw;
    if (ci < 0 || ci >= gw * gh || grid.cells[ci]) continue;
    grid.cells[ci] = 1;
    const cls = A.sh[k] >= 0 && A.sh[k] === M.feat ? 0 : A.sh[k] >= 0 ? 1 : 2, p = paths[cls];
    p.moveTo(seg[0], seg[1]); p.lineTo(seg[2], seg[3]);
    M.segs.set([k, seg[0], seg[1], seg[2], seg[3]], nSeg * 5); nSeg++;
  }
  M.nSeg = nSeg; M.drawn = nSeg; M.total = total;
  g.save();
  g.lineCap = 'round';
  const alpha = v.dark ? [0.85, 0.6, 0.38] : [1, 1, 0.85];
  if (!v.dark) { g.strokeStyle = v.ink; g.lineWidth = 2.6; [0.45, 0.45, 0.3].forEach((a, i) => { g.globalAlpha = a * v.alpha; g.stroke(paths[i]); }); }
  g.strokeStyle = v.meteor;
  for (let i = 2; i >= 0; i--) { g.globalAlpha = alpha[i] * v.alpha; g.lineWidth = i === 0 ? 1.3 : 1; g.stroke(paths[i]); }
  g.globalAlpha = v.alpha;
  M.front = [];
  const used = new Map(), nFront = v.phone ? 6 : 12;
  for (let k = 0; k < M.nf && M.front.length < nFront; k++) {
    if (!segOf(v, k, minLen)) continue;
    const key = Math.floor(seg[2] / 24) * 10000 + Math.floor(seg[3] / 24), c = used.get(key) || 0;
    if (c >= 2) continue;
    used.set(key, c + 1);
    const [x0, y0, x1, y1] = seg;
    M.front.push({ k, x: x1, y: y1 });
    const gr = g.createLinearGradient(x0, y0, x1, y1);
    gr.addColorStop(0, clear(v.gold)); gr.addColorStop(1, v.gold);
    g.strokeStyle = gr; g.lineWidth = 2; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    const rg = g.createRadialGradient(x1, y1, 0, x1, y1, 6);
    rg.addColorStop(0, v.gold); rg.addColorStop(1, clear(v.gold));
    g.fillStyle = rg; g.beginPath(); g.arc(x1, y1, 6, 0, 6.2832); g.fill();
    g.fillStyle = v.dark ? '#fff6e0' : v.gold; g.beginPath(); g.arc(x1, y1, 1.6, 0, 6.2832); g.fill();
    g.strokeStyle = v.gold; g.lineWidth = 1; g.globalAlpha = 0.9 * v.alpha;
    g.beginPath(); g.moveTo(x1 - 8, y1); g.lineTo(x1 + 8, y1); g.moveTo(x1, y1 - 8); g.lineTo(x1, y1 + 8); g.stroke();
    g.globalAlpha = v.alpha;
  }
  if (v.sel >= 0 && segOf(v, v.sel, minLen)) {
    const [x0, y0, x1, y1] = seg, ux = x1 - x0, uy = y1 - y0, ul = Math.hypot(ux, uy) || 1;
    g.strokeStyle = v.gold; g.lineWidth = 1; g.globalAlpha = 0.6 * v.alpha; g.setLineDash([3, 4]);
    g.beginPath(); g.moveTo(x0 - ux / ul * 90, y0 - uy / ul * 90); g.lineTo(x0, y0); g.stroke(); g.setLineDash([]);
    g.globalAlpha = v.alpha; g.shadowColor = v.gold; g.shadowBlur = 8; g.lineWidth = 3;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.shadowBlur = 0;
    g.lineWidth = 2; g.beginPath(); g.arc(x1, y1, 9, 0, 6.2832); g.stroke();
    const right = x1 < v.w * 0.65, lx = x1 + (right ? 44 : -44), ly = clamp(y1 - 34, 24, v.h - 30);
    g.lineWidth = 1.5; g.beginPath(); g.moveTo(x1 + (right ? 7 : -7), y1 - 6); g.lineTo(lx, ly + 4); g.stroke();
    K.annotate(g, titleOf(v.sel), lx + (right ? 4 : -4), ly, { size: 17, color: v.ink, align: right ? 'left' : 'right' });
    K.text(g, `${Math.round(M.A.vg[v.sel])} km/s · lit at ${Math.round(M.A.h0[v.sel])} km, out at ${Math.round(M.A.h1[v.sel])} km`, lx + (right ? 4 : -4), ly + 15, { size: 11.5, color: v.ink2, align: right ? 'left' : 'right', halo: true });
  }
  g.restore();
}

export function pick(x, y, touch) {
  if (!M.ready) return -1;
  const rf = touch ? 20 : 14;
  let best = -1, bd = rf * rf;
  for (const f of M.front) { const d = (f.x - x) ** 2 + (f.y - y) ** 2; if (d < bd) { bd = d; best = f.k; } }
  if (best >= 0) return best;
  const rs = touch ? 12 : 6;
  bd = rs * rs;
  const S = M.segs;
  for (let j = 0; j < M.nSeg; j++) {
    const o = j * 5, ax = S[o + 1], ay = S[o + 2], bx = S[o + 3], by = S[o + 4], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / L2, 0, 1), d = (ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2;
    if (d < bd) { bd = d; best = S[o]; }
  }
  return best;
}
export function endOf(v, k) { return segOf(v, k, 5) ? [seg[2], seg[3]] : null; }

const noCam = { key: '', cv: null };
export function drawNoCameras(g, v, invert, key, w, h, dpr) {
  if (!M.ready) return;
  if (noCam.key !== key) {
    noCam.key = key;
    const cv = noCam.cv || (noCam.cv = document.createElement('canvas'));
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
    c.fillStyle = v.ink;
    const step = 9, cs = M.d.cover.cell;
    for (let y = step / 2; y < h; y += step) for (let x = (y / step % 2) * step / 2 + step / 2; x < w; x += step) {
      const ll = invert(x, y);
      if (!ll) continue;
      const key2 = `${Math.floor(ll[0] / cs) * cs},${Math.floor(((ll[1] + 180) % 360 + 360) % 360 / cs) * cs - 180}`;
      if (!M.cover.has(key2)) c.fillRect(x - 0.6, y - 0.6, 1.2, 1.2);
    }
  }
  g.save(); g.globalAlpha = (v.dark ? 0.32 : 0.4) * v.alpha; g.drawImage(noCam.cv, 0, 0, w, h); g.restore();
}

export function tipHtml(k) {
  return `<b>${esc(titleOf(k))}</b><br>${esc(showerLine(k))} · ${Math.round(M.A.vg[k])} km/s · burned out at ${Math.round(M.A.h1[k])} km`;
}

export function ladderSel(k) {
  const f = fgOf(k), pk = f && f.pk != null ? f.pk : (M.A.h0[k] + M.A.h1[k]) / 2;
  return {
    sel: { km: pk, comovingKm: null, z: null, label: titleOf(k), how: 'measured', words: `${f && f.pk != null ? `brightest at ${Math.round(pk)} km` : `midway at ${Math.round(pk)} km`}, lit up at ${Math.round(M.A.h0[k])} km, burned out at ${Math.round(M.A.h1[k])} km, triangulated by ${f ? f.ns : 'two or more'} GMN cameras`, note: 'above the ground' },
    also: [M.A.h1[k], M.A.h0[k]],
  };
}

const grams = (g) => (g >= 10 ? `about ${Math.round(g)} g` : g >= 1 ? `about ${g.toFixed(0)} g` : g >= 0.1 ? `about ${g.toFixed(1)} g` : `about ${g.toFixed(2)} g`);
export function cardHtml(k, { provMark, solarTime }) {
  const A = M.A, f = fgOf(k), s = showerOf(k), T = utcOf(k), o = orbitOf(k);
  const lon = A.lo1[k], parent = s && s.parent ? M.d.parents.find((p) => p.id === s.parent) : null;
  const pk = f && f.pk != null ? f.pk : null;
  const facts = [
    ['When', `${hhmm(T)} UTC <small>${dayOf(T)} · ${solarTime(lon, T)} local</small>`],
    ['Speed', `${(f && f.vi ? f.vi : A.vg[k]).toFixed(1)} <small>km/s${f && f.vi ? ' at entry' : ', geocentric'}</small>`],
    ['Brightest', A.mag[k] < 90 ? `${minus(A.mag[k])} <small>mag</small>` : '–'],
  ];
  if (f) facts.push(['Lasted', `${f.dur != null ? f.dur.toFixed(2) : '–'} <small>s</small>`], ['Mass, roughly', f.g != null ? `${grams(f.g)} <small>×3</small>` : '–'], ['Cameras', `${f.ns}`]);
  const why = f ? f.why.filter(([key]) => key !== 'shower').map(([, t]) => `<li>${esc(t)}</li>`).join('') : '';
  const orbitBlock = o ? `<h4>The orbit it was on</h4>
    <dl><div><dt>Closest to the Sun</dt><dd>${A.q[k].toFixed(2)} <small>AU</small></dd></div><div><dt>Farthest</dt><dd>${(o[0] * (1 + o[1])).toFixed(2)} <small>AU</small></dd></div><div><dt>Tilt</dt><dd>${A.inc[k].toFixed(1)}°</dd></div></dl>
    <p><button class="btn" type="button" data-orbit="${k}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>See its orbit on the Asteroids floor</button></p>`
    : `<h4>The orbit it was on</h4><p class="cap">The measured orbit is open (e = ${A.e[k].toFixed(2)}), so it is not drawn. That is almost always a measurement error, not a visitor from another star.</p>`;
  const head = `<h3 data-kind="Meteor">${esc(titleOf(k))}</h3>
    <div class="cls"><span class="sw" style="background:var(--meteor);box-shadow:0 0 0 1px var(--line-2)"></span>Meteor · ${esc(showerLine(k))}${parent ? ` <span class="cls-n">· debris of ${esc(parent.label)}</span>` : ''}</div>
    ${chipsHtml(chips(k))}
    <div class="chead"><p class="ch-prov" title="measured">${provMark('measured')}<span><b>measured</b> · triangulated by ${f ? `${f.ns} ` : 'two or more '}Global Meteor Network cameras · nightly <span class="prov nightly"></span></span></p>
    <p class="ch-lad" data-ladline>${pk != null ? `<b>${Math.round(pk)} km</b> above the ground at its brightest · ` : ''}lit up at ${Math.round(A.h0[k])} km, burned out at ${Math.round(A.h1[k])} km</p>
    <p class="ch-links"><a href="https://globalmeteornetwork.org/data/" target="_blank" rel="noopener">GMN data <span aria-hidden="true">↗</span></a></p></div>`;
  return `${head}
    <h4>The trail, side-on</h4>
    <canvas class="ehero" id="eMetHero" aria-label="Side view of the trail, height against distance along the ground, both in km"></canvas>
    <p class="cap hero-cap">Gold: this meteor, true to scale, from where it lit up to where it burned out${pk != null ? '; the dot is its brightest moment' : ''}. Grey: other trails of the same night.</p>
    ${why ? `<ul class="met-why">${why}</ul>` : ''}
    <dl>${facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>
    ${orbitBlock}
    <p class="note">Last night's meteors are those seen by two or more GMN cameras between ${windowText()}. Masses are photometric estimates, good to a factor of a few; the brightest magnitudes are lower bounds, as video saturates. Shower membership is GMN's statistical assignment. Data: Global Meteor Network, CC BY 4.0 (Vida et al. 2021, MNRAS 506, 5046).</p>
    <p><button class="link" type="button" data-back>Back to right now</button></p>`;
}

export function drawHero(s, k, c, meteorCol) {
  const g = s.ctx;
  g.clearRect(0, 0, s.w, s.h);
  if (!s.w || !M.ready) return;
  const A = M.A, f = fgOf(k), W = s.w, H = s.h, L = 40, R = 8, T = 10, B = 20, lo = 30, hi = 130;
  const ground = gcKm(A.la0[k], A.lo0[k], A.la1[k], A.lo1[k]), span = Math.max(60, Math.ceil((ground + 20) / 20) * 20);
  const kmPx = Math.min((W - L - R) / span, (H - T - B) / (hi - lo));
  const x = (d) => L + (d + 10) * kmPx, y = (h) => T + (hi - h) * (H - T - B) / (hi - lo);
  g.strokeStyle = c.grid; g.lineWidth = 1; g.globalAlpha = 0.8;
  for (const h of [40, 70, 100, 130]) { g.beginPath(); g.moveTo(L, y(h) + 0.5); g.lineTo(W - R, y(h) + 0.5); g.stroke(); K.text(g, `${h}${h === 130 ? ' km' : ''}`, L - 5, y(h) + 4, { size: 10.5, color: c.ink3, align: 'right' }); }
  g.globalAlpha = 1;
  g.strokeStyle = c.ink; g.globalAlpha = c.dark ? 0.14 : 0.18;
  const stride = Math.max(1, Math.floor(M.n / 120));
  for (let j = 0, i = 0; j < M.n; j += stride, i++) { const xx = L + 6 + ((i * 0.6180339) % 1) * (W - L - R - 12); g.beginPath(); g.moveTo(xx, y(A.h0[j])); g.lineTo(xx + 2, y(A.h1[j])); g.stroke(); }
  g.globalAlpha = 1;
  g.setLineDash([4, 4]); g.strokeStyle = meteorCol.aurora; g.globalAlpha = 0.8; g.beginPath(); g.moveTo(L, y(110)); g.lineTo(W - R, y(110)); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
  K.text(g, 'green aurora, about 110 km', L + 4, y(110) + 13, { size: 10.5, color: meteorCol.aurora, halo: true });
  const x0 = x(0), x1 = x(ground), y0 = y(A.h0[k]), y1 = y(A.h1[k]);
  const gr = g.createLinearGradient(x0, y0, x1, y1); const gd = c.dark ? c.gold : c.goldInk;
  gr.addColorStop(0, clear(gd, '40')); gr.addColorStop(1, gd);
  g.strokeStyle = gr; g.lineWidth = 3; g.lineCap = 'round'; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  K.text(g, `lit up ${A.h0[k].toFixed(1)} km`, x0 + 6, y0 - 6, { size: 10.5, weight: 600, color: c.ink2, halo: true });
  if (f && f.pk != null) {
    const p = clamp((A.h0[k] - f.pk) / Math.max(0.1, A.h0[k] - A.h1[k]), 0, 1), xp = x0 + (x1 - x0) * p, yp = y(f.pk);
    g.fillStyle = gd; g.beginPath(); g.arc(xp, yp, 4, 0, 6.2832); g.fill();
    K.text(g, `brightest ${f.pk.toFixed(1)} km`, xp + 8, yp + 4, { size: 10.5, weight: 600, color: c.ink, halo: true });
  }
  K.text(g, `out ${A.h1[k].toFixed(1)} km`, x1 + 4, y1 + 14, { size: 10.5, weight: 600, color: c.ink2, align: x1 > W - 80 ? 'right' : 'left', halo: true });
  K.text(g, 'km along the ground; heights to the same scale', W - R, H - 4, { size: 10.5, color: c.ink3, align: 'right' });
}

function sunLonDeg(mjd) {
  const [ra, dec] = SKY.sunRaDec(mjd), e = 23.4393 * DEG;
  return ((Math.atan2(Math.sin(ra * DEG) * Math.cos(e) + Math.tan(dec * DEG) * Math.sin(e), Math.cos(ra * DEG)) / DEG) % 360 + 360) % 360;
}
function peakDay(los, nowMjd) {
  let best = null, bd = 1e9;
  for (let d = -40; d <= 40; d += 0.25) { const m = nowMjd + d, diff = Math.abs(((sunLonDeg(m) - los + 540) % 360) - 180); if (diff < bd) { bd = diff; best = m; } }
  return bd < 1 ? best : null;
}
function radiantHours(s, site) {
  if (!s.med || s.med.ra == null) return null;
  const now = Date.now() / 864e5 + 40587, start = SKY.nightStart(now, site.lon);
  const r = SKY.night(s.med.ra, s.med.dec, site.lat, site.lon, start, { minAlt: 30, maxSun: -12, step: 10 });
  if (!r.hours) return { hours: 0 };
  let a = -1, b = -1;
  for (let i = 0; i < r.alt.length; i++) if (r.sun[i] < -12 && r.alt[i] > 30) { if (a < 0) a = i; b = i; }
  const fmt = (m) => new Date((m - 40587) * 864e5).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(site.tz ? { timeZone: site.tz } : {}) });
  return { hours: r.hours, from: fmt(start + a * r.step / 1440), to: fmt(start + (b + 1) * r.step / 1440) };
}

export function rightNowHtml(site, gold) {
  if (!M.ready) return '';
  const d = M.d, m = d.meta, fs = featured(), list = [];
  for (let k = 0; k < M.nf && list.length < 3; k++) if (!fs || M.A.sh[k] === M.feat) list.push(k);
  const hooks = `<ul class="hooks">${list.map((k) => `<li><button type="button" data-met="${k}"><span class="sw" style="background:${gold}"></span><b>${esc(titleOf(k))}</b>${chipsHtml(chips(k).slice(0, 2))}</button></li>`).join('')}</ul>`;
  const lead = d.showers[0];
  if (!fs) {
    return `<h4>Last night’s meteors</h4>
      <p class="cap">${fmtN(m.n)} meteors seen by two or more Global Meteor Network cameras, ${windowText()}. ${fmtN(m.nShower)} belong to showers${lead ? `; the ${esc(lead.name)} lead with ${fmtN(lead.n)}` : ''}.</p>${hooks}`;
  }
  const now = Date.now() / 864e5 + 40587, los = fs.mdc && fs.mdc.los, pd = los != null ? peakDay(los, now) : null;
  const rh = site ? radiantHours(fs, site) : null;
  const pdS = pd != null ? (pd - 40587) * 86400 : 0, pdH = pd != null ? new Date(pdS * 1000).getUTCHours() : 0;
  const peakTxt = pd != null ? ` The shower peaks around the night of ${pdH < 12 ? `${dayOf(pdS - 86400).split(' ')[0]}–${dayOf(pdS)}` : `${dayOf(pdS).split(' ')[0]}–${dayOf(pdS + 86400)}`}.` : '';
  const facts = [[`${esc(fs.name)} last night`, `${fmtN(fs.n)} <small>of ${fmtN(m.n)} measured</small>`]];
  if (rh) facts.push([`Radiant from ${esc(site.label || 'your place')}`, rh.hours ? `${rh.from}–${rh.to} <small>above 30° in the dark</small>` : '<small>not above 30° in the dark tonight</small>']);
  return `<h4>${esc(fs.name)} tonight</h4>
    <p class="cap">The ${esc(fs.name)} are the leading shower: ${fmtN(fs.n)} of last night’s ${fmtN(m.n)} measured meteors (${windowText()}).${peakTxt} Look anywhere; trails point back to the radiant.</p>
    <dl class="efacts">${facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>${hooks}`;
}

export function searchItems(v, pickFn, gold) {
  if (!M.ready) return [];
  const out = [], fs = featured();
  if (!v) {
    if (fs) out.push({ label: fs.name, color: gold, meta: `${fmtN(fs.n)} last night`, pick: () => pickFn(M.d.fg.findIndex((f) => f.sh === fs.c)) });
    if (M.nf) out.push({ label: titleOf(0), color: gold, meta: chips(0)[0], pick: () => pickFn(0) });
    return out;
  }
  for (const s of M.d.showers) {
    if (out.length >= 3) break;
    if (s.name.toLowerCase().includes(v) || (v.length >= 3 && s.c.toLowerCase() === v)) {
      const k = M.d.fg.findIndex((f) => f.sh === s.c);
      if (k >= 0) out.push({ label: s.name, color: gold, meta: `${fmtN(s.n)} meteors last night`, pick: () => pickFn(k) });
    }
  }
  if ('meteor fireball shooting star'.includes(v) && v.length >= 3) for (let k = 0; k < Math.min(3, M.nf); k++) out.push({ label: titleOf(k), color: gold, meta: chips(k)[0], pick: () => pickFn(k) });
  return out;
}

export function ellipse(el, n, X) {
  const [a, e, inc, node, peri] = el;
  const w = peri * DEG, W = node * DEG, i = inc * DEG;
  const cw = Math.cos(w), sw = Math.sin(w), cW = Math.cos(W), sW = Math.sin(W), ci = Math.cos(i);
  const Px = cw * cW - sw * sW * ci, Py = cw * sW + sw * cW * ci, Qx = -sw * cW - cw * sW * ci, Qy = -sw * sW + cw * cW * ci, b = a * Math.sqrt(1 - e * e);
  const pts = new Float32Array((n + 1) * 2);
  for (let j = 0; j <= n; j++) {
    const E = (j / n) * 2 * Math.PI, xp = a * (Math.cos(E) - e), yp = b * Math.sin(E), xy = X(xp * Px + yp * Qx, xp * Py + yp * Qy);
    pts[j * 2] = xy[0]; pts[j * 2 + 1] = xy[1];
  }
  return pts;
}
export function orbitPoint(el, E) {
  const [a, e, inc, node, peri] = el;
  const w = peri * DEG, W = node * DEG, i = inc * DEG;
  const cw = Math.cos(w), sw = Math.sin(w), cW = Math.cos(W), sW = Math.sin(W), ci = Math.cos(i);
  const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  return [xp * (cw * cW - sw * sW * ci) + yp * (-sw * cW - cw * sW * ci), xp * (cw * sW + sw * cW * ci) + yp * (-sw * sW + cw * cW * ci)];
}
export function presetCardHtml(gold) {
  const fs = featured() || M.d.showers[0], par = parentOf(fs), list = [];
  for (let k = 0; k < M.nf && list.length < 6; k++) if (!orbitOpen(k) && (!featured() || M.A.sh[k] === M.feat)) list.push(k);
  return `<h3 class="ph">Last night’s meteoroids</h3>
    <p class="cap">Each thin line is the orbit a grain was on when it met Earth and burned up, ${windowText()}, rebuilt by the Global Meteor Network from its trajectory. All of them pass through Earth’s position on that night.${par ? ` Dashed: ${esc(par.label)}, parent of the ${esc(fs.name)}; the stream and its parent share one orbit to within a few hundredths of an AU.` : ''} Pick one to follow it.</p>
    <ul class="hooks">${list.map((k) => `<li><button type="button" data-metk="${k}"><span class="sw" style="background:${gold}"></span><b>${esc(titleOf(k))}</b>${chipsHtml(chips(k).slice(0, 2))}</button></li>`).join('')}</ul>
    <p class="note">Open orbits (e ≥ 1) are not drawn: for meteors they are almost always measurement errors. Data: Global Meteor Network, CC BY 4.0; parent orbits from the JPL Small-Body Database.</p>`;
}
export function threads(k, max) {
  const out = [], shK = k >= 0 ? M.A.sh[k] : M.feat;
  const pool = [];
  for (let j = 0; j < M.n; j++) if (j !== k && !orbitOpen(j) && (shK >= 0 ? M.A.sh[j] === shK : true)) pool.push(j);
  const step = Math.max(1, pool.length / max);
  for (let x = 0; x < pool.length && out.length < max; x += step) out.push(pool[Math.floor(x)]);
  return { list: out, of: pool.length, shower: shK >= 0 ? M.d.showers[shK] : null };
}
export const parentOf = (s) => (s && s.parent ? M.d.parents.find((p) => p.id === s.parent) || null : null);

export function orbitCardHtml(k, { provMark, drawn = 600 }) {
  const A = M.A, s = showerOf(k), par = parentOf(s), o = orbitOf(k), f = fgOf(k), T = utcOf(k);
  const th = threads(k, 1);
  const chipsL = [s ? (par ? `On ${par.label.replace(/^\(\d+\) /, '')}'s orbit` : single(s.name)) : 'Not linked to a shower', `Perihelion ${A.q[k].toFixed(2)} AU`];
  if (s) chipsL.push(`1 of ${fmtN(s.n)} ${single(s.name)} orbits`);
  const row = (lab, a, b, c) => `<tr><td>${lab}</td><td>${a}</td>${b != null ? `<td>${b}</td>` : ''}${c != null ? `<td>${c}</td>` : ''}</tr>`;
  const med = s && s.med;
  const table = med || par ? `<h4>Next to ${par ? 'its parent' : 'its shower'}</h4>
    <table class="met-cmp"><thead><tr><th></th><th>this grain</th>${med ? `<th>${esc(s.name)}, median</th>` : ''}${par ? `<th>${esc(par.label.replace(/^\(\d+\) /, ''))}</th>` : ''}</tr></thead><tbody>
    ${row('q, AU', A.q[k].toFixed(3), med ? med.q.toFixed(3) : null, par ? par.q.toFixed(3) : null)}
    ${row('e', A.e[k].toFixed(3), med ? med.e.toFixed(3) : null, par ? par.el[1].toFixed(3) : null)}
    ${row('i', `${A.inc[k].toFixed(1)}°`, med ? `${med.i.toFixed(1)}°` : null, par ? `${par.el[2].toFixed(1)}°` : null)}
    ${row('node', `${A.node[k].toFixed(1)}°`, med ? `${med.node.toFixed(1)}°` : null, par ? `${par.el[3].toFixed(1)}°` : null)}</tbody></table>` : '';
  return `<h3 data-kind="Meteoroid">${s ? esc(single(s.name)) : 'Sporadic'} meteoroid</h3>
    <div class="cls"><span class="sw" style="background:var(--meteor);box-shadow:0 0 0 1px var(--line-2)"></span>Meteoroid orbit · from last night’s meteors <span class="cls-n">· burned up ${dayOf(T)} ${hhmm(T)} UTC</span></div>
    ${chipsHtml(chipsL)}
    <div class="chead"><p class="ch-prov" title="measured">${provMark('measured')}<span><b>measured</b> · orbit from the trajectory, ${f ? `${f.ns} ` : ''}GMN cameras · valid only at the moment it met Earth</span></p></div>
    <dl>
      <div><dt>Semi-major axis</dt><dd>${o[0].toFixed(2)} <small>AU</small></dd></div>
      <div><dt>Eccentricity</dt><dd>${A.e[k].toFixed(3)}</dd></div>
      <div><dt>Tilt</dt><dd>${A.inc[k].toFixed(1)}°</dd></div>
      <div><dt>Perihelion</dt><dd>${A.q[k].toFixed(3)} <small>AU</small></dd></div>
      <div><dt>Period</dt><dd>${(o[0] ** 1.5).toFixed(2)} <small>years</small></dd></div>
      <div><dt>Speed at Earth</dt><dd>${A.vg[k].toFixed(1)} <small>km/s</small></dd></div>
    </dl>
    ${table}
    <p class="note">Gold: the orbit this grain was on just before it met Earth, rebuilt from its speed and direction in the sky. It is drawn whole, but the grain no longer exists. ${th.shower ? `Thin lines: ${fmtN(Math.min(th.of, drawn))} of the ${fmtN(th.of)} other closed ${esc(single(th.shower.name))} orbits of the night. ` : ''}${par ? `Dashed: ${esc(par.label)}, from JPL Small-Body Database elements; the stream and its parent share one orbit to within a few hundredths of an AU. ` : ''}Orbits are uncertain for slow or short meteors. Data: Global Meteor Network, CC BY 4.0.</p>
    <p><button class="btn" type="button" data-trail="${k}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6"/></svg>Back to where it burned up</button></p>`;
}
