import * as K from './kit.js';

const opt = (url) => K.loadJson(url).catch(() => null);

export const ATM = await (async () => {
  const [clouds, ozone, cyclones, wind] = await Promise.all([opt('data/atmos-clouds.json'), opt('data/atmos-ozone.json'), opt('data/atmos-cyclones.json'), opt('data/atmos-wind.json')]);
  return { clouds, ozone, cyclones, wind };
})();

export const TOP_SOURCE = { G19: 'GOES-East ABI', G18: 'GOES-West ABI', MTI1: 'MTG FCI' };

export function cloudTops(cells) {
  const C = ATM.clouds;
  if (!C || !Array.isArray(C.cells)) return cells.map(() => null);
  const byName = new Map();
  C.cells.forEach((x, i) => { const l = byName.get(x.name) || []; l.push(i); byName.set(x.name, l); });
  return cells.map((c, i) => {
    let x = C.cells[i] && C.cells[i].name === c.name ? C.cells[i] : null;
    if (!x) { const l = byName.get(c.name); x = l && l.length === 1 ? C.cells[l[0]] : null; }
    if (!x || !Number.isFinite(x.topKm)) return null;
    return { km: x.topKm, h: x.topH, max: x.maxKm, sat: x.sat || c.sat, hours: (x.hours || []).filter((r) => Number.isFinite(r[1])) };
  });
}

export function topAt(top, h) {
  if (!top) return null;
  let best = null;
  for (const r of top.hours) if (Math.abs(r[0] - h) <= 1 && (!best || Math.abs(r[0] - h) < Math.abs(best[0] - h))) best = r;
  return best;
}

const maps = new Map();
function readMap(url, hour, grid) {
  return new Promise((res) => {
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => {
      const cv = document.createElement('canvas'); cv.width = im.naturalWidth; cv.height = im.naturalHeight;
      const g = cv.getContext('2d', { willReadFrequently: true });
      g.drawImage(im, 0, 0);
      res({ hour, grid: grid || 360 / im.naturalWidth, w: cv.width, h: cv.height, px: g.getImageData(0, 0, cv.width, cv.height).data });
    };
    im.onerror = () => res(null);
    im.src = url;
  });
}
export function topMapHours() {
  const C = ATM.clouds;
  if (!C) return [];
  if (C.map && C.map.hours) return Object.keys(C.map.hours).map(Number).sort((a, b) => a - b);
  return C.snapshot && C.snapshot.file ? [C.snapshot.hour] : [];
}
export function topMap(h) {
  const C = ATM.clouds;
  if (!C) return Promise.resolve(null);
  if (maps.has(h)) return maps.get(h);
  let url = null, grid = 0.5;
  if (C.map && C.map.hours && C.map.hours[String(h)]) {
    url = `data/${C.map.dir || 'atmos-tops'}/h${String(h).padStart(2, '0')}.png?v=${C.map.hours[String(h)]}`;
    grid = C.map.grid || grid;
  } else if (C.snapshot && C.snapshot.file && C.snapshot.hour === h) {
    url = `data/${C.snapshot.file}?v=${encodeURIComponent(C.built || (C.window || [])[0] || '')}`;
    grid = C.snapshot.grid || grid;
  }
  const p = url ? readMap(url, h, grid) : Promise.resolve(null);
  maps.set(h, p);
  return p;
}

export const OZ_SEASON = () => {
  const S = ATM.ozone && ATM.ozone.season;
  if (!S || !S.start || !Array.isArray(S.area) || !S.clim) return null;
  return { start: Date.parse(`${S.start}T00:00:00Z`) / 1000, area: S.area, p10: S.clim.area.p10, mean: S.clim.area.mean, p90: S.clim.area.p90, last: S.last, src: S.src };
};

export function snapshotAt(S, lat, lon) {
  if (!S) return null;
  const x = Math.floor(((lon + 180) % 360 + 360) % 360 / S.grid), y = Math.floor((90 - lat) / S.grid);
  if (x < 0 || y < 0 || x >= S.w || y >= S.h) return null;
  const v = S.px[(y * S.w + x) * 4];
  return v === 255 ? { seen: false } : v === 0 ? { seen: true, clear: true } : { seen: true, km: v / 10 };
}

