import * as K from './kit.js';
import { DUR } from './motion.js';
import { cardHead } from './cardhead.js';

const DEG = Math.PI / 180, RE = 6371, C_KMS = 299792.458, LHC_TEV = 6.8, MOON_DEG2 = 0.2;
const { esc, fmtN, MON, clamp } = K;
export const ICECUBE = [-89.9944, -63.4531];
export const NU = { ready: false, err: '', d: null, A: [], n: 0, built: 0, byName: new Map(), standing: [], recentDays: 30 };
export const handoff = { toEarth: -1, toSky: -1 };
export const keys = {};
let loading = null;

export function load() {
  if (!loading) loading = K.loadJson('data/neutrinos.json').then(decode).catch((e) => { NU.err = 'did not load'; throw e; });
  return loading;
}

const STREAM = { G: 'Gold', B: 'Bronze', EHE: 'EHE', HESE: 'HESE', X: 'Other track' };
const LANES = ['nu', 'g', 'x', 'o', 'r'];
const LANE_OF_BAND = { nu: 'nu', gw: 'nu', gamma: 'g', xray: 'x', uv: 'o', optical: 'o', ir: 'o', submm: 'r', radio: 'r' };
const LANE_WORD = { nu: 'Neutrino', g: 'Gamma', x: 'X-ray', o: 'Optical', r: 'Radio' };
const LANE_MARK = { nu: 'ν', g: 'γ', x: 'X', o: 'opt', r: 'radio' };
const LANE_TOK = { nu: '--nu', g: '--wl-gamma', x: '--wl-x', o: '--wl-opt', r: '--wl-radio' };
const ASSOC_CHIP = { evidence: 'about 3σ evidence', claimed: 'claimed', coincidence: 'a coincidence' };
const ASSOC_WORDS = { evidence: 'about 3σ evidence, not a discovery', claimed: 'claimed, not established', coincidence: 'a studied coincidence, not an association' };

const n0of = (v) => (Array.isArray(v) ? { ra: v[0], dec: v[1], r90: v[2], placeholder: !!v[3] } : null);
function decode(d) {
  NU.A = d.alerts.map((a, i) => ({ i, ...a, tS: Date.parse(a.t) / 1000, key: a.n || a.id, whyK: a.why || [], whyT: {}, thr: null, first: n0of(a.n0), name: a.n || `${STREAM[a.s] || 'IceCube'} alert ${a.id || ''}`.trim(), named: !!a.n, ok: a.st === 'ok' }));
  NU.n = NU.A.length;
  NU.d = d;
  NU.built = Date.parse(d.built) / 1000;
  NU.byName = new Map();
  for (const a of NU.A) { NU.byName.set(a.name.toLowerCase(), a.i); if (a.id) NU.byName.set(a.id, a.i); }
  NU.standing = NU.A.filter((a) => a.ok && (a.s === 'G' || a.s === 'B') && a.p != null);
  NU.ready = true;
  return NU;
}
let threadsP = null;
export function loadThreads() {
  if (!threadsP) threadsP = load().then(() => K.loadJson('data/neutrinos-threads.json')).then(applyThreads).catch((e) => { NU.thErr = 'did not load'; threadsP = null; throw e; });
  return threadsP;
}
function applyThreads(t) {
  const bands = t.bands || [], kinds = t.kinds || [], teams = t.teams || [];
  for (const a of NU.A) {
    const k = a.key;
    a.thr = ((t.th && t.th[k]) || []).map((r) => {
      const lanes = [];
      bands.forEach((b, j) => { if (r[2] & (1 << j)) { const l = LANE_OF_BAND[b]; if (l && !lanes.includes(l)) lanes.push(l); } });
      return { id: r[0], h: r[1], lanes, kind: kinds[r[3]] || 'obs', team: teams[r[4]] || 'other', subj: String(r[5] || '').replace(/~/g, a.name), look: r[6] != null ? r[6] : null };
    });
    const wt = t.whyText && t.whyText[k];
    if (wt) a.whyK.forEach((w, j) => { a.whyT[w] = wt[j]; });
    if (!a.moc && t.moc && t.moc[k]) a.moc = t.moc[k];
    const det = t.detail && t.detail[k];
    if (det) {
      if (!a.first && det.n0) a.first = n0of(det.n0);
      if (!a.cands && det.cands) a.cands = det.cands;
      if (!a.posAlt && det.posAlt) a.posAlt = det.posAlt;
      if (!a.fix && det.fix) a.fix = det.fix;
      if (!a.misnamed && det.misnamed) a.misnamed = det.misnamed;
    }
  }
  NU.threads = true;
  return NU;
}

export const alertOf = (i) => (NU.ready && i >= 0 && i < NU.n ? NU.A[i] : null);
export const streamWord = (a) => STREAM[a.s] || 'IceCube';
export const isGB = (a) => a.s === 'G' || a.s === 'B';
const pct = (p) => Math.round(p * 100);
const pad = (v) => String(v).padStart(2, '0');
export function dayStr(s, year = false) { const d = new Date(s * 1000); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ''}`; }
export function hhmm(s, sec = false) { const d = new Date(s * 1000); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${sec ? `:${pad(d.getUTCSeconds())}` : ''}`; }
function agoWords(a, now) {
  const d = Math.floor((now - a.tS) / 86400);
  if (d < 0) return '';
  if (d < 1) return 'today';
  if (d < 2) return 'yesterday';
  if (d < 60) return `${d} days ago`;
  return dayStr(a.tS, true);
}
export const fmtE = (E) => (E >= 1000 ? `${(E / 1000).toFixed(1)} PeV` : `${Math.round(E)} TeV`);
const llWords = (la, lo) => `${Math.abs(la).toFixed(1)}° ${la >= 0 ? 'N' : 'S'}, ${Math.abs(lo).toFixed(1)}° ${lo >= 0 ? 'E' : 'W'}`;
export const upGoing = (a) => !!(a.geo && a.geo.up);
const deepKm = (a) => (a.geo && a.geo.rmin != null ? Math.round(RE - a.geo.rmin) : null);
function layerWord(a) {
  const r = a.geo && a.geo.rmin;
  if (r == null) return '';
  return r < 1221.5 ? 'through the inner core' : r < 3480 ? 'through the outer core' : r < 6346.6 ? 'into the mantle' : 'skimming the crust';
}
export function area90(a) {
  if (a.mocArea != null) return a.mocArea;
  if (a.box) { const c = Math.cos(a.dec * DEG); return Math.PI / 4 * (a.box[0] + a.box[1]) * c * (a.box[2] + a.box[3]); }
  if (a.r90) return Math.PI * a.r90 * a.r90;
  return null;
}
function sizeWords(a) {
  if (!a.box) return a.r90 ? `${(2 * a.r90).toFixed(a.r90 < 0.5 ? 2 : 1)}° across` : '';
  const c = Math.cos(a.dec * DEG), w = (a.box[0] + a.box[1]) * c, h = a.box[2] + a.box[3], f = (v) => v.toFixed(v < 1 ? 2 : 1);
  return `${f(w)}° × ${f(h)}°`;
}
function moonWords(ar) {
  if (ar == null) return '';
  if (ar < MOON_DEG2) return 'smaller than the full Moon';
  const n = Math.round(ar / MOON_DEG2);
  return `about ${fmtN(n)} full Moon${n === 1 ? '' : 's'}`;
}
const lhcWords = (E) => { const x = E / LHC_TEV; return x >= 10 ? `${fmtN(Math.round(x))}×` : `${x.toFixed(1)}×`; };
export function recent(end) {
  return NU.A.filter((a) => a.ok && a.tS <= end + 60 && end - a.tS <= NU.recentDays * 86400).sort((x, y) => y.tS - x.tS);
}
export const histList = () => NU.A;

