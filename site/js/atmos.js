import * as K from './kit.js';

const opt = (url) => K.loadJson(url).catch(() => null);

export const ATM = await (async () => {
  const [clouds, ozone] = await Promise.all([opt('data/atmos-clouds.json'), opt('data/atmos-ozone.json')]);
  return { clouds, ozone };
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

let snap = null;
export function snapshot() {
  const C = ATM.clouds, s = C && C.snapshot;
  if (!s || !s.file) return Promise.resolve(null);
  if (snap) return snap;
  snap = new Promise((res) => {
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => {
      const cv = document.createElement('canvas'); cv.width = im.naturalWidth; cv.height = im.naturalHeight;
      const g = cv.getContext('2d', { willReadFrequently: true });
      g.drawImage(im, 0, 0);
      res({ hour: s.hour, grid: s.grid || 360 / im.naturalWidth, w: cv.width, h: cv.height, px: g.getImageData(0, 0, cv.width, cv.height).data });
    };
    im.onerror = () => res(null);
    im.src = `data/${s.file}?v=${encodeURIComponent((C.window || [])[0] || '')}`;
  });
  return snap;
}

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