export const OZ = (() => {
  const O = ATM.ozone;
  if (!O || !O.du || !O.grid) return null;
  const gr = O.grid, raw = Uint8Array.from(atob(O.du), (ch) => ch.charCodeAt(0)), thr = O.hole_threshold_du || 220;
  const mask = new Uint8Array(gr.nlat * gr.nlon);
  for (let k = 0; k < mask.length; k++) mask[k] = raw[k] !== 255 && 100 + 2 * raw[k] < thr ? 255 : 0;
  const st = O.stats || {}, area = st.hole_area_mkm2 || 0;
  const du = (lat, lon) => {
    const r = Math.round((lat - gr.lat0) / gr.dlat), c = Math.round((((lon - gr.lon0) % 360) + 360) % 360 / gr.dlon) % gr.nlon;
    if (r < 0 || r >= gr.nlat) return null;
    const v = raw[r * gr.nlon + c];
    return v === 255 ? NaN : 100 + 2 * v;
  };
  const src = O.src || {}, inst = /TROPOMI/i.test(src.id || '') ? 'TROPOMI on Sentinel-5P' : /OMPS/i.test(src.id || '') ? 'OMPS on NOAA-20' : src.id || 'satellite';
  return { day: O.day, mask, w: gr.nlon, h: gr.nlat, thr, area, hole: area >= 1, min: st.min_du, minAt: st.min_at, mean60: st.mean_du_south_of_60, cover: st.covered_fraction, du, inst, credit: src.credit || '' };
})();

export const BASIN = { SP: 'South Pacific', SI: 'South Indian Ocean', NI: 'North Indian Ocean', WP: 'West Pacific', EP: 'East Pacific', CP: 'Central Pacific', NA: 'North Atlantic', SA: 'South Atlantic' };
const KMH = 1.852;
const tOf = (x) => Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(x) ? x : `${x}Z`) / 1000;
const keyOf = (n) => String(n || '').toLowerCase().replace(/-\d+$/, '').replace(/[^a-z0-9]/g, '');
const nameOf = (n) => {
  const b = String(n || '').replace(/-\d+$/, '');
  const num = /^(\d+)-/.exec(b);
  if (num) return `Tropical cyclone ${num[1]}`;
  return b.charAt(0) + b.slice(1).toLowerCase();
};
const basinAt = (lat, lon) => (lat < 0 ? (lon > 135 || lon < -120 ? 'SP' : lon > 20 ? 'SI' : 'SA') : lon > 100 || lon < -180 ? 'WP' : lon > 30 ? 'NI' : lon < -140 ? 'CP' : lon < -85 ? 'EP' : 'NA');
const avgOf = (source, basin) => (/rsmc|bom|jma|imd|fms|meteo|reunion/i.test(source || '') ? { min: 10, by: source || 'RSMC' } : { min: 1, by: source || (['NA', 'EP', 'CP'].includes(basin) ? 'NHC' : 'JTWC') });
export const CLASS_WORD = { TD: 'tropical depression', TS: 'tropical storm', HU: 'hurricane strength', TY: 'typhoon strength' };
export const TEN_TO_ONE = 0.93;
const TO_1MIN = { 1: 1, 2: 1, 3: 1, 10: 1 / TEN_TO_ONE };
const AGENCY = { tcvitals: 'JTWC', atcf: 'JTWC', jtwc: 'JTWC', nhc: 'NHC', hurdat_atl: 'NHC', hurdat_epa: 'NHC', cphc: 'CPHC', reunion: 'RSMC La Réunion', bom: 'BoM', tokyo: 'JMA', newdelhi: 'IMD', nadi: 'RSMC Nadi', wellington: 'MetService', hko: 'HKO', cma: 'CMA', rsmc: 'RSMC' };
export const agencyName = (a, basin) => {
  const key = String(a || '').toLowerCase(), base = key.startsWith('jtwc') ? 'jtwc' : key.startsWith('hurdat') ? 'nhc' : key;
  const n = AGENCY[base] || (a ? String(a) : 'agency');
  return n === 'JTWC' && ['NA', 'EP', 'CP'].includes(basin) ? 'NHC' : n;
};