function dest(ra, dec, r, pa) {
  const d0 = dec * DEG, rr = r * DEG, th = pa * DEG;
  const sd = Math.sin(d0) * Math.cos(rr) + Math.cos(d0) * Math.sin(rr) * Math.cos(th);
  const d1 = Math.asin(clamp(sd, -1, 1));
  const ra1 = ra + Math.atan2(Math.sin(th) * Math.sin(rr) * Math.cos(d0), Math.cos(rr) - Math.sin(d0) * sd) / DEG;
  return [((ra1 % 360) + 360) % 360, d1 / DEG];
}
export function regionPts(a, scale = 1) {
  const out = [];
  if (a.moc && a.moc.length) {
    const n = a.moc.length, step = 360 / n;
    for (let k = 0; k <= n; k++) out.push(dest(a.ra, a.dec, a.moc[k % n] / 60 * scale, (k % n + 0.5) * step));
    return { pts: out, kind: 'map' };
  }
  if (a.box) {
    for (let t = 0; t <= 360; t += 6) {
      const c = Math.cos(t * DEG), s = Math.sin(t * DEG);
      out.push([a.ra + (c > 0 ? a.box[0] : a.box[1]) * c * scale, a.dec + (s > 0 ? a.box[2] : a.box[3]) * s * scale]);
    }
    return { pts: out, kind: 'box' };
  }
  if (a.r90) {
    for (let t = 0; t <= 360; t += 6) out.push(dest(a.ra, a.dec, a.r90 * scale, t));
    return { pts: out, kind: 'circle' };
  }
  return { pts: [], kind: 'none' };
}
export function regionDeg(a) {
  if (a.moc && a.moc.length) return Math.max(...a.moc) / 60;
  if (a.box) return Math.max(a.box[2], a.box[3], a.box[0] * Math.cos(a.dec * DEG), a.box[1] * Math.cos(a.dec * DEG));
  return a.r90 || 0.5;
}

export function colors() {
  const cs = getComputedStyle(document.documentElement), g = (n) => cs.getPropertyValue(n).trim();
  return { nu: g('--nu'), nuTint: g('--nu-tint'), ghost: g('--nu-ghost'), gold: g('--gold-ink'), bronze: g('--bronze'), ink: g('--ink'), ink2: g('--ink2'), ink3: g('--ink3'), paper: g('--paper'), hi: g('--hi'), dark: document.documentElement.dataset.theme !== 'light' };
}

function pathOf(g, P, pts) {
  let pen = false, lx = 0, ly = 0, ok = 0;
  g.beginPath();
  for (const [ra, dec] of pts) {
    const p = P(ra, dec);
    if (!p) { pen = false; continue; }
    if (pen && Math.hypot(p[0] - lx, p[1] - ly) > 200) pen = false;
    if (pen) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]);
    pen = true; lx = p[0]; ly = p[1]; ok++;
  }
  return ok;
}
function reticle(g, x, y, s, col, filled, glow, dark) {
  if (glow && dark) {
    const gr = g.createRadialGradient(x, y, 0, x, y, 16 * s);
    gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = 0.45; g.fillStyle = gr; g.beginPath(); g.arc(x, y, 16 * s, 0, 6.2832); g.fill(); g.globalAlpha = 1;
  }
  g.strokeStyle = col; g.fillStyle = col; g.lineCap = 'round';
  g.lineWidth = 1.6 * Math.min(1.4, s); g.beginPath(); g.arc(x, y, 4.5 * s, 0, 6.2832); g.stroke();
  g.lineWidth = 1.2; g.beginPath(); g.arc(x, y, 1.7 * s, 0, 6.2832); if (filled) g.fill(); else g.stroke();
  g.lineWidth = 1.3 * Math.min(1.4, s); g.beginPath();
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(x + dx * 7 * s, y + dy * 7 * s); g.lineTo(x + dx * 11 * s, y + dy * 11 * s); }
  g.stroke(); g.lineCap = 'butt';
}
export function drawSky(g, P, o) {
  if (!NU.ready) return;
  const c = o.col, sk = o.sk;
  g.save();
  if (o.hist) {
    if (o.equator) { g.strokeStyle = c.nu; g.globalAlpha = 0.7; g.lineWidth = 1; g.setLineDash([5, 4]); const eq = []; for (let ra = 0; ra <= 360; ra += 2) eq.push([ra, 0]); pathOf(g, P, eq); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; }
    for (const a of NU.A) {
      if (!a.ok && !o.withdrawn) continue;
      const p = P(a.ra, a.dec);
      if (!p) continue;
      const r = 2.6 * Math.min(1.6, sk);
      g.beginPath(); g.arc(p[0], p[1], a.ok ? r : r + 0.6, 0, 6.2832);
      if (!a.ok) { g.setLineDash([1.6, 1.4]); g.strokeStyle = c.ink3; g.lineWidth = 1.1; g.stroke(); g.setLineDash([]); }
      else if (a.s === 'G') { g.fillStyle = c.nu; g.fill(); }
      else if (a.s === 'B') { g.strokeStyle = c.nu; g.lineWidth = 1.2; g.stroke(); }
      else { g.strokeStyle = c.nu; g.lineWidth = 1; g.globalAlpha = 0.8; g.beginPath(); g.rect(p[0] - r, p[1] - r, 2 * r, 2 * r); g.stroke(); g.globalAlpha = 1; }
    }
  }
  const shown = o.hist ? [] : o.list;
  const sel = alertOf(o.sel);
  const drawRegion = (a, selected) => {
    const rg = regionPts(a);
    if (!rg.pts.length) return;
    if (pathOf(g, P, rg.pts) < 3) return;
    g.fillStyle = c.nuTint; g.globalAlpha = 1; g.fill();
    g.strokeStyle = c.nu; g.lineWidth = selected ? 1.6 : 1;
    g.setLineDash(rg.kind === 'circle' || (!selected && o.end - a.tS > 7 * 86400) ? [2, 2] : []);
    g.stroke(); g.setLineDash([]);
    if (selected && rg.kind !== 'circle' && a.box50) {
      const r5 = regionPts({ ...a, moc: null, box: a.box50 });
      if (pathOf(g, P, r5.pts) >= 3) { g.setLineDash([3, 3]); g.lineWidth = 1; g.stroke(); g.setLineDash([]); }
    }
  };
  for (const a of shown) if (a !== sel) drawRegion(a, false);
  if (sel && !o.hist) drawRegion(sel, true);
  if (sel && o.first && sel.first && sel.first.ra != null) {
    const f = sel.first, q = P(f.ra, f.dec);
    if (q) {
      g.strokeStyle = c.ghost; g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(q[0] - 4, q[1] - 4); g.lineTo(q[0] + 4, q[1] + 4); g.moveTo(q[0] + 4, q[1] - 4); g.lineTo(q[0] - 4, q[1] + 4); g.stroke();
      if (f.r90 && !f.placeholder) { g.setLineDash([5, 4]); const ring = []; for (let t = 0; t <= 360; t += 6) ring.push(dest(f.ra, f.dec, f.r90, t)); pathOf(g, P, ring); g.stroke(); g.setLineDash([]); }
    }
  }
  if (sel && Array.isArray(sel.cands)) {
    for (const cd of sel.cands) {
      const q = P(cd[1], cd[2]);
      if (!q) continue;
      g.fillStyle = o.candCol; g.strokeStyle = o.candCol; g.lineWidth = 1;
      g.beginPath(); g.moveTo(q[0], q[1] - 5); g.lineTo(q[0] + 5, q[1]); g.lineTo(q[0], q[1] + 5); g.lineTo(q[0] - 5, q[1]); g.closePath(); g.fill();
      g.beginPath(); g.arc(q[0], q[1], 10, 0, 6.2832); g.stroke();
    }
  }
  for (const a of shown) {
    const p = P(a.ra, a.dec);
    if (!p) continue;
    const s = (a === sel ? 1.4 : 1) * Math.min(2, sk);
    if (o.spark && o.dayOf) {
      const age = o.dayNow - o.dayOf(a.tS);
      if (age >= 0 && age < 1.5) { g.strokeStyle = c.nu; g.globalAlpha = 0.8 * (1 - age / 1.5); g.lineWidth = 1.4; g.beginPath(); g.arc(p[0], p[1], 6 + 34 * (age / 1.5), 0, 6.2832); g.stroke(); g.globalAlpha = 1; }
    }
    reticle(g, p[0], p[1], s, c.nu, a.s !== 'B', true, c.dark);
  }
  if (sel && (o.hist || !shown.includes(sel))) {
    const p = P(sel.ra, sel.dec);
    if (p) reticle(g, p[0], p[1], 1.4 * Math.min(2, sk), sel.ok ? c.nu : c.ink3, sel.s !== 'B', true, c.dark);
  }
  if (sel) {
    const p = P(sel.ra, sel.dec);
    if (p) {
      const off = 16 * Math.min(2, sk), right = !o.w || p[0] < o.w * (o.w < 600 ? 0.4 : 0.7);
      K.text(g, sel.name, p[0] + (right ? off : -off), p[1] - off, { size: 14, weight: 600, color: c.ink, align: right ? 'left' : 'right', halo: true });
      K.text(g, `${sel.p != null ? `${pct(sel.p)}% from space · ` : ''}${streamWord(sel)}${E_OK(sel) ? ` · ${fmtE(sel.E)}` : ''}`, p[0] + (right ? off : -off), p[1] - off + 16, { size: 12, color: c.ink2, align: right ? 'left' : 'right', halo: true });
    }
  }
  g.restore();
}
export function pick(x, y, P, o, touch) {
  if (!NU.ready) return -1;
  const R = touch ? 16 : 10;
  let best = -1, bd = R * R;
  const list = o.hist ? NU.A.filter((a) => a.ok || o.withdrawn) : o.list;
  for (const a of list) {
    const p = P(a.ra, a.dec);
    if (!p) continue;
    const d = (p[0] - x) ** 2 + (p[1] - y) ** 2;
    if (d < bd) { bd = d; best = a.i; }
  }
  return best;
}
export function screenOfAlert(i, P) { const a = alertOf(i); return a ? P(a.ra, a.dec) : null; }