export function catOf(kt1) {
  if (kt1 == null || !Number.isFinite(kt1)) return null;
  return kt1 < 34 ? 'TD' : kt1 < 64 ? 'TS' : kt1 < 83 ? '1' : kt1 < 96 ? '2' : kt1 < 113 ? '3' : kt1 < 137 ? '4' : '5';
}
export const CAT_WORD = { TD: 'tropical depression', TS: 'tropical storm', 1: 'category 1', 2: 'category 2', 3: 'category 3', 4: 'category 4', 5: 'category 5' };
export const CAT_SHORT = { TD: 'TD', TS: 'TS', 1: 'cat 1', 2: 'cat 2', 3: 'cat 3', 4: 'cat 4', 5: 'cat 5' };
export const catRank = (c) => (c == null ? -1 : c === 'TD' ? 0 : c === 'TS' ? 1 : 1 + Number(c));

export function classOf(kt1) {
  const c = catOf(kt1);
  return c ? CAT_WORD[c] : null;
}

export function toOneMin(kt, min) {
  if (kt == null || !Number.isFinite(kt)) return null;
  return Math.round(kt * (TO_1MIN[min] || TO_1MIN[10]));
}

function fromGdacs(g) {
  const segs = g.trackSegments || [];
  const past = segs.filter((x) => !x.forecast), fut = segs.filter((x) => x.forecast);
  const chain = (list) => {
    const pts = [];
    for (const sg of list) for (const [lo, la] of sg.xy || []) if (!pts.some((q) => Math.abs(q[0] - la) < 1e-3 && Math.abs(q[1] - lo) < 1e-3)) pts.push([la, lo, sg.cls]);
    return pts;
  };
  const adv = tOf(g.to || g.from), cur = g.lonlat ? [g.lonlat[1], g.lonlat[0]] : null;
  const fc = chain(fut);
  if (cur) fc.sort((a, b) => Math.hypot(a[0] - cur[0], a[1] - cur[1]) - Math.hypot(b[0] - cur[0], b[1] - cur[1]));
  const ws = g.windSource || null, oneMin = /^(JTWC|NHC|CPHC)$/i.test(g.source || '');
  const peak1 = Number.isFinite(g.peak1minKt) ? g.peak1minKt : g.maxWindKmh ? toOneMin(g.maxWindKmh / KMH, oneMin ? 1 : 10) : null;
  return { adv, cur, past: chain(past), fc, cls: (fut[0] || past[past.length - 1] || {}).cls || null, cone: Array.isArray(g.cone) && g.cone.length > 3 ? g.cone.map(([lo, la]) => [la, lo]) : null, source: g.source, maxKmh: g.maxWindKmh, peak1, peakSrc: ws ? { by: agencyName(ws.agency), min: ws.avgMin, kt: ws.kt, how: ws.how } : g.maxWindKmh ? { by: g.source || 'GDACS', min: oneMin ? 1 : 10, kt: Math.round(g.maxWindKmh / KMH), how: oneMin ? 'reported' : 'converted' } : null, current: g.current === true || g.current === 'true', id: g.gdacsId, episode: g.episode };
}

const TZ_H = { AST: -4, EDT: -4, EST: -5, CDT: -5, CST: -6, MDT: -6, MST: -7, PDT: -7, PST: -8, HDT: -9, HST: -10, UTC: 0, GMT: 0 };
function nhcTime(s) {
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d{1,2}):(\d\d) (AM|PM) \w+ ([A-Z]{3})$/.exec(String(s || '').trim());
  if (!m || !(m[7] in TZ_H)) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], (+m[4] % 12) + (m[6] === 'PM' ? 12 : 0) - TZ_H[m[7]], +m[5]) / 1000;
}
function forecastWinds(f) {
  const P = (f && Array.isArray(f.points) ? f.points : []).filter((p) => Number.isFinite(p.tau) && Number.isFinite(p.wind1minKt));
  const p0 = P[0], base = p0 ? nhcTime(p0.valid) : null;
  if (base == null || P.length < 2) return null;
  const pts = P.map((p) => ({ t: base + (p.tau - p0.tau) * 3600, kt: p.wind1minKt, cat: p.category || catOf(p.wind1minKt) }));
  pts.base = base;
  return pts;
}

export function cycForecastWind(c, t) {
  const F = c && c.fcWind;
  if (!F) return null;
  if (!(c.g && c.g.current && c.live) && (t < F.base - 3600 || t > F.base + 12 * 3600)) return null;
  return F;
}

function fixesOf(track, basin) {
  return (track || []).map(([t, lat, lon, kt, hpa, nat, w1, cat, ag, mins, akt, how]) => {
    const k = Number.isFinite(kt) ? kt : null, m = Number.isFinite(mins) ? mins : 1;
    const one = Number.isFinite(w1) ? w1 : toOneMin(k, m);
    return { t: tOf(t), lat, lon, kt: one, hpa: Number.isFinite(hpa) ? hpa : null, nat, cat: cat || catOf(one), src: k == null ? null : { by: agencyName(ag, basin), min: m, kt: Number.isFinite(akt) ? akt : k, how: how || (m === 1 ? 'reported' : 'converted') } };
  }).filter((f) => Number.isFinite(f.t));
}

export function buildCyclones(liveGd) {
  const D = ATM.cyclones || {}, out = new Map();
  for (const r of D.recent || []) {
    const basin = r.basin, fixes = fixesOf(r.track, basin);
    if (!fixes.length) continue;
    out.set(keyOf(r.name), { key: keyOf(r.name), name: nameOf(r.name), basin: basin || basinAt(fixes[0].lat, fixes[0].lon), fixes, peakKt: Number.isFinite(r.wind1minPeakKt) ? r.wind1minPeakKt : null, src: 'ibtracs', g: null, official: r.official || null });
  }
  const gd = [...(D.gdacs || []), ...(liveGd || [])];
  for (const raw of gd) {
    const g = fromGdacs(raw), k = keyOf(raw.name);
    let c = out.get(k);
    if (!c) {
      const fixes = g.past.map(([lat, lon]) => ({ t: null, lat, lon, kt: null, hpa: null }));
      if (g.cur) fixes.push({ t: g.adv, lat: g.cur[0], lon: g.cur[1], kt: null, hpa: null });
      fixes.forEach((f, i) => { if (f.t == null) f.t = g.adv - (fixes.length - 1 - i) * 21600; });
      if (!fixes.length) continue;
      c = { key: k, name: nameOf(raw.name), basin: basinAt(fixes[0].lat, fixes[0].lon), fixes, peakKt: null, src: 'gdacs', g: null };
      out.set(k, c);
    }
    if (!c.g || g.adv >= c.g.adv) c.g = g;
    if (raw.live) c.live = true;
  }
  for (const e of D.example || []) {
    const c = e && e.active ? out.get(keyOf(e.name)) : null;
    if (!c) continue;
    const bt = c.fixes.some((f) => f.kt != null) ? null : fixesOf(e.track, c.basin);
    if (bt && bt.length) { c.fixes = bt; c.src = 'nhc'; }
    const w = forecastWinds(e.forecast);
    if (w) c.fcWind = { pts: w, base: w.base, by: 'NHC', issued: e.forecast.issued || '' };
  }
  for (const c of out.values()) {
    const lastT = c.fixes[c.fixes.length - 1].t;
    if (c.live && c.g && c.g.cur && c.g.adv > lastT + 3600) c.fixes.push({ t: c.g.adv, lat: c.g.cur[0], lon: c.g.cur[1], kt: null, hpa: null });
    c.avg = avgOf(c.g && c.g.source, c.basin);
    c.t0 = c.fixes[0].t; c.t1 = c.fixes[c.fixes.length - 1].t;
    if (c.peakKt == null) { const k = c.fixes.map((f) => f.kt).filter((v) => v != null); c.peakKt = k.length ? Math.max(...k) : c.g && c.g.peak1 != null ? c.g.peak1 : null; }
    const pf = c.peakKt != null ? c.fixes.find((f) => f.kt === c.peakKt) : null;
    c.peakAt = pf ? pf.t : null;
    c.peakSrc = pf ? pf.src : c.g ? c.g.peakSrc : null;
    c.peakKmh = c.peakKt != null ? c.peakKt * KMH : null;
    c.peakCat = catOf(c.peakKt);
  }
  return [...out.values()].sort((a, b) => b.t1 - a.t1);
}