export function tipHtml(i, now) {
  const a = alertOf(i);
  if (!a) return '';
  const ch = a.p != null ? `${pct(a.p)}% from space` : 'no published chance';
  const dir = upGoing(a) ? 'came up through the Earth' : 'came down from above';
  return `<b>${esc(a.name)}</b><br>${a.ok ? 'Neutrino alert' : 'Withdrawn alert'}, ${esc(streamWord(a))} · ${ch}<br>${dayStr(a.tS, a.tS < now - 300 * 86400)}${a.ok && now - a.tS < 60 * 86400 ? `, ${agoWords(a, now)}` : ''} · ${dir}`;
}

function chipsHtml(list) {
  return list.length ? `<div class="why">${list.slice(0, 3).map((c, k) => `<span class="chip${k === 0 ? ' lead' : ''}" title="${esc(c[1] || c[0])}">${esc(c[0])}</span>`).join('')}</div>` : '';
}
function assocOf(a) {
  const x = a.assoc;
  if (!x) return null;
  const say = a.whyT.assoc ? String(a.whyT.assoc).replace(/^[^:]*:\s*/, '') : x.ref || '';
  return { src: x.src, level: x.level, words: x.short || ASSOC_WORDS[x.level] || 'see the reference', say, ref: x.ref, url: x.url || `https://ui.adsabs.harvard.edu/search/q=${encodeURIComponent(`"${x.src}" neutrino IceCube`)}` };
}
const has = (a, k) => a.whyK.includes(k);
function chipList(a) {
  const out = [];
  if (!a.ok) out.push([a.st === 'retracted' ? 'Retracted by IceCube' : 'Withdrawn: likely background', a.whyT.status || '']);
  else out.push([a.p != null ? `${pct(a.p)}% chance from space` : 'No published chance', a.whyT.astro || '']);
  out.push([streamWord(a), isGB(a) ? `IceCube's ${streamWord(a)} stream` : 'an older IceCube alert stream, from before Gold and Bronze']);
  const as = assocOf(a);
  if (as) out.push([`${as.src}: ${ASSOC_CHIP[as.level] || 'see the paper'}`, `${as.words}. ${as.say}`]);
  else if (!a.ok && a.p != null) out.push([`First estimate ${pct(a.p)}%, no longer stands`, '']);
  else if (has(a, 'cand')) out.push(['Candidate reported, a lead', a.whyT.cand || '']);
  else if (upGoing(a)) out.push([`Crossed ${fmtN(Math.round(a.geo.L))} km of the Earth`, a.whyT.earth || '']);
  else if (a.geo) out.push([`From above, through ${Math.round(a.geo.L)} km of ice`, a.whyT.above || '']);
  return out;
}
function provText(a) {
  const src = a.pos === 'map' ? 'from IceCube’s sky map' : a.pos === 'circular' ? 'from IceCube’s circular' : 'from the notice';
  const sys = a.sys === true;
  const size = sizeWords(a);
  const parts = [`direction measured${size ? `, 90% region ${size}` : ''} ${src}${sys ? ', systematics included' : ''}`];
  if (a.p != null || a.E != null) parts.push('chance and energy: IceCube’s model, preliminary reconstruction');
  parts.push(`GCN, nightly, as of ${dayStr(NU.built, true)}`);
  return parts.join(' · ');
}
function linksOf(a) {
  const out = [];
  if (a.named) out.push({ label: 'GCN thread', href: `https://gcn.nasa.gov/circulars?query=${encodeURIComponent(a.n)}` });
  if (a.id && isGB(a)) out.push({ label: 'Notice', href: `https://gcn.gsfc.nasa.gov/notices_amon_g_b/${a.id}.amon` });
  if (a.pos === 'map' && NU.d.source && NU.d.source.maps) out.push({ label: 'Sky map', href: NU.d.source.maps });
  out.push({ label: 'About the alerts', href: 'https://gcn.nasa.gov/missions/icecube' });
  return out;
}
function dotGrid(p) {
  const pitch = 7, n = Math.round(p * 100);
  let s = `<svg class="nu-grid" width="${10 * pitch}" height="${10 * pitch}" viewBox="0 0 ${10 * pitch} ${10 * pitch}" aria-hidden="true">`;
  for (let k = 0; k < 100; k++) {
    const x = (k % 10) * pitch + pitch / 2, y = Math.floor(k / 10) * pitch + pitch / 2;
    s += k < n ? `<circle cx="${x}" cy="${y}" r="2.6" fill="var(--nu)"/>` : `<circle cx="${x}" cy="${y}" r="2.2" fill="none" stroke="var(--ink3)" stroke-width="0.9"/>`;
  }
  return s + '</svg>';
}
function pStrip(a, W = 300) {
  const rows = [['G', 'Gold', 'var(--gold-ink)'], ['B', 'Bronze', 'var(--bronze)']], x0 = 50, x1 = W - 8, X = (p) => x0 + (x1 - x0) * p;
  let s = `<svg class="nu-strip" width="${W}" height="62" viewBox="0 0 ${W} 62" aria-hidden="true">`;
  rows.forEach(([k, lab, col], r) => {
    const y = 12 + r * 18;
    s += `<text x="${x0 - 8}" y="${y + 3.5}" text-anchor="end" font-size="11" font-weight="600" fill="${col}">${lab}</text><line x1="${x0}" x2="${x1}" y1="${y}" y2="${y}" stroke="var(--line-1)"/>`;
    for (const e of NU.standing) if (e.s === k) s += `<circle cx="${X(e.p).toFixed(1)}" cy="${y}" r="2.3" fill="${col}" opacity="0.55"/>`;
  });
  for (const p of [0, 0.25, 0.5, 0.75, 1]) s += `<text x="${X(p)}" y="58" text-anchor="${p === 0 ? 'start' : p === 1 ? 'end' : 'middle'}" font-size="11" fill="var(--ink3)">${p * 100}%</text>`;
  if (a && isGB(a) && a.p != null) s += `<circle cx="${X(a.p)}" cy="${a.s === 'G' ? 12 : 30}" r="5" fill="var(--nu)" stroke="var(--paper)" stroke-width="1.5"/>`;
  return s + '</svg>';
}
function stripSubject(a, x) {
  if (x.team === 'IceCube' && x.kind === 'alert') return 'Alert circular: refined direction and numbers';
  if (x.team === 'IceCube' && x.kind === 'limit' && /additional neutrino/i.test(x.subj)) return 'No other neutrinos from there (upper limits)';
  let s = x.subj.replace(/\b(?:in|of|for)\s+(?:the\s+)?(?:IceCube[- ]?(?:Alert\s*)?|IC[- ]?)\d{6,8}[A-Z]?\b/gi, '').replace(/^(?:IceCube[- ]?(?:Alert\s*)?|IC[- ]?)\d{6,8}[A-Z]?\s*[:\-–]*\s*/i, '').replace(/\s{2,}/g, ' ').trim();
  if (!s) s = x.subj.trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const fmtH = (h) => (h === 0 ? '0 h' : `+${h < 100 ? h.toFixed(1) : Math.round(h)} h`);
function threadRows(a) {
  const rows = [];
  if (a.src === 'notice') rows.push({ h: 0, lanes: ['nu'], kind: 'alert', team: 'IceCube', text: `${streamWord(a)} alert sent automatically by the detector`, href: isGB(a) && a.id ? `https://gcn.gsfc.nasa.gov/notices_amon_g_b/${a.id}.amon` : '', ref: 'Notice', trig: true });
  for (const x of a.thr || []) rows.push({ h: x.h, lanes: x.lanes.length ? x.lanes : ['nu'], laneless: !x.lanes.length, kind: x.kind, team: x.team, text: stripSubject(a, x), href: `https://gcn.nasa.gov/circulars/${x.id}`, ref: `GCN ${x.id}`, look: x.look });
  rows.sort((p, q) => (p.h == null ? 1e9 : p.h) - (q.h == null ? 1e9 : q.h));
  return rows;
}
function markSvg(kind, laneTok, x, y, big) {
  const c = `var(${laneTok})`, r = big ? 1 : 0.85;
  if (kind === 'alert') return `<rect x="${x - 3.4 * r}" y="${y - 3.4 * r}" width="${6.8 * r}" height="${6.8 * r}" transform="rotate(45 ${x} ${y})" fill="${c}"/>`;
  if (kind === 'update') return `<circle cx="${x}" cy="${y}" r="${2.6 * r}" fill="${c}"/>`;
  if (kind === 'cand') return `<circle cx="${x}" cy="${y}" r="${3.8 * r}" fill="${c}"/>`;
  if (kind === 'retract') return `<circle cx="${x}" cy="${y}" r="${3.6 * r}" fill="var(--paper)" stroke="${c}" stroke-width="1.4" stroke-dasharray="1.6 1.2"/><path d="M${x - 4} ${y + 4}L${x + 4} ${y - 4}" stroke="${c}" stroke-width="1.4"/>`;
  if (kind === 'obs') return `<circle cx="${x}" cy="${y}" r="${3.4 * r}" fill="var(--paper)" stroke="${c}" stroke-width="1.5"/><circle cx="${x}" cy="${y}" r="1.2" fill="${c}"/>`;
  return `<circle cx="${x}" cy="${y}" r="${3.4 * r}" fill="var(--paper)" stroke="${c}" stroke-width="1.5"/>`;
}
function laneStrip(rows, nowH, W = 300) {
  const x0 = 40, x1 = W - 12, top = 4, lh = 16, hmax = 240;
  const X = (h) => x0 + (x1 - x0) * Math.log10(1 + Math.min(h, hmax)) / Math.log10(1 + hmax);
  const counts = { nu: 0, g: 0, x: 0, o: 0, r: 0 };
  for (const r of rows) if (!r.laneless) for (const l of r.lanes) counts[l]++;
  const label = `Follow-up over ${Math.max(1, Math.ceil(Math.max(0, ...rows.map((r) => r.h || 0)) / 24))} days: ${LANES.map((l) => `${LANE_WORD[l].toLowerCase()} ${counts[l] ? counts[l] : 'none'}`).join(', ')}.`;
  let s = `<svg class="nu-lanes" role="img" aria-label="${esc(label)}" width="${W}" height="${top + lh * 5 + 18}" viewBox="0 0 ${W} ${top + lh * 5 + 18}">`;
  LANES.forEach((ln, k) => {
    const y = top + lh * k + lh / 2;
    s += `<text x="${x0 - 8}" y="${y + 4}" text-anchor="end" font-size="11" font-weight="600" fill="${counts[ln] ? `var(${LANE_TOK[ln]})` : 'var(--ink3)'}">${LANE_MARK[ln]}</text><line x1="${x0}" x2="${x1}" y1="${y}" y2="${y}" stroke="var(--line-1)"/>`;
    if (!counts[ln]) s += `<text x="${x0 + 30}" y="${y + 4}" font-size="11" fill="var(--ink3)">no report</text>`;
  });
  for (const [h, lab] of [[0, '0'], [1, '1 h'], [6, '6 h'], [24, '1 d'], [72, '3 d'], [240, '10 d']]) {
    s += `<line x1="${X(h)}" x2="${X(h)}" y1="${top}" y2="${top + lh * 5}" stroke="var(--line-1)"/><text x="${X(h)}" y="${top + lh * 5 + 14}" text-anchor="${h === 240 ? 'end' : h === 0 ? 'start' : 'middle'}" font-size="11" fill="var(--ink3)">${lab}</text>`;
  }
  if (nowH != null && nowH >= 0 && nowH <= hmax) s += `<line x1="${X(nowH)}" x2="${X(nowH)}" y1="${top - 2}" y2="${top + lh * 5 + 2}" stroke="var(--gold-ink)" stroke-width="1.5"/>`;
  for (const r of rows) {
    if (r.h == null || r.laneless) continue;
    for (const ln of r.lanes) {
      const y = top + lh * LANES.indexOf(ln) + lh / 2, x = X(r.h);
      if (r.look != null && r.look < r.h) s += `<line x1="${X(r.look)}" x2="${x}" y1="${y}" y2="${y}" stroke="var(${LANE_TOK[ln]})" stroke-width="1.4" opacity="0.45"/>`;
      s += markSvg(r.kind, LANE_TOK[ln], x, y, true);
    }
  }
  return s + '</svg>';
}
function threadListHtml(rows, max) {
  const shown = rows.slice(0, max);
  let s = '<ol class="nu-thr">';
  for (const r of shown) {
    const ln = r.lanes[0], cls = r.kind === 'retract' ? ' wd' : '';
    s += `<li class="${cls.trim()}"><svg width="12" height="14" viewBox="0 0 12 14" aria-hidden="true">${markSvg(r.kind, LANE_TOK[ln], 6, 7, false)}</svg><span class="w"><span class="lane" style="color:var(${LANE_TOK[ln]})">${r.laneless ? 'Other' : LANE_WORD[ln]}</span> <b>${esc(r.team)}</b> · ${r.kind === 'retract' ? 'Withdrawn: ' : ''}<span class="sj">${esc(r.text)}</span>${r.look != null ? ` · looked at ${fmtH(r.look)}` : ''}${r.href ? ` <a href="${esc(r.href)}" target="_blank" rel="noopener">${esc(r.ref)} <span aria-hidden="true">↗</span></a>` : ''}</span><span class="h">${r.h == null ? '–' : fmtH(r.h)}${r.h >= 24 ? `<small>day ${Math.floor(r.h / 24) + 1}</small>` : ''}</span></li>`;
  }
  s += '</ol>';
  if (rows.length > max) s += `<button type="button" class="link" data-nu-more="1">Show ${rows.length - max} more</button>`;
  return s;
}
function threadSummary(a, rows) {
  if (!a.thr) return a.nTh ? `${a.nTh} circular${a.nTh === 1 ? '' : 's'}; the thread is loading.` : 'No GCN Circulars about this alert yet.';
  const circ = a.thr.length, teams = new Set(a.thr.filter((x) => x.team !== 'IceCube').map((x) => x.team)), lanes = new Set(a.thr.filter((x) => x.team !== 'IceCube').flatMap((x) => x.lanes));
  if (!circ) return 'No GCN Circulars about this alert yet.';
  const span = Math.max(0, ...a.thr.map((x) => x.h || 0)), days = Math.max(1, Math.ceil(span / 24));
  const cands = a.thr.filter((x) => x.kind === 'cand').length;
  const who = teams.size ? `IceCube and ${teams.size} follow-up team${teams.size === 1 ? '' : 's'}, in ${lanes.size} band${lanes.size === 1 ? '' : 's'}` : 'IceCube only';
  return `${circ} circular${circ === 1 ? '' : 's'} in ${days} day${days === 1 ? '' : 's'}: ${who}. ${cands ? `${cands} candidate${cands === 1 ? '' : 's'} reported: a lead, not a confirmed source.` : 'No candidate reported. Most alerts end like this.'}${a.late ? ` ${a.late} later report${a.late === 1 ? '' : 's'}, after 90 days, are not drawn.` : ''}`;
}
export function crossSection(a, W = 300) {
  const Hh = 186, cx = 84, cy = 80, r = 70, g = a.geo || {};
  const t = (x, y, str, o = {}) => `<text x="${x}" y="${y}" text-anchor="${o.a || 'start'}" font-size="11" font-weight="${o.fw || 400}" fill="${o.c || 'var(--ink2)'}">${esc(str)}</text>`;
  let s = `<svg class="nu-xs" role="img" aria-label="${esc(upGoing(a) ? `A slice through the Earth: the neutrino entered at ${llWords(...g.entry)} and crossed ${fmtN(Math.round(g.L))} km of rock to IceCube at the South Pole.` : `The neutrino came from ${Math.abs(g.alt || 0).toFixed(0)} degrees above IceCube's horizon, through about ${Math.round(g.L || 0)} km of ice.`)}" width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}">`;
  s += `<defs><marker id="nuArw" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--nu)"/></marker></defs>`;
  s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="var(--rock-1)" stroke="var(--line-2)"/><circle cx="${cx}" cy="${cy}" r="${r * (RE - 660) / RE}" fill="none" stroke="var(--line-2)" stroke-dasharray="2 2"/><circle cx="${cx}" cy="${cy}" r="${r * 3480 / RE}" fill="var(--core-1)"/><circle cx="${cx}" cy="${cy}" r="${r * 1220 / RE}" fill="var(--core-2)"/>`;
  s += t(cx, cy - r - 5, 'N', { a: 'middle', c: 'var(--ink3)' }) + t(cx, cy + 4, 'core', { a: 'middle' });
  const P = [cx, cy + r];
  s += `<line x1="${cx - 76}" x2="${cx + 100}" y1="${P[1]}" y2="${P[1]}" stroke="var(--ink3)" stroke-dasharray="3 3" opacity="0.7"/>` + t(cx - 76, P[1] + 22, 'IceCube’s horizon', { c: 'var(--ink3)' });
  const dec = a.dec;
  if (upGoing(a) && g.entry) {
    const le = (2 * dec - 90) * DEG, E = [cx + r * Math.cos(le), cy - r * Math.sin(le)], d = [Math.cos(dec * DEG), -Math.sin(dec * DEG)];
    const S = [E[0] + d[0] * 92, E[1] + d[1] * 92];
    s += `<line x1="${S[0]}" y1="${S[1]}" x2="${E[0]}" y2="${E[1]}" stroke="var(--nu)" stroke-width="2" marker-end="url(#nuArw)"/><line x1="${E[0]}" y1="${E[1]}" x2="${P[0]}" y2="${P[1]}" stroke="var(--nu)" stroke-width="2" stroke-dasharray="4 3"/><circle cx="${E[0]}" cy="${E[1]}" r="3" fill="var(--paper)" stroke="var(--nu)" stroke-width="1.5"/>`;
    s += t(Math.min(W - 4, S[0] + 4), Math.max(12, S[1] - 6), 'from the sky', { a: 'end' });
    s += t(W - 4, cy - 34, `${fmtN(Math.round(g.L))} km of rock`, { a: 'end', fw: 600, c: 'var(--nu)' }) + t(W - 4, cy - 20, `${Math.round(g.L / C_KMS * 1000)} ms, ${fmtN(deepKm(a))} km deep at most`, { a: 'end', c: 'var(--ink3)' });
  } else {
    const d = [Math.cos(dec * DEG), -Math.sin(dec * DEG)], S = [P[0] + d[0] * 150, P[1] + d[1] * 150];
    s += `<line x1="${S[0]}" y1="${S[1]}" x2="${P[0]}" y2="${P[1]}" stroke="var(--nu)" stroke-width="2" marker-end="url(#nuArw)"/>`;
    s += t(W - 4, 22, `from ${Math.abs(g.alt || 0).toFixed(0)}° above IceCube’s horizon`, { a: 'end', fw: 600, c: 'var(--nu)' }) + t(W - 4, 36, `through air and about ${Math.round(g.L || 0)} km of ice, no rock`, { a: 'end', c: 'var(--ink3)' }) + t(W - 4, 50, 'at the Pole, “up” is down in this picture', { a: 'end', c: 'var(--ink3)' });
  }
  const hx = [0, 1, 2, 3, 4, 5].map((k) => { const an = (60 * k + 30) * DEG; return `${(P[0] + 5.5 * Math.cos(an)).toFixed(1)} ${(P[1] + 5.5 * Math.sin(an)).toFixed(1)}`; }).join(' L');
  s += `<path d="M${hx}Z" fill="var(--paper)" stroke="var(--gold-ink)" stroke-width="1.6"/>` + t(P[0] - 9, P[1] - 6, 'IceCube', { a: 'end', fw: 600, c: 'var(--gold-ink)' });
  return s + '</svg>';
}
function earthWords(a) {
  const g = a.geo || {};
  if (upGoing(a)) {
    const tr = g.T != null && E_OK(a) ? ` At ${fmtE(a.E)} the Earth stops about ${pct(1 - g.T)}% of neutrinos on a path like this (model); this one got through.` : '';
    return `At the South Pole this part of the sky is always below the horizon, so the neutrino came up through the planet, ${layerWord(a)}. Nothing else could: the rock stops every other particle.${tr}`;
  }
  return `At the South Pole this part of the sky is always above the horizon, so this one came down through the air and about ${Math.round(g.L || 0)} km of ice. No Earth crossing: alerts from the southern sky need very high energies to stand out from cosmic-ray muons.`;
}
const E_OK = (a) => a.E != null && a.E > 0;

export function cardHtml(i, o = {}) {
  const a = alertOf(i);
  if (!a) return '';
  const now = o.now || NU.built;
  const head = cardHead({
    name: a.name, sw: a.ok ? 'var(--nu)' : 'var(--ink3)', cls: `Neutrino alert · ${esc(streamWord(a))}${a.ok ? '' : ' · withdrawn'}`, note: esc(`${dayStr(a.tS, now - a.tS > 300 * 86400)}${a.ok && now - a.tS < 60 * 86400 ? `, ${agoWords(a, now)}` : ''}`), kind: 'Neutrino alert',
    chips: chipsHtml(chipList(a)), how: 'none', prov: esc(a.ok ? `source unknown · ${provText(a)}` : 'not a neutrino from space · IceCube’s own conclusion'),
    ladder: esc(`Not on the ladder: nobody knows the source or its distance. It reached IceCube from ${upGoing(a) ? 'below' : 'above'}.`), links: linksOf(a),
  });
  const rows = threadRows(a), nowH = (now - a.tS) / 3600, thLoad = !a.thr && a.nTh ? '<p class="note">Loading the follow-up thread…</p>' : '';
  let s = head;
  if (!a.ok) {
    s += `<p class="cap">${esc(a.whyT.status || (a.st === 'retracted' ? 'Retracted by IceCube' : 'IceCube later called this event likely background'))}. It stays on the map, hollow and dashed, because it was sent and others started looking.</p>`;
    s += `<h4>Who looked, and what they found</h4><p class="cap">${esc(threadSummary(a, rows))}</p>${laneStrip(rows, null)}${threadListHtml(rows, o.all ? 99 : 12)}`;
    s += `<p class="note">${withdrawnCount()} of ${NU.A.filter(isGB).length} Gold and Bronze alerts since 2019 were withdrawn, all from above IceCube’s horizon.</p>`;
    return s;
  }
  s += '<h4>How likely is it from space?</h4>';
  if (a.p != null) {
    s += `<div class="nu-sig">${dotGrid(a.p)}<div><p class="nu-big">${pct(a.p)}%<small>signalness</small></p><p class="cap">Of 100 alerts like this one, about <b>${pct(a.p)}</b> are neutrinos from the cosmos and ${100 - pct(a.p)} come from cosmic rays hitting our own air.</p></div></div>`;
    if (isGB(a)) s += `<p class="nu-k">Among the ${NU.standing.length} alerts that stand</p>${pStrip(a)}`;
    s += `<p class="note">IceCube’s estimate that this event came from space rather than from our atmosphere, assuming a typical cosmic spectrum. Each stream spans a wide range, so the card shows this alert’s own number, never a stream average.${isGB(a) ? '' : ' This older stream’s signalness came from a different selection and is not directly comparable with Gold and Bronze.'}</p>`;
  } else s += '<p class="cap">IceCube published no probability for this alert.</p>';
  const ar = area90(a), facts = [];
  if (E_OK(a)) facts.push(['Energy', fmtE(a.E)]);
  if (a.far != null) facts.push(['False alarms', `${a.far < 1 ? a.far.toFixed(2) : a.far.toFixed(1)} a year`]);
  if (ar != null) facts.push(['Region, 90%', `${ar < 1 ? ar.toFixed(2) : ar.toFixed(1)} deg²`]);
  const plain = [];
  if (E_OK(a)) plain.push(`Most likely energy if it is from space: ${lhcWords(a.E)} a proton in the LHC.`);
  if (a.far != null) plain.push(`The air alone makes ${a.far < 1 ? a.far.toFixed(2) : a.far.toFixed(1)} alerts this good a year.`);
  if (ar != null) plain.push(`The region is ${moonWords(ar)}.`);
  if (facts.length) s += `<dl>${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}${plain.length ? `<div style="grid-column:span 3"><dt>In plain words</dt><dd><small>${esc(plain.join(' '))}</small></dd></div>` : ''}</dl>`;
  const as = assocOf(a);
  if (as) s += `<h4>A proposed source</h4><p class="cap"><b>${esc(as.src)}</b>, ${esc(as.words)}. ${esc(as.say)}${as.ref ? ` <small>${esc(as.ref)}.</small>` : ''} <a href="${esc(as.url)}" target="_blank" rel="noopener">Paper <span aria-hidden="true">↗</span></a></p>`;
  s += `<h4>Who looked, and what they found</h4><p class="cap">${esc(threadSummary(a, rows))}</p>`;
  s += `<div class="nu-lk"><span><i style="background:var(--nu)"></i>neutrino</span><span><i style="background:var(--wl-gamma)"></i>gamma</span><span><i style="background:var(--wl-x)"></i>X-ray</span><span><i style="background:var(--wl-opt)"></i>optical</span><span><i style="background:var(--wl-radio)"></i>radio</span><span><i class="o"></i>looked, nothing</span></div>`;
  s += thLoad + laneStrip(rows, nowH) + threadListHtml(rows, o.all ? 99 : 12);
  s += '<p class="note">Subject lines of the GCN Circulars, with the hours since the neutrino when each was posted. Circulars are quick, preliminary reports; a candidate is a lead, not a counterpart. Some follow-up goes to The Astronomer’s Telegram instead and is not shown.</p>';
  if (a.geo) {
    s += `<h4>${upGoing(a) ? 'Through the Earth' : 'From above the horizon'}</h4><p class="cap">${esc(earthWords(a))}</p>${crossSection(a)}`;
    s += `<button type="button" class="btn" data-nu-go="${a.i}">${goIcon(false)}<span>Follow it to the South Pole</span></button>`;
  }
  if (a.misnamed) s += `<p class="note">Some circulars call it ${esc(a.misnamed[0])} (GCN ${esc(a.misnamed[1])}); the thread follows IceCube’s own name.</p>`;
  if (a.fix) s += `<p class="note">The position was corrected in GCN ${esc(a.fix)}.</p>`;
  return s + lagNote();
}
export const goIcon = (up) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${up ? '<path d="M12 21V5M6 11l6-6 6 6"/>' : '<circle cx="12" cy="9" r="6"/><path d="M12 3v15M8.5 15.5 12 19l3.5-3.5"/>'}</svg>`;
const withdrawnCount = () => NU.A.filter((a) => isGB(a) && !a.ok).length;

export function listHtml(end) {
  if (!NU.ready) return '';
  const r = recent(end).slice(0, 2);
  const head = `<p class="nu-k">From IceCube · ${NU.recentDays} days <button type="button" class="link" data-nu-hist="1">All ${fmtN(NU.n)} since 2016 ›</button></p>`;
  if (!r.length) return `${head}<p class="cap">No IceCube alert in the last ${NU.recentDays} days.</p>`;
  return `${head}<ul class="hooks">${r.map((a) => `<li><button type="button" data-nu="${a.i}"><span class="sw" style="background:var(--nu)"></span><b>${esc(a.name)}</b>${chipsHtml([[a.p != null ? `${pct(a.p)}% from space` : 'No published chance'], [`${streamWord(a)} · ${agoWords(a, end)}`]])}</button></li>`).join('')}</ul>${lagNote()}`;
}
function lagNote() {
  const s = NU.d && NU.d.source;
  if (!s || !s.tableLagging) return '';
  return `<p class="note">IceCube’s notice table has not updated since ${esc(dayStr(Date.parse(s.lastTableRow) / 1000, true))}; the newest alerts come from circulars only, without energy or chance.</p>`;
}
function yearBars(W = 300) {
  const years = [];
  for (const a of NU.A) { if (!a.ok) continue; const y = new Date(a.tS * 1000).getUTCFullYear(); if (!years.includes(y)) years.push(y); }
  years.sort((x, y) => x - y);
  const rows = years.map((y) => { const L = NU.A.filter((a) => a.ok && new Date(a.tS * 1000).getUTCFullYear() === y); return [y, L.filter((a) => a.s === 'G').length, L.filter((a) => a.s === 'B').length, L.filter((a) => !isGB(a)).length]; });
  const h = 66, gap = 3, bw = (W - gap * (rows.length - 1)) / rows.length, mx = Math.max(...rows.map((r) => r[1] + r[2] + r[3])), sc = h / mx;
  let s = `<svg class="nu-yr" role="img" aria-label="${esc(`Standing alerts per year: ${rows.map((r) => `${r[0]} ${r[1] + r[2] + r[3]}`).join(', ')}.`)}" width="${W}" height="${h + 34}" viewBox="0 0 ${W} ${h + 34}">`;
  rows.forEach(([y, g, b, o], k) => {
    const x = k * (bw + gap), base = h + 14;
    let top = base;
    for (const [n, col] of [[o, 'var(--ink3)'], [b, 'var(--bronze)'], [g, 'var(--gold-ink)']]) { if (!n) continue; s += `<rect x="${x.toFixed(1)}" y="${(top - n * sc).toFixed(1)}" width="${bw.toFixed(1)}" height="${(n * sc - 1).toFixed(1)}" fill="${col}" rx="1.5"/>`; top -= n * sc; }
    s += `<text x="${(x + bw / 2).toFixed(1)}" y="${(top - 3).toFixed(1)}" text-anchor="middle" font-size="11" fill="var(--ink2)">${g + b + o}</text><text x="${(x + bw / 2).toFixed(1)}" y="${base + 14}" text-anchor="middle" font-size="11" fill="var(--ink3)">'${String(y).slice(2)}</text>`;
  });
  return s + '</svg>';
}
export function historyHtml() {
  if (!NU.ready) return '';
  const gb = NU.A.filter(isGB), gold = gb.filter((a) => a.s === 'G').length, older = NU.A.length - gb.length;
  const standGB = gb.filter((a) => a.ok), up = standGB.filter(upGoing).length, wd = gb.length - standGB.length;
  const first = Math.min(...NU.A.map((a) => a.tS)), last = Math.max(...NU.A.map((a) => a.tS));
  const top = NU.A.filter((a) => a.ok && a.p != null).sort((x, y) => y.p - x.p).slice(0, 3);
  const med = (() => { const v = NU.A.map((a) => a.nTh || 0).sort((x, y) => x - y); return v[Math.floor(v.length / 2)]; })();
  return `<h3 class="ph">IceCube neutrino alerts since 2016</h3>
<p class="cap">${fmtN(NU.n)} alerts from ${dayStr(first, true)} to ${dayStr(last, true)}: ${gb.length} Gold and Bronze since June 2019 (${gold} Gold), and ${older} from older streams. Filled dot Gold, ring Bronze, square an older stream, dashed grey withdrawn.</p>
${chipsHtml([[`${Math.round(100 * up / Math.max(1, standGB.length))}% came up through the Earth`, `${up} of the ${standGB.length} Gold and Bronze alerts that stand`], [`${wd} withdrawn`], [`Median ${med} circulars each`]])}
${yearBars()}
<p class="note">Standing alerts per year: Gold on top of Bronze, older streams at the bottom.</p>
<p class="nu-k">Most likely from space</p>
<ul class="hooks">${top.map((a) => `<li><button type="button" data-nu="${a.i}"><span class="sw" style="background:var(--nu)"></span><b>${esc(a.name)}</b>${chipsHtml([[`${pct(a.p)}% from space`], [`${streamWord(a)}${E_OK(a) ? ` · ${fmtE(a.E)}` : ''}`]])}</button></li>`).join('')}</ul>
<p class="note">Why mostly north: up-going tracks are clean, because the Earth stops the muons that cosmic rays make in our air. From the south only the most energetic tracks stand out. A high chance is not a known source; the strongest proposed source, TXS 0506+056 for IceCube-170922A, is evidence at about 3σ, not a discovery.</p>${lagNote()}`;
}

export function searchItems(q, pickFn, color) {
  if (!NU.ready) return [];
  const v = q.trim().toLowerCase();
  if (!v) return [];
  const words = /^(neutrinos?|ice ?cube)( alerts?)?$/.test(v);
  const out = [];
  for (const a of [...NU.A].sort((x, y) => y.tS - x.tS)) {
    const nm = a.name.toLowerCase();
    if (words || nm.includes(v) || nm.replace('icecube-', '').includes(v) || (a.id && a.id.includes(v)) || nm.replace('icecube-', 'ic').includes(v)) {
      out.push({ label: a.name, color, meta: `Neutrino alert, ${streamWord(a)}${a.p != null ? `, ${pct(a.p)}%` : ''}${a.ok ? '' : ', withdrawn'}`, pick: () => pickFn(a.i) });
      if (out.length >= (words ? 4 : 6)) break;
    }
  }
  return out;
}
export function ladderSel(i) {
  const a = alertOf(i);
  return a ? { unknown: true, km: null, label: a.name, how: 'none', words: 'source unknown', note: 'source unknown' } : null;
}

function ecef(lat, lon) { const c = Math.cos(lat * DEG); return [c * Math.cos(lon * DEG), c * Math.sin(lon * DEG), Math.sin(lat * DEG)]; }
export function earthGeom(i) {
  const a = alertOf(i);
  if (!a || !a.geo) return null;
  const g = a.geo, sub = g.sub || [a.dec, 0], u = ecef(sub[0], sub[1]), P = ecef(ICECUBE[0], ICECUBE[1]);
  const E = g.up && g.entry ? ecef(g.entry[0], g.entry[1]) : null;
  return { a, u, P, E, entry: g.up ? g.entry : null, sub };
}
export function earthView(i) {
  const G = earthGeom(i);
  if (!G) return null;
  if (G.E) {
    const lat0 = clamp((G.entry[0] - 90) / 2 - 5, -80, 40);
    return [lat0, G.entry[1] - 36, 1];
  }
  return [-65, G.sub[1] - 30, 1.3];
}
export function drawEarth(g, o) {
  const G = earthGeom(o.i);
  if (!G) return;
  const c = o.col, pr = (v) => { const p = o.projV(v[0], v[1], v[2]); return [p.x, p.y, p.z]; };
  const p = clamp(o.progress, 0, 1), pRay = clamp(p / 0.42, 0, 1), pChord = clamp((p - 0.42) / 0.58, 0, 1);
  const hex = (x, y, r) => { g.beginPath(); for (let k = 0; k < 6; k++) { const an = (60 * k + 30) * DEG; if (k) g.lineTo(x + r * Math.cos(an), y + r * Math.sin(an)); else g.moveTo(x + r * Math.cos(an), y + r * Math.sin(an)); } g.closePath(); g.fillStyle = c.paper; g.fill(); g.strokeStyle = c.gold; g.lineWidth = 2; g.stroke(); };
  const lab = (x, y, t1, t2, align, col) => { K.text(g, t1, x, y, { size: o.phone ? 12 : 14, weight: 600, color: col || c.ink, align, halo: true }); if (t2) K.text(g, t2, x, y + (o.phone ? 14 : 17), { size: o.phone ? 11 : 12, color: c.ink2, align, halo: true }); };
  const Pp = pr(G.P);
  const start = G.E || G.P, far = pr([start[0] + G.u[0] * 1.6, start[1] + G.u[1] * 1.6, start[2] + G.u[2] * 1.6]);
  const S = G.E ? pr(G.E) : Pp;
  g.save();
  g.lineCap = 'round';
  g.strokeStyle = c.nu; g.fillStyle = c.nu; g.lineWidth = o.phone ? 2 : 2.4;
  const rx = far[0] + (S[0] - far[0]) * pRay, ry = far[1] + (S[1] - far[1]) * pRay;
  g.beginPath(); g.moveTo(far[0], far[1]); g.lineTo(rx, ry); g.stroke();
  if (pRay >= 1) {
    const ang = Math.atan2(S[1] - far[1], S[0] - far[0]);
    g.beginPath(); g.moveTo(S[0], S[1]); g.lineTo(S[0] - 10 * Math.cos(ang - 0.4), S[1] - 10 * Math.sin(ang - 0.4)); g.lineTo(S[0] - 10 * Math.cos(ang + 0.4), S[1] - 10 * Math.sin(ang + 0.4)); g.closePath(); g.fill();
  }
  if (G.E && pChord > 0) {
    g.setLineDash([6, 5]); g.globalAlpha = S[2] > 0 ? 1 : 0.5;
    g.beginPath(); g.moveTo(S[0], S[1]); g.lineTo(S[0] + (Pp[0] - S[0]) * pChord, S[1] + (Pp[1] - S[1]) * pChord); g.stroke();
    g.setLineDash([]); g.globalAlpha = 1;
    g.beginPath(); g.arc(S[0], S[1], o.phone ? 4 : 6, 0, 6.2832); g.stroke();
  }
  if (Pp[2] > -0.05) hex(Pp[0], Pp[1], o.phone ? 5 : 8);
  if (o.pulse > 0 && o.pulse < 1) { g.strokeStyle = c.gold; g.globalAlpha = 0.7 * (1 - o.pulse); g.lineWidth = 2; g.beginPath(); g.arc(Pp[0], Pp[1], 8 + 18 * o.pulse, 0, 6.2832); g.stroke(); g.globalAlpha = 1; }
  if (o.cap && o.capR > 30) {
    const cc = o.cap.c, rim = o.cap.proj, sw = G.E ? rim(G.entry[0], G.entry[1]) : rim(G.sub[0], G.sub[1]);
    const dx = sw[0] - cc[0], dy = sw[1] - cc[1], L = Math.hypot(dx, dy) || 1, ex = cc[0] + dx / L * o.capR, ey = cc[1] + dy / L * o.capR;
    g.strokeStyle = c.nu; g.lineWidth = 2;
    if (G.E) g.setLineDash([4, 3]);
    g.beginPath(); if (G.E) { g.moveTo(cc[0], cc[1]); g.lineTo(ex, ey); } else { g.moveTo(ex, ey); g.lineTo(cc[0], cc[1]); } g.stroke(); g.setLineDash([]);
    hex(cc[0], cc[1], 7);
    if (o.pulse > 0 && o.pulse < 1) { g.strokeStyle = c.gold; g.globalAlpha = 0.7 * (1 - o.pulse); g.beginPath(); g.arc(cc[0], cc[1], 8 + 14 * o.pulse, 0, 6.2832); g.stroke(); g.globalAlpha = 1; }
    if (!o.phone) lab(cc[0] - o.capR - 8, cc[1] - o.capR + 8, 'IceCube', 'at the Pole', 'right', c.gold);
  }
  if (p >= 1) {
    const a = G.a;
    const flip = o.w && S[0] > o.w * (o.phone ? 0.45 : 0.7);
    if (G.E && S[2] > 0) lab(S[0] + (flip ? -14 : 14), S[1] - 10, o.phone ? `In: ${o.place || llWords(...G.entry)}` : `In through ${o.onLand ? 'the ground' : 'the sea floor'}`, o.phone ? '' : `${llWords(...G.entry)}${o.place ? ` · ${o.place}` : ''} · ${hhmm(a.tS, true)} UTC`, flip ? 'right' : 'left');
    if (G.E && !o.phone) { const M = [S[0] * 0.45 + Pp[0] * 0.55, S[1] * 0.45 + Pp[1] * 0.55]; lab(M[0] + 16, M[1] + 4, `${fmtN(Math.round(a.geo.L))} km of rock`, `dashed: under the surface, ${fmtN(deepKm(a))} km deep at most`, 'left', c.nu); }
    if (!G.E && !o.phone) lab(Pp[0] + 16, Pp[1] - 30, `From ${Math.abs(a.geo.alt).toFixed(0)}° above the horizon`, `through about ${Math.round(a.geo.L)} km of ice`, 'left', c.nu);
    if (Pp[2] > -0.05) lab(Pp[0] + 14, Pp[1] + 22, 'IceCube', o.phone ? '' : '1.45–2.45 km under the ice', 'left', c.gold);
    if (!o.phone) {
      const tq = far[1] < 60 ? (60 - S[1]) / (far[1] - S[1]) : 1;
      const qx = S[0] + (far[0] - S[0]) * clamp(tq, 0.2, 1), qy = S[1] + (far[1] - S[1]) * clamp(tq, 0.2, 1);
      lab(qx - 14, qy + 4, 'from the sky', `the direction of ${a.name}`, 'right', c.ink2);
    }
  }
  g.restore();
}
export function earthCardHtml(i, o = {}) {
  const a = alertOf(i);
  if (!a || !a.geo) return '';
  const g = a.geo, up = upGoing(a);
  const chips = up ? [[`${fmtN(Math.round(g.L))} km of rock in ${Math.round(g.L / C_KMS * 1000)} ms`], ...(g.T != null && E_OK(a) ? [[`${pct(g.T)}% get through (model)`, a.whyT.absorb || '']] : [])] : [[`Through about ${Math.round(g.L)} km of ice`], ['No Earth crossing']];
  let s = cardHead({
    name: a.name, sw: 'var(--nu)', cls: `${up ? 'Through the Earth' : 'From above the horizon'} · ${esc(streamWord(a))}`, note: esc(`${dayStr(a.tS)}, ${hhmm(a.tS, true)} UTC`), kind: 'Neutrino alert',
    chips: chipsHtml(chips), how: 'measured', prov: `from the alert’s direction and time, IceCube’s place at the Pole and the Earth’s shape${g.spread ? ` · the entry point moves about ${fmtN(Math.round(g.spread))} km across the 90% region` : ''}`,
    ladder: '<b>IceCube, 1.45 to 2.45 km under the ice</b> · the only floor below the ground', links: [{ label: 'IceCube Neutrino Observatory', href: 'https://icecube.wisc.edu/' }],
  });
  s += crossSection(a);
  const facts = up ? [['Entered', llWords(...g.entry)], ...(o.place ? [['Above it', o.place]] : []), ['Came from', `${Math.abs(g.alt).toFixed(1)}° below the horizon`]] : [['Came from', `${Math.abs(g.alt).toFixed(1)}° above the horizon`], ['Through', `about ${Math.round(g.L)} km of ice`]];
  s += `<dl class="efacts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
  s += `<p class="cap">${esc(up ? `Where it went in depends only on where it came from in the sky and the time: the Earth turned under the source, so at ${hhmm(a.tS)} UTC that direction pointed up through ${o.place ? `the ${o.onLand ? 'ground' : 'sea floor'} under ${o.place}` : 'the ground there'}. It went ${fmtN(deepKm(a))} km down, ${layerWord(a)}.${g.T != null && E_OK(a) ? ` At ${fmtE(a.E)} the Earth stops about ${pct(1 - g.T)}% of neutrinos on a path like this (model); this one got through.` : ''}` : earthWords(a))}</p>`;
  if (g.straddle) s += '<p class="note">The 90% region straddles IceCube’s horizon: the neutrino may have come from just above it, without crossing the Earth.</p>';
  s += `<p class="note">Day and night on the globe are for ${hhmm(a.tS)} UTC on ${dayStr(a.tS, true)}, the neutrino’s moment. Lightning is only drawn inside the nightly window. The hexagon is a symbol; the real array is about 1 km across.</p>`;
  s += `<button type="button" class="btn" data-nu-back="${a.i}">${goIcon(true)}<span>Back to its place in the sky</span></button>`;
  return s;
}

K.onKey('e', (e) => { const f = keys[document.body.dataset.mode]; return f ? f(e) : false; });
K.shell.keyHelp = K.shell.keyHelp || [];
K.shell.keyHelp.push({ keys: ['E'], label: 'Follow a selected neutrino alert through the Earth, and back', kw: 'neutrino icecube earth south pole thread follow', run: () => { const f = keys[document.body.dataset.mode]; return f ? f() : false; } });
export const pathMs = () => DUR.travel + DUR.gentle;