export function cycAt(c, t) {
  const F = c.fixes;
  const current = c.g && c.g.current && c.live;
  if (!current && (t < c.t0 - 3600 || t > c.t1 + 6 * 3600)) return null;
  if (t >= c.t1) { const f = F[F.length - 1]; return { ...f, at: f.t }; }
  if (t <= c.t0) return { ...F[0], at: F[0].t };
  let i = 0;
  while (i < F.length - 2 && F[i + 1].t < t) i++;
  const a = F[i], b = F[i + 1], w = (t - a.t) / Math.max(1, b.t - a.t);
  const lerp = (x, y) => (x == null || y == null ? (w < 0.5 ? x : y) : x + (y - x) * w);
  const near = w < 0.5 ? a : b, kt = lerp(a.kt, b.kt);
  return { t, lat: lerp(a.lat, b.lat), lon: a.lon + ((((b.lon - a.lon) % 360) + 540) % 360 - 180) * w, kt, cat: catOf(kt), src: near.src, hpa: lerp(a.hpa, b.hpa), at: near.t };
}

export function cycForecast(c, t) {
  const g = c.g;
  if (!g || !g.fc.length) return null;
  if (!(g.current && c.live) && (t < g.adv - 3600 || t > g.adv + 12 * 3600)) return null;
  return { pts: g.fc, cone: g.cone, adv: g.adv, by: g.source };
}

export function cycMotion(c, t) {
  const F = c.fixes.filter((f) => f.t <= t + 1);
  if (F.length < 2) return null;
  const a = F[F.length - 2], b = F[F.length - 1], D = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * D) * Math.cos(b.lat * D), x = Math.cos(a.lat * D) * Math.sin(b.lat * D) - Math.sin(a.lat * D) * Math.cos(b.lat * D) * Math.cos((b.lon - a.lon) * D);
  const brg = (Math.atan2(y, x) / D + 360) % 360;
  const km = 6371 * Math.acos(Math.min(1, Math.sin(a.lat * D) * Math.sin(b.lat * D) + Math.cos(a.lat * D) * Math.cos(b.lat * D) * Math.cos((b.lon - a.lon) * D)));
  const dir = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(brg / 45) % 8];
  return { dir, kmh: km / Math.max(1, (b.t - a.t) / 3600) };
}

export const KT_KMH = KMH;

const GDACS_LIST = 'https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC';
export async function fetchGdacsLive(signal) {
  const r = await fetch(GDACS_LIST, { signal });
  if (!r.ok) throw new Error(`GDACS ${r.status}`);
  const list = await r.json(), out = [];
  for (const f of (list.features || []).filter((x) => x.properties && x.properties.eventtype === 'TC' && String(x.properties.iscurrent) === 'true').slice(0, 6)) {
    const P = f.properties, url = P.url && P.url.geometry;
    if (!url) continue;
    const gr = await fetch(url, { signal });
    if (!gr.ok) continue;
    const geo = await gr.json(), segs = [];
    let cone = null;
    for (const x of geo.features || []) {
      const c = String((x.properties || {}).Class || '');
      if (c.startsWith('Line_Line') && x.geometry && x.geometry.type === 'LineString') segs.push({ t: P.todate, cls: x.properties.polygonlabel, forecast: !!x.properties.forecast, xy: x.geometry.coordinates });
      if (c === 'Poly_Cones' && x.geometry && x.geometry.type === 'Polygon') cone = x.geometry.coordinates[0];
    }
    out.push({ gdacsId: P.eventid, episode: P.episodeid, name: P.eventname, current: true, live: true, from: P.fromdate, to: P.todate, source: P.source, maxWindKmh: P.severitydata && P.severitydata.severity, lonlat: f.geometry && f.geometry.coordinates, cone, trackSegments: segs });
  }
  return out;
}

let flowP = null;
export function loadFlow() {
  if (!flowP) flowP = K.loadJson('data/atmos-flow.json').then((F) => {
    const lv = (L) => {
      if (!L || !L.uv) return null;
      const raw = Uint8Array.from(atob(L.uv), (ch) => ch.charCodeAt(0)), n = L.nlat * L.nlon, u = new Float32Array(n), v = new Float32Array(n);
      for (let k = 0; k < n; k++) { const a = raw[2 * k], b = raw[2 * k + 1]; u[k] = (a > 127 ? a - 256 : a) * L.step; v[k] = (b > 127 ? b - 256 : b) * L.step; }
      return { u, v, nlat: L.nlat, nlon: L.nlon, lat0: L.lat0, lon0: L.lon0, d: L.dlat, max: L.maxMs, p99: L.p99Ms };
    };
    const c = String(F.cycle || '');
    const run = c.length >= 10 ? Date.UTC(+c.slice(0, 4), +c.slice(4, 6) - 1, +c.slice(6, 8), +c.slice(8, 10)) / 1000 + (F.fh || 0) * 3600 : null;
    return { sfc: lv(F.levels && F.levels['10_m_above_ground']), jet: lv(F.levels && F.levels['250_mb']), run, how: F.how || 'model' };
  }).catch(() => null);
  return flowP;
}

export function windAt(L, lat, lon) {
  const fy = (L.lat0 - lat) / L.d, fx = ((((lon - L.lon0) % 360) + 360) % 360) / L.d;
  const y0 = Math.max(0, Math.min(L.nlat - 2, Math.floor(fy))), x0 = Math.floor(fx) % L.nlon, x1 = (x0 + 1) % L.nlon;
  const wy = Math.max(0, Math.min(1, fy - y0)), wx = fx - Math.floor(fx);
  const at = (A, y, x) => A[y * L.nlon + x];
  const bil = (A) => (at(A, y0, x0) * (1 - wx) + at(A, y0, x1) * wx) * (1 - wy) + (at(A, y0 + 1, x0) * (1 - wx) + at(A, y0 + 1, x1) * wx) * wy;
  return [bil(L.u), bil(L.v)];
}

const EPOCH_1990 = 631152000;
export const WIND = (() => {
  const W = ATM.wind;
  if (!W) return null;
  const cells = (W.cells || []).filter((r) => r.length >= 5 && Number.isFinite(r[2]) && Number.isFinite(r[3])).map(([lat, lon, u, v, mx, t]) => ({ lat, lon, u, v, max: mx, t: Number.isFinite(t) ? t + EPOCH_1990 : null }));
  const ts = cells.map((c) => c.t).filter((t) => t != null);
  return { cells, reason: W.reason || '', grid: W.grid || 0.5, t0: ts.length ? Math.min(...ts) : null, t1: ts.length ? Math.max(...ts) : null };
})();

export function windNear(lat, lon, km) {
  if (!WIND) return null;
  const D = Math.PI / 180;
  let best = null;
  for (const c of WIND.cells) {
    if (Math.abs(c.lat - lat) > km / 100) continue;
    const d = 6371 * Math.acos(Math.min(1, Math.sin(lat * D) * Math.sin(c.lat * D) + Math.cos(lat * D) * Math.cos(c.lat * D) * Math.cos((c.lon - lon) * D)));
    if (d <= km && (!best || (c.max || 0) > (best.max || 0))) best = { ...c, d };
  }
  return best;
}
