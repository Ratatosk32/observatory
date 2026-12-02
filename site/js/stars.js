import * as K from './kit.js';
import { icon } from './icons.js';
import { ease, smoothstep, DUR, tween } from './motion.js';
import { sceneHtml, wireScene, openInstrument, showCard, layerBar } from './scene.js';
import { dockHtml, makeDock, fmtSpeed, dataLoop, LOOP_NOTE } from './dock.js';
import { cardHead } from './cardhead.js';
import { health, quietNights } from './quiet.js';
import * as SL from './starlight.js';
import * as SC from './showcase.js';
import * as TN from './tonight.js';
import { floorDrawn } from './curtain.js';
import { createStarSync, QUERIES } from './starsync.js';
import { register as registerData, refresh as refreshData, fmtBytes } from './datapanel.js';
import * as NUm from './neutrinos.js';

const [S, SCD, TND] = await Promise.all([K.loadJson('data/stars.json'), SC.loadShowcase(), TN.loadTonight()]);
const sync = createStarSync(S);
let lastInfo = (await sync.loadStored()).info;
const { $, pencilLine, pencilCircle, hatch, text, annotate, setupCanvas, MON, clamp, esc } = K;
const fmtMemo = new Map();
const fmtN = (n) => { let v = fmtMemo.get(n); if (v === undefined) { if (fmtMemo.size > 4000) fmtMemo.clear(); v = K.fmtN(n); fmtMemo.set(n, v); } return v; };
const DEG = Math.PI / 180;
const OFF = S.meta.mjdOffset;
const BANDS = S.meta.bands;
const Ob = S.objects, AL = S.alerts;
let N = 0, NA = 0;
const FAM = S.meta.families, FKEY = FAM.map((f) => f.key);
const METHODS = S.meta.distMethods;
const C = () => K.C;
export const ext = { story: null };
const dateOf = (t) => new Date((t + OFF - 40587) * 864e5);
const fmtD = (t) => { const d = dateOf(t); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const fmtDs = (t) => { const d = dateOf(t); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };

const GROUPS = [
  { key: 'puls', label: 'Pulsating stars', fams: ['rrlyr', 'ceph', 'dsct', 'lpv'], tok: '--gold', icon: 'pulse' },
  { key: 'bin', label: 'Binaries, flares & other stars', short: 'Binaries and flares', fams: ['ecl', 'active', 'yso', 'cv', 'star'], tok: '--c-tro', icon: 'binary' },
  { key: 'expl', label: 'Explosions', fams: ['sn', 'sncand'], tok: '--c-neo', icon: 'nova' },
  { key: 'bh', label: 'Black holes', fams: ['agn', 'tde'], tok: '--c-hil', icon: 'hole' },
  { key: 'unk', label: 'Unclassified', fams: ['unk'], tok: '--ink3', swatch: '--ink2', icon: 'unknown' },
];
const LAYER_GROUPS = [['Another messenger', ['nu']], ['In our Galaxy', [0, 1]], ['Beyond the Galaxy', [2, 3]], ['Not yet known', [4]]];
const ZOOM_BUTTONS = (p, reset) => [{ id: p + 'In', label: 'Zoom in', icon: 'plus' }, { id: p + 'Out', label: 'Zoom out', icon: 'minus' }, { id: reset, label: 'Reset view', icon: 'home', hidden: true }];
const HR_ZOOM = `<div class="lzoom" role="group" aria-label="Zoom the diagram">${ZOOM_BUTTONS('hr', 'hrReset').map((b) => `<button type="button" class="btn quiet lz" id="${b.id}" aria-label="${b.label}" title="${b.label}"${b.hidden ? ' hidden' : ''}>${icon(b.icon)}</button>`).join('')}</div>`;
const famGroup = FKEY.map((k) => GROUPS.findIndex((g) => g.fams.includes(k)));
let gcol = [], hrGold = '', atlas = null, hazeCol = [];
function readColors() {
  const cs = getComputedStyle(document.documentElement);
  hrGold = cs.getPropertyValue('--hr-gold').trim();
  gcol = GROUPS.map((g) => cs.getPropertyValue(g.tok).trim());
  const inkTok = cs.getPropertyValue('--ink').trim();
  hazeCol = gcol.map((c) => SC.mixColor(c, inkTok, 0.35));
  const dk = document.documentElement.dataset.theme !== 'light';
  if (!atlas || atlas.dark !== dk) atlas = SL.makeAtlas(dk, dk ? 'rgba(240,191,79,0.9)' : 'rgba(154,116,32,0.85)');
}

const GAL = [[-0.0548755604162154, -0.873437090234885, -0.4838350155487132], [0.4941094278755837, -0.4448296299600112, 0.7469822444972189], [-0.8676661490190047, -0.1980763734312015, 0.4559837761750669]];
function eq2gal(ra, dec) {
  const a = ra * DEG, d = dec * DEG, v = [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
  const g = GAL.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  return [((Math.atan2(g[1], g[0]) / DEG) + 360) % 360, Math.asin(clamp(g[2], -1, 1)) / DEG];
}
function hammer(l, b) {
  let lam = l > 180 ? l - 360 : l;
  lam = -lam * DEG;
  const phi = b * DEG, den = Math.sqrt(1 + Math.cos(phi) * Math.cos(lam / 2));
  return [2 * Math.SQRT2 * Math.cos(phi) * Math.sin(lam / 2) / den, Math.SQRT2 * Math.sin(phi) / den];
}
const decode = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const MW = S.milkyWay, mwD = decode(MW.density);
const HR = S.hrDiagram, hrC = decode(HR.counts);

let grp, pU, pV, nights, T0, T1, gaps, byT0, t0Sorted, vis, sx, sy, qx, qy, jit, lx, ly, bucket, magOf, pl, agnList, flick, trList, trT0;
let wrapAt = 0, wrapAlpha = 1;
const tracks = new Map();
function derive() {
  N = Ob.id.length; NA = AL.t.length;
  grp = Uint8Array.from(Ob.fam, (f) => famGroup[f]);
  pU = new Float32Array(N); pV = new Float32Array(N);
  for (let i = 0; i < N; i++) { const [x, y] = hammer(Ob.l[i], Ob.b[i]); pU[i] = x; pV[i] = y; }
  nights = S.nights.map((n) => ({ ...n, t: n.mjd - OFF }));
  T0 = nights[0].t; T1 = nights[nights.length - 1].t + 1;
  gaps = [];
  for (let i = 1; i < nights.length; i++) if (nights[i].t - nights[i - 1].t > 1.5) gaps.push([nights[i - 1].t + 1, nights[i].t]);
  byT0 = Array.from({ length: N }, (_, i) => i).sort((a, b) => Ob.t0[a] - Ob.t0[b]);
  t0Sorted = Float64Array.from(byT0, (i) => Ob.t0[i]);
  vis = new Uint8Array(N);
  sx = new Float32Array(N); sy = new Float32Array(N); qx = new Float32Array(N); qy = new Float32Array(N);
  jit = new Float32Array(N);
  for (let i = 0; i < N; i++) { let h = 0; const id = Ob.id[i]; for (let k = id.length - 6; k < id.length; k++) h = (h * 31 + id.charCodeAt(k)) % 1000; jit[i] = h / 1000; }
  lx = new Float32Array(N); ly = new Float32Array(N);
  bucket = new Uint8Array(N); magOf = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const mm = Ob.meanMag[i] || [], gr = mm[1] != null && mm[2] != null ? mm[1] - mm[2] : null;
    bucket[i] = SL.bucketOf(Ob.gaiaBpRp[i] != null ? Ob.gaiaBpRp[i] : gr != null && Math.abs(gr) < 2.5 ? SL.gToBpRp(gr) : null);
    magOf[i] = mm[Ob.refBand[i]] != null ? mm[Ob.refBand[i]] : 21.5;
  }
  pl = SL.buildPulses(S, FKEY, OFF);
  agnList = []; trList = [];
  for (let i = 0; i < N; i++) { const fk = FKEY[Ob.fam[i]]; if (fk === 'agn') agnList.push(i); else if ((fk === 'sn' || fk === 'sncand' || fk === 'tde') && Ob.t0[i] != null) trList.push(i); }
  trList.sort((a, b) => Ob.t0[a] - Ob.t0[b]); trT0 = Float64Array.from(trList, (i) => Ob.t0[i]);
  flick = SL.flickerAmps(S, agnList);
  tracks.clear();
}
derive();
const scS = SCD && SCD.modes && SCD.modes.stars && SCD.modes.stars.n <= N ? SCD.modes.stars : null;
let rank = null, rankPos = null, W = SC.makeWeights(N), lodKey = '', lodFirst = true, accepted = 0, hazeKey = '', hazeAt = 0, hazeSmall = null, hazeBlur = null, hazeCv = null, hazePrev = null, hazeFade = -1e9, weightRaf = 0, inPulse = false;
function buildRank() {
  let r;
  if (scS) {
    const seen = new Uint8Array(N);
    r = scS.rank.filter((i) => i < N && !seen[i] && (seen[i] = 1));
    for (let i = 0; i < N; i++) if (!seen[i]) r.push(i);
  } else {
    const tns = (i) => (S.meta.catTypes[Ob.catType[i]] || '').startsWith('TNS ') ? 0 : 1;
    r = Array.from({ length: N }, (_, i) => i).sort((a, b) => tns(a) - tns(b) || magOf[a] - magOf[b] || a - b);
  }
  rank = Int32Array.from(r);
  rankPos = new Int32Array(N);
  rank.forEach((i, q) => { rankPos[i] = q; });
  W = SC.resizeWeights(W, N);
  lodKey = '';
}
buildRank();
const inGap = (t) => gaps.find((g) => t >= g[0] && t < g[1]);
const lb = (arr, x) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m; } return lo; };
const sparkAt = { of: null, n: -1, d: null };
function sparkTimes() {
  if (sparkAt.of === AL.t && sparkAt.n === NA && sparkAt.d) return sparkAt.d;
  const t = AL.t, n = NA, d = new Float64Array(n);
  for (let k0 = 0; k0 < n;) {
    const night = Math.floor(t[k0] + 0.5), lo = t[k0];
    let k1 = k0;
    while (k1 < n && Math.floor(t[k1] + 0.5) === night) k1++;
    const span = t[k1 - 1] - lo;
    for (let k = k0; k < k1; k++) d[k] = night + 0.02 + (span > 1e-4 ? 0.46 * (t[k] - lo) / span : 0.23);
    k0 = k1;
  }
  Object.assign(sparkAt, { of: AL.t, n, d });
  return d;
}
const featuredBy = new Map(S.featured.map((f) => [f.o, f]));
const nameOf = (i) => Ob.name[i] || 'Rubin object …' + Ob.id[i].slice(-6);
const famLabel = (i) => FAM[Ob.fam[i]].label;
const catOf = (i) => S.meta.catTypes[Ob.catType[i]] || '';
const fmtPc = (pc) => pc >= 1e9 ? (pc / 1e9).toFixed(pc >= 1e10 ? 0 : 1) + ' Gpc' : pc >= 1e6 ? (pc / 1e6).toFixed(pc >= 1e7 ? 0 : 1) + ' Mpc' : pc >= 1e3 ? (pc / 1e3).toFixed(pc >= 1e4 ? 0 : 1) + ' kpc' : Math.round(pc) + ' pc';
const METHOD_WORDS = { gaia_parallax: 'Gaia DR3 parallax', rr_lyrae_candle: 'RR Lyrae standard candle', cloud_member: 'cloud membership', tns_redshift: 'TNS spectroscopic redshift', host_galaxy: 'host-galaxy distance (Mangrove)', photo_z: 'host photometric redshift (Legacy DR8)', sdss_specz: 'SDSS DR16 spectroscopic redshift' };
const DDF = [['COSMOS', 150.11, 2.18], ['XMM-LSS', 35.71, -4.75], ['ECDFS', 53.13, -28.10], ['ELAIS-S1', 9.45, -44.03], ['EDFS', 58.90, -49.32], ['', 63.60, -47.60]];

const st = {
  t: Math.min(T1, Math.max(T0, Ob.t1.reduce((a, b) => Math.max(a, b), -1e9))), playing: false, speed: 2, skip: true,
  secPerDay: 2, showAll: false, selT: -1, sel: -1, selNu: -1, nuOn: true, nuWd: true, hover: -1, groupsOn: new Set(GROUPS.map((_, i) => i)), pred: null, preset: 'all', lcMode: 'flux', tour: null,
};
const inView = GROUPS.map(() => 0), inAll = GROUPS.map(() => 0);
function applyFilter() {
  inView.fill(0); inAll.fill(0);
  for (let i = 0; i < N; i++) {
    const kept = !st.pred || st.pred(i);
    inAll[grp[i]]++;
    if (kept) inView[grp[i]]++;
    vis[i] = kept && st.groupsOn.has(grp[i]) ? 1 : 0;
  }
  emberN = -1; ladderKey = stageLad.key = ''; hrKey = '';
  syncLayers();
}

let built = false, entered = false, themeStale = false;
let skyS, ladS, ribS, hrS, cardPlots = [];
let emberN = -1, emberCv = null, ladderKey = '', ladderCv = null, hrKey = '', hrCv = null, ribKey = '', ribCv = null;
let skyStatic = null, skyKey = '', lantern = null;
const perf = K.perf;
const sprites = [];

function buildDom() {
  const root = $('#starsRoot');
  root.innerHTML = sceneHtml('stars', {
    qid: 'h-sky', stageCls: 's-sky', pillId: 'skyTools',
    question: 'Where in the sky does something change?',
    canvas: `<canvas id="sky" tabindex="0" aria-label="${PROJ_LABEL.sky}"></canvas><div class="proj-switch seg" id="projSwitch" role="radiogroup" aria-label="Show the same objects on the sky, by distance or on the HR diagram (D)">${PROJS.map((k) => `<button type="button" role="radio" data-proj="${k}" aria-checked="${k === 'sky'}" tabindex="${k === 'sky' ? 0 : -1}">${PROJ_WORDS[k]}</button>`).join('')}</div>`,
    layers: {
      groups: LAYER_GROUPS.map(([name, ids]) => ({
        name,
        items: ids.map((id) => (id === 'nu'
          ? { id: 'nu', name: 'Neutrinos', icon: 'nu', color: '--nu', prov: 'nightly', src: 'IceCube alerts' }
          : { id: 'g' + id, name: GROUPS[id].short || GROUPS[id].label, icon: GROUPS[id].icon, color: GROUPS[id].swatch || GROUPS[id].tok, prov: 'nightly', src: '' })),
      })),
      zoom: [{ label: 'Zoom the sky', buttons: ZOOM_BUTTONS('zoom', 'zoomReset') }],
    },
    views: {
      nav: 'sPresets', label: 'Guided views of the stars sample', first: 'Everything',
      extra: [['Tools', '<div class="sky-tools"><button class="btn" type="button" id="dropBtn">Drop to distance</button><button type="button" class="chip k" id="sNuWd" hidden></button><label class="speed"><span>Pulses</span><select id="sPulse" aria-label="Pulse time scale"><option value="0">off</option><option value="0.5">1 day = 0.5 s</option><option value="1">1 day = 1 s</option><option value="2" selected>1 day = 2 s</option><option value="5">1 day = 5 s</option><option value="20">1 day = 20 s</option></select></label><p class="note pulsecap" id="sPulseCap"></p></div>']],
    },
    stories: true,
    dockCls: 'track-dock',
    dock: dockHtml({ play: 'sPlay', date: 'sDate', track: 'ribbon', speed: 'sSpeed', label: 'Season ribbon and time scrubber: alerts per night by filter. Left and right arrows step a night, Shift a week.' }),
    info: {
      cap: 'Gaia’s Milky Way in Galactic coordinates, centre in the middle. Bright: the most unusual objects tonight; the soft haze is everyone else. Sparks: a night on which an object changed.',
      about: '<p>Embers stay where something has changed so far. Clusters are deep drilling fields, where Rubin returns night after night. In this first season the sample’s alerts come mostly from high Galactic latitudes, looking out of the Milky Way: its stars are halo stars, and the plane and the Magellanic Clouds have almost no alerts here. The soft gold disc is the sky more than 30° above Cerro Pachón at local midnight (computed, not data); north of the gold dec +30° line Rubin cannot see. Gaps with no data are skipped while playing.</p><p>The time track under the map is the season ribbon: every night Fink has statistics for, all alerts that night (log scale), coloured by filter; dots below are this sample’s alerts per night. Hatched: no data. Click or drag it to move in time; ← → step a night, Shift a week.</p> <p>Blue reticles are IceCube neutrino alerts: single high-energy tracks seen by a cubic kilometre of instrumented ice at the South Pole, each with IceCube’s own estimate of the chance that it came from space rather than from our atmosphere, and a 90% region drawn at true size. IceCube describes its Gold stream as about 50% astrophysical on average and Bronze as about 30%, but single alerts range widely, so each card shows the alert’s own number. Most alerts end with no counterpart. Updated nightly; there is no live feed.</p>',
      key: 'sBandLegend',
      honest: 'A sample of about 4,800 objects from Rubin’s alerts, not the survey. Labels are catalogue crossmatches (VSX, SIMBAD, TNS) and Fink tags, and can be wrong.',
    },
    instruments: [
      { label: 'Distances', cls: 's-ladder', html: '<h3 id="h-lad">How far away are the things that change?</h3><p class="cap">Each object at its own distance, on a log scale from 1 parsec to 10 billion. Filled dot: measured directly (Gaia parallax, spectroscopic redshift). Open ring: indirect (RR Lyrae standard candle, host galaxy). Dotted ring: weak (photometric redshift). Flaring and eclipsing stars sit within a few kpc, RR Lyrae 10–100 kpc out in the halo, supernovae hundreds of Mpc to Gpc away. Three in four objects cannot be placed and wait in the hatched pile.</p><canvas id="ladder" aria-label="Distance ladder"></canvas>' },
      { label: 'Census', cls: 's-census', html: '<h3 id="h-cen">What is in this sample?</h3><p class="cap">Objects per family (square-root bar length, number at the end). The three thin lines under each bar: how many have a light curve, a distance, a Gaia period. Click a family to show only it.</p><div class="census" id="census"></div><p class="note">How these were chosen: up to about 200 recent alerts per catalogue class and up to 150 per half-month per Fink tag. Proportions reflect that choice, not the sky. Labels are catalogue crossmatches (VSX, SIMBAD, TNS) and Fink tags, and can be wrong.</p>' },
      { label: 'HR diagram', cls: 's-hr', html: '<h3 id="h-hrd">What kind of star is it?</h3><p class="cap">Background: 1.34 million Gaia DR3 stars within 200 pc, each cell tinted with the stars’ own BP − RP colour and lit by how many stars it holds (log scale, lightly smoothed). Top and right axes are approximate: temperature from a dwarf colour–temperature relation, luminosity in the G band without bolometric correction. Gold band: the instability strip, where RR Lyrae, Cepheids and δ Scuti stars pulsate. On top: the sample’s stars with a Gaia parallax better than 5σ, shaped by family. Flare stars sit at the cool bottom of the main sequence, white-dwarf binaries below it; RR Lyrae are too far for good parallaxes, so only one appears. Scroll or pinch to zoom, drag to pan.</p><div class="map-wrap"><canvas id="hr" tabindex="0" aria-label="Hertzsprung-Russell diagram. Plus and minus zoom, 0 resets."></canvas>' + HR_ZOOM + '</div><div class="legend" id="hrLegend"></div>' },
      { label: 'Season', cls: 's-ribbon', html: '<h3 id="h-rib">When was Rubin watching?</h3><p class="cap">The season ribbon is the time track under the map. Every night Fink has statistics for: all alerts that night (log scale), coloured by filter. Dots below: this sample’s alerts per night, to show how sparse the sample is. Hatched: no data. Click or drag to move in time; ← → step a night, Shift for a week.</p><p class="note" id="sSeason"></p>' },
    ],
    card: { id: 'sCard', hid: 'h-scard', body: 'sCardBody', title: 'Rubin alerts' },
  });
  wireScene('stars', root);
}

function makeSprites() {
  sprites.length = 0;
  for (const col of gcol) {
    const work = document.createElement('canvas'); work.width = work.height = 64;
    const g = work.getContext('2d', { willReadFrequently: true }), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,250,235,1)'); gr.addColorStop(0.2, col); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.globalAlpha = 1; g.fillRect(0, 0, 64, 64);
    const g2 = g.getImageData(0, 0, 64, 64);
    for (let i = 0; i < g2.data.length; i += 4) { const d = Math.hypot((i / 4) % 64 - 31.5, Math.floor(i / 256) - 31.5) / 32; if (d > 0.2) g2.data[i + 3] = Math.round(g2.data[i + 3] * Math.max(0, 1 - (d - 0.2) / 0.8) * 0.6 + 0); }
    g.putImageData(g2, 0, 0);
    const c = document.createElement('canvas'); c.width = c.height = 64;
    c.getContext('2d').drawImage(work, 0, 0);
    sprites.push(c);
  }
}

const view = { k: 1, px: 0, py: 0 };
const KMAX = 40;
const phoneQ = matchMedia('(max-width: 699.98px)');
const shortQ = matchMedia('(min-width: 700px) and (max-height: 520px)');
const HUD_BAND = 96, FOOT_BAND = 48, LAYER_STRIP = 52, HUD_ROW = 46, CAPTION_BAND = 28, BANDED_MIN_H = 480, SHORT_EDGE = 4;
const CAPTION_PROBE = ['8,888 sample alerts in the last 4 nights', '88,888 objects seen so far'];
function shortRects(s) {
  const key = `${s.w}x${s.h}`;
  if (s.__shortKey === key) return s.__short;
  const wrap = s.cv.parentElement, cr = s.cv.getBoundingClientRect(), shown = (e) => !!e && e.getClientRects().length > 0;
  let top = 0;
  for (const e of wrap.querySelectorAll('.hud-l, .hud-r')) {
    if (!shown(e)) continue;
    const b = e.getBoundingClientRect();
    if (b.bottom > cr.top && b.top < cr.top + 80) top = Math.max(top, b.bottom - cr.top);
  }
  const tools = wrap.querySelector(':scope > .ltools'), bar = tools && tools.querySelector('.lbar'), head = bar && bar.querySelector('.lhead'), lic = head && head.querySelector('.lic');
  const zoom = tools && tools.querySelector('.lzoom'), sw = wrap.querySelector(':scope > .proj-switch');
  let headBox = null, zoomW = 0;
  if (shown(tools) && shown(lic)) {
    const tb = tools.getBoundingClientRect(), pad = bar.offsetWidth - head.offsetWidth, right = tb.right - cr.left, y = tb.top - cr.top;
    headBox = [right - lic.offsetWidth - pad, y, right, y + Math.max(lic.offsetHeight + pad, shown(zoom) ? zoom.offsetHeight : 0)];
    const reset = zoom && zoom.querySelector('#zoomReset'), resetW = shown(reset) ? reset.offsetWidth + (parseFloat(getComputedStyle(zoom).columnGap) || 0) : 0;
    if (shown(zoom)) zoomW = zoom.offsetWidth - resetW + (parseFloat(getComputedStyle(tools).columnGap) || 0);
  }
  const pb = shown(sw) ? sw.getBoundingClientRect() : null;
  const rects = { top, head: headBox, tools: headBox && [headBox[0] - zoomW, headBox[1], headBox[2], headBox[3]], swRight: pb && pb.bottom > cr.bottom - 90 ? pb.right - cr.left : 0 };
  if (!zoom || shown(zoom)) { s.__short = rects; s.__shortKey = key; }
  return rects;
}
function shortFrame(s) {
  const r = shortRects(s), E = SHORT_EDGE, y0 = r.top + E, y1 = s.h - E, t = r.tools;
  const fit = (x0, ya, x1, yb) => ({ sc: Math.max(1, Math.min((x1 - x0) / (4 * Math.SQRT2), (yb - ya) / (2 * Math.SQRT2))), cx: (x0 + x1) / 2, cy: (ya + yb) / 2 });
  if (!t || t[1] >= y1 || t[3] <= y0) return fit(E, y0, s.w - E, y1);
  const beside = fit(E, y0, t[0] - E, y1), below = fit(E, Math.max(y0, t[3] + E), s.w - E, y1);
  return beside.sc >= below.sc ? beside : below;
}
function captionSlot(s) {
  if (s.w < 600) return null;
  if (!shortQ.matches || s.cv.id !== 'sky') return { x: 16, y: s.h - 12, align: 'left', stacked: false, w: 0 };
  const r = shortRects(s), b = baseFrame(s), g = s.ctx, x = s.w - 12, y = s.h - (tonightOn() ? 28 : 12);
  g.font = K.font('micro');
  const w = Math.max(...CAPTION_PROBE.map((l) => g.measureText(l).width));
  if (x - w < Math.max(b.cx + b.sc * 2 * Math.SQRT2, r.swRight) + 8 || (r.tools && y - 26 < r.tools[3] + 4)) return null;
  return { x, y, align: 'right', stacked: true, w };
}
function baseFrame(s) {
  if (shortQ.matches && s.cv.id === 'sky') return shortFrame(s);
  if (phoneQ.matches || s.cv.id !== 'sky') {
    const sc = Math.min(s.w / (4 * Math.SQRT2), s.h / (2 * Math.SQRT2)) * 0.97, half = sc * Math.SQRT2, slack = s.h - 2 * half;
    const top = phoneQ.matches ? Math.max(slack / 2, Math.min(HUD_BAND, slack - FOOT_BAND)) : slack / 2;
    return { sc, cx: s.w / 2, cy: top + half };
  }
  const roomW = Math.max(40, s.w - LAYER_STRIP), banded = s.h >= BANDED_MIN_H;
  const roomH = banded ? s.h - HUD_ROW - CAPTION_BAND : s.h * 0.97;
  const sc = Math.min(roomW * 0.97 / (4 * Math.SQRT2), roomH / (2 * Math.SQRT2));
  return { sc, cx: roomW / 2, cy: banded ? HUD_ROW + roomH / 2 : s.h / 2 };
}
function skyFrame(s, v = view) {
  const b = baseFrame(s), w2 = s.w / 2, h2 = s.h / 2;
  const T = (x, y) => [(x - w2) * v.k + w2 + v.px, (y - h2) * v.k + h2 + v.py];
  return {
    sc: b.sc * v.k, k: v.k, cx: b.cx, cy: b.cy,
    X: (u) => (b.cx + u * b.sc - w2) * v.k + w2 + v.px,
    Y: (w) => (b.cy - w * b.sc - h2) * v.k + h2 + v.py,
    T,
    inv: (x, y) => { const mx = (x - w2 - v.px) / v.k + w2, my = (y - h2 - v.py) / v.k + h2; return [(mx - b.cx) / b.sc, (b.cy - my) / b.sc]; },
  };
}
function polyLB(g, f, pts, seam = 0.5) {
  let prev = null;
  g.beginPath();
  for (const [l, b] of pts) {
    const [u, v] = hammer(l, b), x = f.X(u), y = f.Y(v);
    if (!prev || Math.abs(x - prev[0]) > f.sc * 2 * seam) g.moveTo(x, y); else g.lineTo(x, y);
    prev = [x, y];
  }
}
function eqLine(dec) { const pts = []; for (let ra = 0; ra <= 360; ra += 1) pts.push(eq2gal(ra, dec)); return pts; }
function eclLine() {
  const e = 23.4393 * DEG, pts = [];
  for (let lam = 0; lam <= 360; lam += 1) {
    const L = lam * DEG, ra = Math.atan2(Math.sin(L) * Math.cos(e), Math.cos(L)) / DEG, dec = Math.asin(Math.sin(e) * Math.sin(L)) / DEG;
    pts.push(eq2gal((ra + 360) % 360, dec));
  }
  return pts;
}
function smallCircleEq(ra0, dec0, r, n = 128) {
  const pts = [], a0 = ra0 * DEG, d0 = dec0 * DEG, rr = r * DEG;
  for (let k = 0; k <= n; k++) {
    const az = k / n * 2 * Math.PI;
    const dec = Math.asin(Math.sin(d0) * Math.cos(rr) + Math.cos(d0) * Math.sin(rr) * Math.cos(az));
    const ra = a0 + Math.atan2(Math.sin(az) * Math.sin(rr) * Math.cos(d0), Math.cos(rr) - Math.sin(d0) * Math.sin(dec));
    pts.push(eq2gal(((ra / DEG) % 360 + 360) % 360, dec / DEG));
  }
  return pts;
}
function invHammer(u, v) {
  const q = 1 - (u / 4) ** 2 - (v / 2) ** 2;
  if (q < 0.5) return null;
  const z = Math.sqrt(q);
  const lam = 2 * Math.atan2(z * u, 2 * (2 * z * z - 1)), phi = Math.asin(clamp(z * v, -1, 1));
  let l = -lam / DEG; if (l < 0) l += 360;
  return [l, phi / DEG];
}
function mwAt(l, b) {
  const x = l * 2 - 0.5, y = (b + 90) * 2 - 0.5;
  const x0 = Math.floor(x), y0 = Math.max(0, Math.min(358, Math.floor(y))), fx = x - x0, fy = clamp(y - y0, 0, 1);
  const a = (xx, yy) => mwD[yy * 720 + ((xx % 720) + 720) % 720];
  return (a(x0, y0) * (1 - fx) + a(x0 + 1, y0) * fx) * (1 - fy) + (a(x0, y0 + 1) * (1 - fx) + a(x0 + 1, y0 + 1) * fx) * fy;
}
let mwF = null, mwLoading = null, mwFailed = false;
const MWW = 1440, MWH = 720;
function mwFineAt(l, b) {
  const x = l * 4 - 0.5, y = (90 - b) * 4 - 0.5;
  const x0 = Math.floor(x), y0 = clamp(Math.floor(y), 0, MWH - 2), fx = x - x0, fy = clamp(y - y0, 0, 1);
  const a = (xx, yy) => mwF[yy * MWW + ((xx % MWW) + MWW) % MWW];
  return (a(x0, y0) * (1 - fx) + a(x0 + 1, y0) * fx) * (1 - fy) + (a(x0, y0 + 1) * (1 - fx) + a(x0 + 1, y0 + 1) * fx) * fy;
}
function loadMilkyWay() {
  if (mwLoading) return mwLoading;
  mwLoading = new Promise((res) => {
    const im = new Image();
    im.onload = async () => {
      try { await im.decode(); } catch {}
      const c = document.createElement('canvas'); c.width = MWW; c.height = MWH;
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
      const px = x.getImageData(0, 0, MWW, MWH).data, out = new Uint8Array(MWW * MWH);
      for (let i = 0; i < out.length; i++) out[i] = px[i * 4];
      mwF = out; skyKey = ''; if (entered) drawSky(skyS); res(true);
    };
    im.onerror = () => { mwFailed = true; skyKey = ''; if (entered) drawSky(skyS); res(false); };
    im.src = 'data/milkyway.png';
  });
  return mwLoading;
}
const washLuts = {};
function washLut(dark) {
  const key = (dark ? 'd' : 'l') + (mwF ? 'f' : 'c');
  if (washLuts[key]) return washLuts[key];
  const lut = new Uint8ClampedArray(1024);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    let r, g, b, a;
    if (!mwF) {
      [r, g, b] = dark ? [236 * 0.6 + 240 * 0.4, 230 * 0.6 + 191 * 0.4, 214 * 0.6 + 79 * 0.4] : [60, 62, 70];
      a = 255 * 0.55 * (dark ? 1 : 0.8) * Math.pow(v, 1.6);
    } else if (dark) {
      const t = clamp((v - 0.45) / 0.55, 0, 1), m1 = clamp(t / 0.6, 0, 1), m2 = clamp((t - 0.6) / 0.4, 0, 1);
      r = 165 + (238 - 165) * m1 + (255 - 238) * m2; g = 104 + (190 - 104) * m1 + (238 - 190) * m2; b = 48 + (102 - 48) * m1 + (205 - 102) * m2;
      a = 255 * 0.8 * Math.pow(clamp((v - 0.34) / 0.66, 0, 1), 1.8);
    } else {
      [r, g, b] = [58, 60, 68];
      a = 255 * 0.62 * Math.pow(clamp((v - 0.28) / 0.72, 0, 1), 1.7);
    }
    lut[i * 4] = r; lut[i * 4 + 1] = g; lut[i * 4 + 2] = b; lut[i * 4 + 3] = a;
  }
  washLuts[key] = lut;
  return lut;
}
const GALT = [0, 1, 2].map((c) => GAL.map((r) => r[c]));
function galToEqVec(l, b) {
  const L = l * DEG, B = b * DEG, g = [Math.cos(B) * Math.cos(L), Math.cos(B) * Math.sin(L), Math.sin(B)];
  return GALT.map((r) => r[0] * g[0] + r[1] * g[1] + r[2] * g[2]);
}
const LSTEP = 4;
const BLOOM = { scale: 4, blur: 3, alpha: 0.15 };
function bloomOf(src) {
  const w = Math.max(2, Math.round(src.width / BLOOM.scale)), h = Math.max(2, Math.round(src.height / BLOOM.scale));
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.imageSmoothingEnabled = true;
  if ('filter' in g) { g.filter = `blur(${BLOOM.blur}px)`; g.drawImage(src, 0, 0, w, h); g.filter = 'none'; return cv; }
  const tiny = document.createElement('canvas'); tiny.width = Math.max(2, w >> 2); tiny.height = Math.max(2, h >> 2);
  tiny.getContext('2d').drawImage(src, 0, 0, tiny.width, tiny.height);
  g.drawImage(tiny, 0, 0, w, h);
  return cv;
}
let lanGrid = null, lanCv = null, staticView = null, skyFade = null, fadeRaf = 0, skyLabels = null, skyBoxes = [], capBoxes = [], ribBoxes = [];
function hudSafe(s) {
  const cr = s.cv.getBoundingClientRect();
  if (!cr.width) return [];
  const wrap = s.cv.parentElement, phone = phoneQ.matches;
  const safe = [...wrap.querySelectorAll('.hud .btn, .hud .pill-host > *, .proj-switch, .lzoom')].filter((e) => e.getClientRects().length).map((e) => {
    const b = e.getBoundingClientRect();
    return [b.left - cr.left - 4, b.top - cr.top - 4, b.right - cr.left + 4, b.bottom - cr.top + 4];
  });
  const tools = phone ? null : wrap.querySelector('.ltools');
  if (tools && tools.getClientRects().length) { const b = tools.getBoundingClientRect(); safe.push([s.w - LAYER_STRIP, b.top - cr.top - 4, s.w, b.bottom - cr.top + 4]); }
  const slot = captionSlot(s);
  if (slot && slot.stacked) safe.push([slot.x - slot.w - 4, slot.y - 28, slot.x + 4, slot.y + 6]);
  return safe;
}
let skyJob = null;
function buildSkyStatic(s) {
  const key = [s.w, s.h, s.dpr, C().dark, view.k.toFixed(4), view.px.toFixed(1), view.py.toFixed(1), mwF ? 1 : 0].join('|');
  if (key === skyKey && skyStatic) return;
  if (skyJob && skyJob.key === key) return;
  skyJob = { key, washed: !!mwF || mwFailed, steps: skyStaticSteps(s, key) };
  runSkyJob(skyJob);
}
function runSkyJob(job) {
  const t0 = performance.now();
  for (;;) {
    if (skyJob !== job) return;
    if (job.steps.next().done) { skyJob = null; if (entered && !st.playing) drawSky(skyS); if (job.washed) requestAnimationFrame(() => { if (entered) floorDrawn('stars'); }); return; }
    if (performance.now() - t0 > 8) { setTimeout(() => runSkyJob(job), 0); return; }
  }
}
function* skyStaticSteps(s, key) {
  const atView = { ...view };
  const cv = document.createElement('canvas');
  cv.width = Math.round(s.w * s.dpr); cv.height = Math.round(s.h * s.dpr);
  const g = cv.getContext('2d');
  g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
  const f = skyFrame(s, atView), dark = C().dark, k = view.k;
  const res = k > 2 ? Math.min(2, s.dpr) : 1;
  const W = Math.max(1, Math.round(s.w * res)), H = Math.max(1, Math.round(s.h * res));
  const wash = document.createElement('canvas'); wash.width = W; wash.height = H;
  const wg = wash.getContext('2d'), img = wg.createImageData(W, H), d = img.data;
  const lut = washLut(dark);
  const tw = clamp((k - 6) / 4, 0, 1), tl = tw > 0 ? visibleTiles(s, f) : [];
  const washing = !!mwF || mwFailed;
  let grainy = false;
  for (let y = 0; washing && y < H; y++) {
    if (y % 6 === 5) yield;
    for (let x = 0; x < W; x++) {
      const [u, v] = f.inv((x + 0.5) / res, (y + 0.5) / res);
      const lb2 = invHammer(u, v);
      if (!lb2) continue;
      let val = mwF ? mwFineAt(lb2[0], lb2[1]) : mwAt(lb2[0], lb2[1]);
      for (const t of tl) {
        const tv = tileAt(t, lb2[0], lb2[1]);
        if (tv < 0) continue;
        const wgt = tw * tv.w;
        val = val * (1 - wgt) + tv.v * wgt;
        if (t.grainy) grainy = true;
      }
      if (!val) continue;
      const p = (y * W + x) * 4;
      const q = Math.min(255, Math.round(val)) * 4;
      d[p] = lut[q]; d[p + 1] = lut[q + 1]; d[p + 2] = lut[q + 2]; d[p + 3] = lut[q + 3];
    }
  }
  yield;
  wg.putImageData(img, 0, 0);
  g.imageSmoothingEnabled = true;
  if (grainy) g.filter = 'blur(1px)';
  g.drawImage(wash, 0, 0, s.w, s.h);
  g.filter = 'none';
  if (dark && mwF) {
    const sm = document.createElement('canvas'); sm.width = Math.max(2, Math.round(s.w / 10)); sm.height = Math.max(2, Math.round(s.h / 10));
    const sg = sm.getContext('2d'); sg.imageSmoothingEnabled = true; sg.drawImage(wash, 0, 0, sm.width, sm.height);
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.4; g.drawImage(sm, 0, 0, s.w, s.h);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }
  yield;
  if (mwF && dark) {
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = BLOOM.alpha;
    g.drawImage(bloomOf(wash), 0, 0, s.w, s.h);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }
  yield;
  const LW = Math.ceil(s.w / LSTEP), LH = Math.ceil(s.h / LSTEP), vec = new Float32Array(LW * LH * 3).fill(NaN);
  for (let y = 0; y < LH; y++) for (let x = 0; x < LW; x++) {
    if (!x && y % 24 === 23) yield;
    const [u, v] = f.inv((x + 0.5) * LSTEP, (y + 0.5) * LSTEP), lb2 = invHammer(u, v);
    if (!lb2) continue;
    const e = galToEqVec(lb2[0], lb2[1]), p = (y * LW + x) * 3;
    vec[p] = e[0]; vec[p + 1] = e[1]; vec[p + 2] = e[2];
  }
  const nextLanGrid = { LW, LH, vec }, nextLanCv = document.createElement('canvas'); nextLanCv.width = LW; nextLanCv.height = LH;
  yield;
  const gold = C().gold;
  polyLB(g, f, (() => { const p = []; for (let b = -90; b <= 90; b += 1) p.push([180.001, b]); for (let b = 90; b >= -90; b -= 1) p.push([179.999, b]); return p; })(), 2);
  g.strokeStyle = C().goldSoft; g.lineWidth = 1.2; g.stroke();
  const fine = k >= 2.5;
  const grid = fine ? fineGrid() : smoothGrid();
  const levels = fine ? [[120, 0.12], [140, 0.16], [160, 0.2], [180, 0.26], [200, 0.32], [220, 0.4]] : [[150, 0.15], [175, 0.25], [200, 0.35]];
  g.lineWidth = 1;
  for (const [lev, a] of levels) { yield; contour(g, f, grid, lev, s); g.strokeStyle = gold; g.globalAlpha = a * (mwF ? 0.45 : 1); g.stroke(); }
  yield;
  g.globalAlpha = 1;
  const BS = S.brightStars, rk = Math.min(3, Math.sqrt(k));
  for (let i = 0; i < BS.l.length; i++) {
    const [u, v] = hammer(BS.l[i], BS.b[i]), x = f.X(u), y = f.Y(v);
    if (x < -4 || y < -4 || x > s.w + 4 || y > s.h + 4) continue;
    const r = clamp(1.8 - (BS.G[i] + 1) * 0.2, 0.4, 1.8) * rk, c = BS.bpRp[i];
    g.fillStyle = !dark ? 'rgba(40,42,50,0.4)' : c === null ? 'rgba(236,230,214,0.45)' : c < 0.3 ? 'rgba(190,210,255,0.5)' : c > 1.5 ? 'rgba(255,200,140,0.5)' : 'rgba(236,230,214,0.45)';
    g.beginPath(); g.arc(x, y, r, 0, 6.283); g.fill();
  }
  const bStep = k < 2.5 ? 30 : k < 6 ? 10 : k < 15 ? 5 : 2, lStep = k < 2.5 ? 60 : k < 6 ? 15 : k < 15 ? 5 : 2;
  g.strokeStyle = C().line; g.lineWidth = 0.8; g.globalAlpha = 0.5;
  const db = Math.max(0.25, Math.min(2, 2 / k));
  for (let b0 = -90 + bStep; b0 < 90; b0 += bStep) { const p = []; for (let l = -179.9; l <= 179.9; l += db) p.push([(l + 360) % 360, b0]); polyLB(g, f, p); g.stroke(); }
  for (let l0 = 0; l0 < 360; l0 += lStep) { if (l0 === 180) continue; const p = []; for (let b = -90; b <= 90; b += db) p.push([l0, b]); polyLB(g, f, p); g.stroke(); }
  g.globalAlpha = 1;
  yield;
  const lcv = document.createElement('canvas');
  lcv.width = cv.width; lcv.height = cv.height;
  const lg = lcv.getContext('2d');
  lg.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
  const placed = [], avoid = hudSafe(s), gridBoxes = [];
  const clear = (b) => !avoid.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]);
  const gridLabel = (str, x, y) => {
    lg.font = K.font(10.5);
    const b = [x - 1, y - 10, x + lg.measureText(str).width + 1, y + 3];
    if (!clear(b)) return;
    gridBoxes.push(b);
    text(lg, str, x, y, { size: 10.5, color: C().ink3, halo: true });
  };
  const edgePoint = (pts, score, ok) => {
    let best = null, bs = Infinity;
    for (const [l, b] of pts) { const [u, v] = hammer(l, b), x = f.X(u), y = f.Y(v); if (ok(x, y) && score(x, y) < bs) { bs = score(x, y); best = [x, y]; } }
    return best;
  };
  for (let b0 = -90 + bStep; b0 < 90; b0 += bStep) {
    const pts = []; for (let l = -179.9; l <= 179.9; l += db) pts.push([(l + 360) % 360, b0]);
    const p = edgePoint(pts, (x) => x, (x, y) => x > 6 && x < s.w - 40 && y > 34 && y < s.h - 48);
    if (p) gridLabel((b0 > 0 ? '+' : b0 < 0 ? '−' : '') + Math.abs(b0) + '°', p[0] + 5, p[1] - 3);
  }
  if (k >= 2.5) for (let l0 = 0; l0 < 360; l0 += lStep) {
    const pts = []; for (let b = -90; b <= 90; b += db) pts.push([l0 === 180 ? 179.9 : l0, b]);
    const p = edgePoint(pts, (x, y) => -y, (x, y) => x > 40 && x < s.w - 40 && y > 12 && y < s.h - 48);
    if (p) gridLabel(`l ${l0}°`, p[0] + 3, p[1] - 4);
  }
  g.setLineDash([3, 5]); g.strokeStyle = C().ink3; g.lineWidth = 1; polyLB(g, f, eqLine(0)); g.stroke();
  g.strokeStyle = gold; g.lineWidth = 1.3; polyLB(g, f, eqLine(30)); g.stroke();
  g.setLineDash([1, 4]); g.strokeStyle = C().ink2; polyLB(g, f, eclLine()); g.stroke(); g.setLineDash([]);
  const vis2 = (x, y) => x > -50 && x < s.w + 50 && y > -20 && y < s.h + 20;
  const sz = s.w < 600 ? 14 : 18;
  g.strokeStyle = C().ink; g.lineWidth = 1;
  DDF.forEach(([nm, ra, dec], i) => {
    polyLB(g, f, smallCircleEq(ra, dec, 1.75, 96)); g.closePath(); g.stroke();
    const [u, v] = hammer(...eq2gal(ra, dec)), x = f.X(u), y = f.Y(v), off = 1.75 * f.sc / 57 + 6;
    if (nm && vis2(x, y)) skyLabel(lg, nm, x + (i % 2 ? -off : off), y + (i % 2 ? off + 8 : -off), { size: sz - 2, color: C().ink, align: i % 2 ? 'right' : 'left' }, placed, [...avoid, ...gridBoxes]);
  });
  const noteY = phoneQ.matches ? 18 : HUD_ROW + 12;
  if (s.w >= 600) text(lg, k > 1.01 ? `zoom ×${k.toFixed(k < 10 ? 1 : 0)} · Gaia density cells are 0.5° wide${k > 12 ? ', so the wash is smooth but not sharper than that' : ''}` : '', 12, noteY, { size: 11, color: C().ink3, halo: true });
  if (TILES && k >= 1) namedStarLabels(lg, f, s, k);
  if (tl.length && tw > 0 && s.w >= 600) {
    const t = tl[0], cell = t.step;
    text(lg, `fine Gaia tile: ${t.name}, ${cell}° cells, ${fmtN(Math.round(t.countMin / cell / cell))}–${fmtN(Math.round(t.countMax / cell / cell))} stars per deg²${t.grainy ? ' (grain is real counting noise, drawn softened)' : ''}`, 12, noteY + 16, { size: 11, color: C().ink3, halo: true });
  }
  lanGrid = nextLanGrid; lanCv = nextLanCv;
  if (hooks.staticOverlay) hooks.staticOverlay(g, s, f);
  if (!K.reduceMotion) skyFade = { cv: skyStatic, lab: skyLabels, view: staticView, t0: performance.now() };
  staticView = atView;
  skyStatic = cv;
  skyLabels = lcv;
  skyBoxes = [...placed, ...gridBoxes];
  skyKey = key;
}
let TILES = null, tilesLoading = null;
function loadTiles() {
  if (TILES || tilesLoading) return tilesLoading || Promise.resolve();
  tilesLoading = K.loadJson('data/stars-tiles.json').then(prepTiles, () => null);
  return tilesLoading;
}
function prepTiles(T) {
  if (!T) return;
  for (const t of T.tiles) {
    t.d = decode(t.density);
    [t.lc, t.bc] = eq2gal(t.raCenter, t.decCenter);
    t.cosR = Math.cos(t.radiusDeg * DEG); t.cosRin = Math.cos((t.radiusDeg - 0.3) * DEG);
    t.sbc = Math.sin(t.bc * DEG); t.cbc = Math.cos(t.bc * DEG);
    t.grainy = t.countMax < 100;
  }
  TILES = T;
  skyKey = '';
  if (entered) drawSky(skyS);
}
function visibleTiles(s, f) {
  if (!TILES) { if (view.k >= 4) loadTiles(); return []; }
  const out = [];
  for (const t of TILES.tiles) {
    const [u, v] = hammer(t.lc, t.bc), x = f.X(u), y = f.Y(v), r = t.radiusDeg * f.sc / 57.3;
    if (x + r < 0 || x - r > s.w || y + r < 0 || y - r > s.h) continue;
    const area = Math.min(s.w, 2 * r) * Math.min(s.h, 2 * r);
    if (area < 0.25 * s.w * s.h && r * 2 < Math.min(s.w, s.h) * 0.5) continue;
    out.push(t);
  }
  return out;
}
function tileAt(t, l, b) {
  const L = l * DEG, B = b * DEG;
  const cd = Math.sin(B) * t.sbc + Math.cos(B) * t.cbc * Math.cos(L - t.lc * DEG);
  if (cd < t.cosR) return -1;
  const w = cd >= t.cosRin ? 1 : (cd - t.cosR) / (t.cosRin - t.cosR);
  let lw = l >= 180 ? l - 360 : l;
  let li = Math.floor((lw - t.l0) / t.step);
  if (li < 0) li = Math.floor((lw + 360 - t.l0) / t.step);
  const bi = Math.floor((b - t.b0) / t.step);
  if (li < 0 || li >= t.width || bi < 0 || bi >= t.height) return -1;
  const raw = t.d[bi * t.width + li];
  if (!raw) return { v: 0, w };
  return { v: 40 + raw * 0.84, w };
}
function skyLabel(g, str, x, y, { size = 18, color = C().ink, align = 'center' } = {}, placed, avoid = []) {
  const px = Math.round(size * 0.7);
  g.font = K.font(px, 600);
  const w = g.measureText(str).width, x0 = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
  let dy = null;
  const tries = view.k <= 1.001 && !avoid.length ? [0] : [0, -px - 3, px + 3, -2 * px - 6, 2 * px + 6];
  const near = (b, q, m) => b[0] < q[2] + m && b[2] > q[0] - m && b[1] < q[3] + m && b[3] > q[1] - m;
  for (const d of tries) {
    const b = [x0 - 3, y + d - px, x0 + w + 3, y + d + 4];
    if (b[1] < 0 || b[3] > (g.canvas.height / (g.getTransform().d || 1))) continue;
    if (!placed.some((q) => near(b, q, 4)) && !avoid.some((q) => near(b, q, 0))) { dy = d; placed.push(b); break; }
  }
  if (dy == null) return;
  g.textAlign = align; g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
  g.lineWidth = 5; g.strokeStyle = C().dark ? 'rgba(10, 13, 26, 0.88)' : 'rgba(236, 238, 242, 0.9)';
  g.strokeText(str, x, y + dy);
  g.fillStyle = color; g.fillText(str, x, y + dy);
}
function namedStarLabels(g, f, s, k) {
  const lim = k >= 10 ? 9 : k >= 4 ? 3 : 1.5;
  const placed = [];
  g.font = "500 11px 'IBM Plex Sans', system-ui, sans-serif";
  for (const ns of TILES.namedStars) {
    if (ns.mag > lim) continue;
    const [u, v] = hammer(ns.l, ns.b), x = f.X(u), y = f.Y(v);
    if (x < 4 || y < 12 || x > s.w - 60 || y > s.h - 40) continue;
    const w = g.measureText(ns.name).width, box = [x + 5, y - 10, x + 9 + w, y + 3];
    if (placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1])) continue;
    placed.push(box);
    g.fillStyle = C().ink; g.beginPath(); g.arc(x, y, 1.6, 0, 6.283); g.fill();
    text(g, ns.name, x + 6, y, { size: 11, weight: 500, color: C().ink2, halo: true });
  }
}
const hooks = { overlay: null, staticOverlay: null, skyAlpha: 1, emberAlpha: 1, onStop: null };
let smoothed = null, finer = null;
function smoothGrid() {
  if (smoothed) return smoothed;
  const W = 360, H = 180, out = new Float32Array(W * H);
  for (let bi = 0; bi < H; bi++) for (let li = 0; li < W; li++) {
    let s = 0, n = 0;
    for (let db = -1; db <= 2; db++) for (let dl = -1; dl <= 2; dl++) {
      const b2 = bi * 2 + db, l2 = (li * 2 + dl + 720) % 720;
      if (b2 < 0 || b2 >= 360) continue;
      s += mwD[b2 * 720 + l2]; n++;
    }
    out[bi * W + li] = s / n;
  }
  smoothed = { W, H, v: out, cell: 1 };
  return smoothed;
}
function fineGrid() {
  if (finer) return finer;
  const W = 720, H = 360, out = new Float32Array(W * H);
  for (let bi = 0; bi < H; bi++) for (let li = 0; li < W; li++) {
    let s = 0, n = 0;
    for (let db = -1; db <= 1; db++) for (let dl = -1; dl <= 1; dl++) {
      const b2 = bi + db, l2 = (li + dl + W) % W;
      if (b2 < 0 || b2 >= H) continue;
      s += mwD[b2 * W + l2]; n++;
    }
    out[bi * W + li] = s / n;
  }
  finer = { W, H, v: out, cell: 0.5 };
  return finer;
}
function contour(g, f, m, lev, s) {
  const { W, H, v, cell } = m;
  const P = (li, bi) => { const l = (li + 0.5) * cell, b = (bi + 0.5) * cell - 90; const [u, w] = hammer(((l % 360) + 360) % 360, b); return [f.X(u), f.Y(w)]; };
  g.beginPath();
  const seg = (a, b) => { if (Math.abs(a[0] - b[0]) > f.sc) return; g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); };
  const zoomed = f.k > 1.5;
  for (let bi = 0; bi < H - 1; bi++) for (let li = 0; li < W; li++) {
    const l1 = (li + 1) % W;
    const a = v[bi * W + li], b = v[bi * W + l1], c = v[(bi + 1) * W + l1], d = v[(bi + 1) * W + li];
    const idx = (a > lev ? 1 : 0) | (b > lev ? 2 : 0) | (c > lev ? 4 : 0) | (d > lev ? 8 : 0);
    if (idx === 0 || idx === 15) continue;
    if (zoomed) { const q = P(li, bi); if (q[0] < -40 || q[0] > s.w + 40 || q[1] < -40 || q[1] > s.h + 40) continue; }
    const ip = (p, q, x0, y0, x1, y1) => { const t = (lev - p) / (q - p); return P(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t); };
    const e0 = () => ip(a, b, li, bi, li + 1, bi), e1 = () => ip(b, c, li + 1, bi, li + 1, bi + 1), e2 = () => ip(d, c, li, bi + 1, li + 1, bi + 1), e3 = () => ip(a, d, li, bi, li, bi + 1);
    switch (idx) {
      case 1: case 14: seg(e3(), e0()); break;
      case 2: case 13: seg(e0(), e1()); break;
      case 3: case 12: seg(e3(), e1()); break;
      case 4: case 11: seg(e1(), e2()); break;
      case 5: seg(e3(), e0()); seg(e1(), e2()); break;
      case 6: case 9: seg(e0(), e2()); break;
      case 7: case 8: seg(e3(), e2()); break;
      case 10: seg(e0(), e1()); seg(e2(), e3()); break;
    }
  }
}

function zenith(t) {
  const mjd = t + OFF, d0 = Math.floor(mjd), jd0 = d0 + 2400000.5 + (4 + 43 / 60) / 24;
  const gmst = ((280.46061837 + 360.98564736629 * (jd0 - 2451545.0) + 0.98564736629 * (mjd - d0)) % 360 + 360) % 360;
  return { ra: ((gmst - 70.7494) % 360 + 360) % 360, dec: -30.2446 };
}
const LAN_DEC = -30.2446;
const lan = { ra: null, v: 0, last: 0, raf: 0 };
const wrap180 = (d) => ((d + 540) % 360) - 180;
function drawCaption(g, s, parts) {
  const slot = captionSlot(s);
  capBoxes = [];
  if (!slot) return;
  const lines = slot.stacked ? parts : [parts.join(' · ')];
  lines.forEach((line, k) => {
    const y = slot.y - (lines.length - 1 - k) * 14;
    text(g, line, slot.x, y, { size: 'micro', color: C().ink2, align: slot.align, halo: true });
    const w = g.measureText(line).width, x0 = slot.align === 'right' ? slot.x - w : slot.x;
    capBoxes.push([x0 - 1, y - 10, x0 + w + 1, y + 3, 'caption']);
  });
  g.textAlign = 'left';
}
function siteLabel(g, s) {
  text(g, `Your sky from ${tn.site().label}`, s.w - 10, s.h - 10, { size: 11, weight: 500, color: C().gold, align: 'right', halo: true });
}
function lanAim() { return tonightOn() ? tn.lanternTarget() : { ra: zenith(st.t).ra, dec: LAN_DEC }; }
function stepLantern(now) {
  const aim = lanAim(), target = aim.ra;
  if (lan.dec == null || K.reduceMotion) lan.dec = aim.dec;
  else if (Math.abs(aim.dec - lan.dec) > 0.01) { lan.dec += (aim.dec - lan.dec) * Math.min(1, ((now - lan.last) / 1000 || 0) / 0.4); lan.decMoving = true; } else { lan.dec = aim.dec; lan.decMoving = false; }
  const dt = lan.ra == null ? 0 : clamp((now - lan.last) / 1000, 0, 0.05);
  lan.last = now;
  if (lan.ra == null || K.reduceMotion) { lan.ra = target; lan.v = 0; return true; }
  if (!dt) return false;
  const diff = wrap180(target - lan.ra), ad = Math.abs(diff);
  const rate = st.playing && !st.tween ? st.speed * 0.9856 : 0;
  const vmax = Math.max(15, 1.3 * st.speed * 0.9856, st.playing ? 0 : 0.5 * ad), amax = st.playing ? 40 : 90;
  const vd = clamp(rate + Math.sign(diff) * Math.min(Math.sqrt(2 * amax * ad), 4 * ad), -vmax, vmax);
  lan.v += clamp(vd - lan.v, -amax * dt, amax * dt);
  lan.ra = (lan.ra + lan.v * dt + 360) % 360;
  if (Math.abs(diff) < 0.002 && Math.abs(lan.v) < 0.01 && !lan.decMoving) { lan.ra = target; lan.v = 0; return true; }
  return false;
}
function followLantern() {
  if (lan.raf || st.playing) return;
  const tick = () => { lan.raf = 0; if (st.playing || !entered) return; drawSky(skyS); if (!lan.done && !lan.raf) lan.raf = requestAnimationFrame(tick); };
  lan.raf = requestAnimationFrame(tick);
}
function lanternPts(ra) { return smallCircleEq(ra, lan.dec == null ? LAN_DEC : lan.dec, 60, 160); }
let lanPainted = { ra: null, grid: null, dark: null }, lanCache = null;
function paintLantern(ra) {
  if (!lanGrid || !lanGrid.LW || !lanGrid.LH) return;
  if (lanPainted.ra === ra && lanPainted.dec === lan.dec && lanPainted.grid === lanGrid && lanPainted.dark === C().dark && lanPainted.dim === tonightOn()) return;
  lanPainted = { ra, dec: lan.dec, grid: lanGrid, dark: C().dark, dim: tonightOn() };
  const { LW, LH, vec } = lanGrid, z = { ra, dec: lan.dec == null ? LAN_DEC : lan.dec }, a = z.ra * DEG, dd = z.dec * DEG;
  const zx = Math.cos(dd) * Math.cos(a), zy = Math.cos(dd) * Math.sin(a), zz = Math.sin(dd);
  const lg = lanCv.getContext('2d'), im = lg.createImageData(LW, LH), d = im.data;
  const gc = C().dark ? [240, 191, 79] : [74, 74, 74], c0 = Math.cos(56 * DEG), c1 = Math.cos(62 * DEG), amax = C().dark ? 34 : 26;
  const dim = tonightOn(), pc = dim ? SC.rgbOf(C().paper) : null;
  for (let i = 0, n = LW * LH; i < n; i++) {
    const x = vec[i * 3];
    if (x !== x) continue;
    const dot = x * zx + vec[i * 3 + 1] * zy + vec[i * 3 + 2] * zz;
    const p = i * 4;
    if (dim) {
      const w = dot >= c0 ? 1 : dot <= c1 ? 0 : (dot - c1) / (c0 - c1);
      d[p] = pc[0]; d[p + 1] = pc[1]; d[p + 2] = pc[2]; d[p + 3] = Math.round(255 * 0.35 * (1 - w * w * (3 - 2 * w)));
      continue;
    }
    if (dot <= c1) continue;
    const w = dot >= c0 ? 1 : (dot - c1) / (c0 - c1);
    d[p] = gc[0]; d[p + 1] = gc[1]; d[p + 2] = gc[2]; d[p + 3] = Math.round(amax * w * w * (3 - 2 * w));
  }
  lg.putImageData(im, 0, 0);
}

let settleTimer = 0, gesturing = false;
function viewChanged() {
  gesturing = true; emberN = -1;
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => { gesturing = false; skyKey = ''; drawSky(skyS); }, 180);
  if (!st.playing) drawSky(skyS);
  showReset($('#zoomReset'), view.k > 1.001 || !!view.px || !!view.py);
}
function showReset(btn, on) {
  if (!btn || btn.hidden === !on) return;
  btn.hidden = !on;
  const bar = layerBar('stars'); if (bar) bar.fit();
}
function clampView(s) {
  view.k = clamp(view.k, 1, KMAX);
  const mx = (s.w / 2) * (view.k - 1), my = (s.h / 2) * (view.k - 1);
  view.px = clamp(view.px, -mx, mx); view.py = clamp(view.py, -my, my);
  if (s.w) { const b = baseFrame(s); view.cu = ((s.w / 2 - view.px / view.k) - b.cx) / b.sc; view.cv = (b.cy - (s.h / 2 - view.py / view.k)) / b.sc; }
}
function placeCenter(s, u, v, k) {
  const b = baseFrame(s);
  view.k = clamp(k, 1, KMAX); view.px = -(b.cx + u * b.sc - s.w / 2) * view.k; view.py = -(b.cy - v * b.sc - s.h / 2) * view.k;
  clampView(s);
}
function zoomAt(factor, x, y) {
  const s = skyS, k1 = clamp(view.k * factor, 1, KMAX), fct = k1 / view.k;
  view.px = x - s.w / 2 - (x - s.w / 2 - view.px) * fct;
  view.py = y - s.h / 2 - (y - s.h / 2 - view.py) * fct;
  view.k = k1; clampView(s); viewChanged();
}
function zoomTo(l, b, k) {
  if (!Number.isFinite(l + b + k)) return;
  const s = skyS, bf = baseFrame(s), [u, v] = hammer(l, b);
  const mx = bf.cx + u * bf.sc, my = bf.cy - v * bf.sc;
  view.k = clamp(k, 1, KMAX); view.px = -(mx - s.w / 2) * view.k; view.py = -(my - s.h / 2) * view.k;
  clampView(s); viewChanged();
}
function resetView() { view.k = 1; view.px = 0; view.py = 0; view.cu = 0; view.cv = 0; viewChanged(); }

function drawSky(s) {
  if (!s.w || !s.h || !entered) return;
  if (cardPlots.length && Math.abs(st.t - cardT) > 0.2) { cardT = st.t; cardPlots.forEach((c) => c.draw(c)); }
  if (layerKey !== layerState()) syncLayers();
  if (proj.anim || proj.cur !== 'sky') { drawProjected(s); return; }
  const t0 = performance.now();
  if (!gesturing) buildSkyStatic(s);
  const g = s.ctx, f = skyFrame(s);
  g.clearRect(0, 0, s.w, s.h);
  const place = (sv) => { const r = view.k / sv.k; return [(-s.w / 2 - sv.px) * r + s.w / 2 + view.px, (-s.h / 2 - sv.py) * r + s.h / 2 + view.py, r]; };
  const [dx, dy, r] = place(staticView || view);
  let fa = 1;
  if (skyFade) {
    const p = (performance.now() - skyFade.t0) / 220;
    if (p >= 1 || !skyStatic || (skyFade.cv && skyFade.cv.width !== skyStatic.width)) skyFade = null;
    else {
      fa = p * p * (3 - 2 * p);
      if (skyFade.cv) {
        const [ox, oy, orr] = place(skyFade.view);
        g.globalAlpha = hooks.skyAlpha * (1 - fa);
        g.drawImage(skyFade.cv, ox, oy, s.w * orr, s.h * orr);
      }
      if (!st.playing && !fadeRaf) fadeRaf = requestAnimationFrame(() => { fadeRaf = 0; drawSky(skyS); });
    }
  }
  g.globalAlpha = hooks.skyAlpha * fa;
  if (skyStatic) g.drawImage(skyStatic, dx, dy, s.w * r, s.h * r);
  g.globalAlpha = 1;
  if (s.__w !== s.w || s.__h !== s.h) {
    const b = baseFrame(s);
    for (let i = 0; i < N; i++) { sx[i] = b.cx + pU[i] * b.sc; sy[i] = b.cy - pV[i] * b.sc; }
    if (s.__w && view.k > 1.001 && view.cu != null) { placeCenter(s, view.cu, view.cv, view.k); skyKey = ''; buildSkyStatic(s); }
    s.__w = s.w; s.__h = s.h; emberN = -1;
  }
  const w2 = s.w / 2, h2 = s.h / 2;
  for (let i = 0; i < N; i++) { qx[i] = (sx[i] - w2) * view.k + w2 + view.px; qy[i] = (sy[i] - h2) * view.k + h2 + view.py; }
  lan.done = stepLantern(performance.now());
  if (!lan.done) followLantern();
  paintLantern(lan.ra);
  g.imageSmoothingEnabled = true;
  if (lanGrid && lanCv.width && lanCv.height) g.drawImage(lanCv, dx, dy, lanGrid.LW * LSTEP * r, lanGrid.LH * LSTEP * r);
  if (!lanCache || lanCache.ra !== lan.ra || lanCache.dec !== lan.dec) lanCache = { ra: lan.ra, dec: lan.dec, pts: lanternPts(lan.ra) };
  lantern = lanCache.pts;
  polyLB(g, f, lantern);
  g.strokeStyle = C().gold; g.lineWidth = 1; g.globalAlpha = tonightOn() ? 0.6 : 0.45; g.stroke(); g.globalAlpha = 1;
  const nNow = lb(t0Sorted, st.t + 1e-9);
  const now = performance.now();
  runLod(s);
  let moving = SC.stepWeights(W, now);
  const hk = [s.w, s.h, s.dpr, view.k.toFixed(3), Math.round(view.px), Math.round(view.py), Math.floor(st.t), st.preset, [...st.groupsOn].join(''), C().dark, emberN, lodKey].join('|');
  if (hk !== hazeKey || !hazeCv) {
    const crossfade = s.w >= 600 && hazeCv && hazeKey && hazeKey.split('|').slice(0, 9).join('|') === hk.split('|').slice(0, 9).join('|') && !K.reduceMotion;
    hazeKey = hk;
    if (crossfade) { const t = hazePrev; hazePrev = hazeCv; hazeCv = t; hazeFade = now; } else hazeFade = -1e9;
    const h0 = performance.now(); buildHaze(s); K.pushPerf(perf.haze || (perf.haze = []), performance.now() - h0); emberN = 0;
  }
  const hf = Math.min(1, (now - hazeFade) / DUR.travel);
  if (hf < 1) moving = true;
  if (moving && !st.playing && !weightRaf && !pulseRaf && !inPulse) weightRaf = requestAnimationFrame(() => { weightRaf = 0; drawSky(skyS); });
  if (hf < 1 && hazePrev) { g.globalAlpha = hooks.emberAlpha * wrapAlpha * (1 - hf); g.drawImage(hazePrev, 0, 0, s.w, s.h); }
  g.globalAlpha = hooks.emberAlpha * wrapAlpha * hf;
  g.drawImage(hazeCv, 0, 0, s.w, s.h);
  g.globalAlpha = 1;
  drawStarsOnSky(g, s, Math.min(2, Math.sqrt(view.k)));
  const win = K.reduceMotion ? [Math.floor(st.t), Math.floor(st.t) + 1] : [st.t - 4, st.t];
  const SD = sparkTimes();
  let i0 = lb(SD, win[0]), i1 = lb(SD, win[1] + 1e-9);
  if (i1 - i0 > 1500) i0 = i1 - 1500;
  const dark = C().dark, add = dark && i1 - i0 < 300, sk = Math.min(2, Math.sqrt(view.k));
  const glints = Array.from({ length: GROUPS.length * 4 }, () => []);
  g.globalCompositeOperation = add ? 'lighter' : 'source-over';
  let spriteBudget = s.w < 600 ? 150 : 400;
  for (let k = i1 - 1; k >= i0; k--) {
    const o = AL.o[k];
    if (!vis[o]) continue;
    const x = qx[o], y = qy[o];
    if (x < -20 || y < -20 || x > s.w + 20 || y > s.h + 20) continue;
    const age = st.t - SD[k], a0 = (K.reduceMotion ? 1 : Math.exp(-age / 1.5)) * wrapAlpha;
    const rad = clamp(10 - (AL.m[k] - 16) * 7.5 / 8, 2.5, 10) * sk, wo = W.w[o];
    if (wo < 0.98) { const ga = a0 * 0.35 * (1 - wo); if (ga > 0.02) glints[grp[o] * 4 + Math.min(3, Math.floor(ga * 8))].push(x, y, rad * 0.22); }
    if (wo < 0.02) continue;
    const a = a0 * wo;
    if (AL.sgn[k] < 0) {
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = a * 0.9; g.strokeStyle = gcol[grp[o]]; g.lineWidth = 1.3;
      g.beginPath(); g.arc(x, y, rad * 0.6, 0, 6.283); g.stroke();
      g.globalCompositeOperation = add ? 'lighter' : 'source-over';
    } else if (spriteBudget-- > 0) {
      blit(g, bucket[o], AL.m[k] < SPIKE_MAG, x, y, rad * 0.55, a * (dark ? 0.8 : 0.85));
    } else {
      glints[grp[o] * 4 + Math.min(3, Math.floor(a * 4))].push(x, y, rad * 0.3);
    }
  }
  g.globalCompositeOperation = dark ? 'lighter' : 'source-over';
  for (let q = 0; q < glints.length; q++) {
    const pts = glints[q]; if (!pts.length) continue;
    g.fillStyle = gcol[q >> 2]; g.globalAlpha = ((q & 3) + 0.5) / 8;
    g.beginPath();
    for (let k = 0; k < pts.length; k += 3) { g.moveTo(pts[k] + pts[k + 2], pts[k + 1]); g.arc(pts[k], pts[k + 1], pts[k + 2], 0, 6.283); }
    g.fill();
  }
  g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  drawNu(g, s, f);
  if (tonightOn()) tn.drawSky(g, (ra, dec) => { const [l, b] = eq2gal(ra, dec), [u, v] = hammer(l, b); const x = f.X(u), y = f.Y(v); return x < -20 || y < -20 || x > s.w + 20 || y > s.h + 20 ? null : [x, y]; }, now / 1000, Math.min(2, Math.sqrt(view.k)));
  if (tonightOn() && tn.pulsing() && !K.reduceMotion && !st.playing && !weightRaf && !pulseRaf && !inPulse) weightRaf = requestAnimationFrame(() => { weightRaf = 0; drawSky(skyS); });
  if (skyLabels) {
    if (skyFade && skyFade.lab && skyFade.view) { const [ox, oy, orr] = place(skyFade.view); g.globalAlpha = hooks.skyAlpha * (1 - fa); g.drawImage(skyFade.lab, ox, oy, s.w * orr, s.h * orr); }
    g.globalAlpha = hooks.skyAlpha * fa; g.drawImage(skyLabels, dx, dy, s.w * r, s.h * r); g.globalAlpha = 1;
  }
  if (tonightOn()) siteLabel(g, s);
  drawCaption(g, s, [`${fmtN(i1 - i0)} sample alerts in the last ${K.reduceMotion ? 'night' : '4 nights'}`, `${fmtN(Math.min(nNow, N))} objects seen so far`]);
  for (const [i, col, w] of [[st.hover, C().ink, 1.5], [st.sel, C().hi, 2]]) {
    if (i < 0) continue;
    const x = qx[i], y = qy[i];
    g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(x, y, 8, 0, 6.283); g.stroke();
    if (i === st.sel) {
      const lx2 = x + (x > s.w * 0.7 ? -60 : 60), ly2 = y - 36;
      g.beginPath(); g.moveTo(x + (lx2 > x ? 7 : -7), y - 5); g.lineTo(lx2, ly2 + 4); g.stroke();
      annotate(g, nameOf(i), lx2 + (lx2 > x ? 4 : -4), ly2, { size: 19, color: C().ink, align: lx2 > x ? 'left' : 'right' });
    }
  }
  if (hooks.overlay) hooks.overlay(g, s, f, qx, qy);
  s.__cost = performance.now() - t0;
  K.pushPerf(perf.sky || (perf.sky = []), s.__cost);
}
function wireSkyZoom() {
  const cv = $('#sky');
  cv.addEventListener('wheel', (e) => { e.preventDefault(); if (proj.cur !== 'sky') return; const r = cv.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  const ptrs = new Map();
  let start = null, pinch = null, moved = false, lastTap = 0;
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    moved = false;
    if (ptrs.size === 1) start = { x: e.clientX, y: e.clientY, px: view.px, py: view.py };
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; const r = cv.getBoundingClientRect(); pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), k: view.k, mx: (a[0] + b[0]) / 2 - r.left, my: (a[1] + b[1]) / 2 - r.top }; }
  });
  cv.addEventListener('pointermove', (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 2 && pinch) {
      if (proj.cur !== 'sky') return;
      const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      moved = true; zoomAt(pinch.k * d / pinch.d / view.k, pinch.mx, pinch.my);
    } else if (ptrs.size === 1 && start) {
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (view.k <= 1.001 || proj.cur !== 'sky') return;
      moved = true; cv.style.cursor = 'grabbing';
      view.px = start.px + dx; view.py = start.py + dy; clampView(skyS); viewChanged();
    }
  });
  const end = (e) => {
    const wasMoved = moved;
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 0) { start = null; cv.style.cursor = ''; }
    if (e.type !== 'pointerup' || wasMoved) return;
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const now = performance.now();
    if (proj.cur !== 'sky') { select(projNearest(x, y, e.pointerType === 'mouse' ? 9 : 16)); return; }
    if (e.pointerType !== 'mouse' && now - lastTap < 300) { zoomAt(2, x, y); lastTap = 0; return; }
    lastTap = now;
    if (nuActive()) { const k = NUm.pick(x, y, nuP(skyFrame(skyS), skyS), nuOpts(), e.pointerType !== 'mouse'); if (k >= 0) { selectNu(k, false); return; } }
    if (tonightOn()) { const f = skyFrame(skyS), k = tn.hit(x, y, (ra, dec) => { const [l, b] = eq2gal(ra, dec), [u, v] = hammer(l, b); return [f.X(u), f.Y(v)]; }); if (k >= 0) { st.selT = k; const r = TND.recent[k]; st.sel = r.inSample != null && r.inSample < N ? r.inSample : -1; lodKey = ''; renderCard(); redraw(); return; } }
    select(nearest(qx, qy, x, y, e.pointerType === 'mouse' ? 8 : 14));
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('dblclick', (e) => { if (proj.cur !== 'sky') return; const r = cv.getBoundingClientRect(); zoomAt(2, e.clientX - r.left, e.clientY - r.top); });
  cv.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || ptrs.size || proj.anim) return;
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const nk = nuActive() ? NUm.pick(x, y, nuP(skyFrame(skyS), skyS), nuOpts(), false) : -1;
    if (nk >= 0) { setHover(-1); cv.style.cursor = 'pointer'; K.showTip(NUm.tipHtml(nk, nuNow()), e.clientX, e.clientY); return; }
    cv.style.cursor = '';
    const i = proj.cur === 'sky' ? nearest(qx, qy, x, y, 8) : projNearest(x, y, 9);
    setHover(i);
    if (i >= 0) K.showTip(tipFor(i), e.clientX, e.clientY); else K.hideTip();
  });
  cv.addEventListener('pointerleave', () => { setHover(-1); K.hideTip(); });
  $('#zoomIn').addEventListener('click', () => zoomAt(2, skyS.w / 2, skyS.h / 2));
  $('#zoomOut').addEventListener('click', () => zoomAt(0.5, skyS.w / 2, skyS.h / 2));
  $('#zoomReset').addEventListener('click', resetView);
  cv.addEventListener('keydown', (e) => {
    if (proj.cur !== 'sky') return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAt(1.5, skyS.w / 2, skyS.h / 2); }
    if (e.key === '-') { e.preventDefault(); zoomAt(1 / 1.5, skyS.w / 2, skyS.h / 2); }
    if (e.key === '0') { e.preventDefault(); resetView(); }
  });
}

const LAD = { L: 16, top: 54, bot: 54, pileW: 0.13 };
const GALACTIC_LY = ['3 yr', '33 yr', '330 yr', '3,300 yr', '33,000 yr', '330,000 yr'];
function travelLabel(dcd) {
  if (dcd < GALACTIC_LY.length) return GALACTIC_LY[dcd];
  const gyr = K.cosmo.lookbackGyr(K.cosmo.zOfLumDistPc(10 ** dcd));
  return gyr >= 1 ? `${+gyr.toPrecision(2)} Gyr` : `${+(gyr * 1000).toPrecision(2)} Myr`;
}
function ladFrame(s) {
  const pileW = Math.max(70, s.w * LAD.pileW), R = s.w - pileW - 16;
  const laneH = (s.h - LAD.top - LAD.bot) / GROUPS.length;
  return { R, pileX: R + 12, pileW, laneH, X: (pc) => LAD.L + Math.log10(pc) / 10 * (R - LAD.L), lane: (gi) => LAD.top + gi * laneH };
}
function drawLadder(s) {
  if (!s.w || !entered) return;
  const f = ladFrame(s);
  const key = [s.w, s.h, s.dpr, C().dark, st.groupsOn.size, st.preset].join('|');
  if (key !== ladderKey || !ladderCv) {
    ladderKey = key;
    ladderCv = document.createElement('canvas'); ladderCv.width = Math.round(s.w * s.dpr); ladderCv.height = Math.round(s.h * s.dpr);
    const g = ladderCv.getContext('2d'); g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
    const axisY = s.h - LAD.bot;
    for (let gi = 0; gi < GROUPS.length; gi++) {
      const y = f.lane(gi);
      if (gi) pencilLine(g, LAD.L, y, f.R, y, { color: C().grid, passes: 1 });
      text(g, GROUPS[gi].label, LAD.L + 2, y + 12, { size: 11, color: C().ink3, halo: true });
    }
    for (let dcd = 0; dcd <= 10; dcd++) {
      const x = f.X(10 ** dcd);
      pencilLine(g, x, LAD.top, x, axisY, { color: C().grid, passes: 1 });
      const lbs = ['1 pc', '10 pc', '100 pc', '1 kpc', '10 kpc', '100 kpc', '1 Mpc', '10 Mpc', '100 Mpc', '1 Gpc', '10 Gpc'];
      const every = s.w < 600 ? 3 : 1;
      if (dcd % every === 0) {
        text(g, lbs[dcd], x, axisY + 15, { size: 11.5, weight: 500, color: C().ink2, align: dcd === 0 ? 'left' : 'center' });
        if (s.w >= 600 || dcd % 3 === 0) text(g, travelLabel(dcd), x, axisY + 30, { size: 10.5, color: C().ink3, align: dcd === 0 ? 'left' : 'center' });
      }
    }
    pencilLine(g, LAD.L, axisY, f.R, axisY, { color: C().goldSoft, width: 1.2 });
    text(g, s.w < 600 ? 'luminosity distance · light-travel time' : 'luminosity distance · below it, how long the light travelled', (LAD.L + f.R) / 2, axisY + 46, { size: 10.5, color: C().ink3, align: 'center' });
    let row = 0, lastX = -1e9;
    for (const lm of S.meta.landmarks) {
      const x = f.X(lm.pc);
      g.font = K.font(Math.round(15 * 0.7), 600);
      const w = g.measureText(lm.name).width;
      row = x - lastX < w / 2 + 34 ? (row + 1) % 3 : 0;
      const y = 16 + row * 14;
      pencilLine(g, x, y + 3, x, LAD.top, { color: C().ink3, passes: 1 });
      annotate(g, lm.name.replace('Large Magellanic Cloud', 'LMC').replace('Small Magellanic Cloud', 'SMC').replace('Andromeda (M31)', 'M31').replace('Proxima Centauri', 'Proxima'), x, y, { size: 15, color: C().ink2, align: x < 60 ? 'left' : 'center' });
      lastX = x;
    }
    const pile = new Array(GROUPS.length).fill(0);
    for (let i = 0; i < N; i++) {
      const gi = grp[i];
      if (Ob.dist[i] == null || Ob.distMethod[i] < 0) { if (vis[i]) pile[gi]++; lx[i] = f.pileX + 6 + jit[i] * (f.pileW - 12); ly[i] = f.lane(gi) + 16 + ((jit[i] * 7.31) % 1) * (f.laneH - 20); continue; }
      lx[i] = f.X(clamp(Ob.dist[i], 1, 1e10)); ly[i] = f.lane(gi) + 16 + ((jit[i] * 13.7) % 1) * (f.laneH - 20);
    }
    for (let gi = 0; gi < GROUPS.length; gi++) {
      const y = f.lane(gi) + 4, h = f.laneH - 8;
      g.fillStyle = hatch(g, C().line, 5, 45, 1); g.fillRect(f.pileX, y, f.pileW, h);
      g.strokeStyle = C().line; g.lineWidth = 1; g.strokeRect(f.pileX + 0.5, y + 0.5, f.pileW - 1, h - 1);
      text(g, pile[gi] ? (f.pileW < 110 ? fmtN(pile[gi]) : `no distance: ${fmtN(pile[gi])}`) : 'none', f.pileX + f.pileW / 2, y + h / 2 + 4, { size: 11, weight: 600, color: C().ink, align: 'center', halo: true });
    }
    for (let gi = 0; gi < GROUPS.length; gi++) {
      for (const kind of ['fill', 'ring', 'dot']) {
        g.beginPath();
        for (let i = 0; i < N; i++) {
          if (grp[i] !== gi || !vis[i] || Ob.distMethod[i] < 0 || Ob.dist[i] == null) continue;
          const m = METHODS[Ob.distMethod[i]], k = m === 'gaia_parallax' || m === 'tns_redshift' || m === 'sdss_specz' ? 'fill' : m === 'photo_z' ? 'dot' : 'ring';
          if (k !== kind) continue;
          g.moveTo(lx[i] + 2.5, ly[i]); g.arc(lx[i], ly[i], 2.5, 0, 6.283);
        }
        g.globalAlpha = 0.9;
        if (kind === 'fill') { g.fillStyle = gcol[gi]; g.fill(); } else { g.strokeStyle = gcol[gi]; g.lineWidth = 1; if (kind === 'dot') g.setLineDash([1, 1.6]); g.stroke(); g.setLineDash([]); }
        g.globalAlpha = 1;
      }
    }
  }
  const g = s.ctx;
  g.clearRect(0, 0, s.w, s.h);
  g.drawImage(ladderCv, 0, 0, s.w, s.h);
  if (!K.reduceMotion) {
    const SD = sparkTimes(), i0 = lb(SD, st.t - 2), i1 = lb(SD, st.t + 1e-9);
    g.globalCompositeOperation = C().dark ? 'lighter' : 'source-over';
    for (let k = Math.max(i0, i1 - 400); k < i1; k++) {
      const o = AL.o[k]; if (!vis[o]) continue;
      const a = Math.exp(-(st.t - SD[k]) / 1.5);
      g.globalAlpha = a * 0.9; g.drawImage(sprites[grp[o]], lx[o] - 6, ly[o] - 6, 12, 12);
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }
  drawLadderPulses(g);
  for (const [i, col, w] of [[st.hover, C().ink, 1.5], [st.sel, C().hi, 2]]) {
    if (i < 0) continue;
    if (i === st.sel && Ob.distLo[i] != null && Ob.distHi[i] != null) { g.strokeStyle = col; g.lineWidth = 1.5; g.beginPath(); g.moveTo(f.X(Math.max(1, Ob.distLo[i])), ly[i]); g.lineTo(f.X(Math.min(1e10, Ob.distHi[i])), ly[i]); g.stroke(); }
    g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(lx[i], ly[i], 6, 0, 6.283); g.stroke();
  }
}

const quiet = { nights: [] };
async function loadQuiet() {
  const h = await health(), n = quietNights(h);
  if (!n) return;
  const since = K.nightMjd(+h.verdict.since) - OFF;
  quiet.nights = Array.from({ length: n }, (_, k) => since + 1 + k).filter((t) => t >= T1);
  ribKey = '';
  if (entered) drawRibbon(ribS);
}
const ribSel = { i: -1, n: -1, nights: [], p: 1, job: null };
function selNights(i) {
  if (ribSel.i === i && ribSel.n === NA) return ribSel.nights;
  const set = new Set();
  for (let k = 0; k < NA; k++) if (AL.o[k] === i) set.add(Math.floor(AL.t[k]));
  Object.assign(ribSel, { i, n: NA, nights: [...set] });
  return ribSel.nights;
}
function pulseRibbon(i) {
  if (ribSel.job) ribSel.job.cancel();
  ribSel.job = null; ribSel.p = 1;
  if (i < 0) return;
  selNights(i);
  ribSel.p = 0;
  ribSel.job = tween({ from: 0, to: 1, dur: DUR.travel, curve: 'out', step: (p) => { ribSel.p = p; if (entered && !st.playing) drawRibbon(ribS); }, done: () => { ribSel.job = null; } });
}
const ribEnd = () => (quiet.nights.length ? Math.max(T1, quiet.nights[quiet.nights.length - 1] + 1) : T1);
function drawRibbon(s) {
  if (!s.w || !entered) return;
  const L = 8, R = s.w - 8, top = 8, base = s.h - 30, TE = ribEnd();
  const X = (t) => L + (t - T0) / (TE - T0) * (R - L);
  const key = [s.w, s.h, s.dpr, C().dark, TE].join('|');
  if (key !== ribKey || !ribCv) {
    ribKey = key;
    ribCv = document.createElement('canvas'); ribCv.width = Math.round(s.w * s.dpr); ribCv.height = Math.round(s.h * s.dpr);
    ribBoxes = [];
    const g = ribCv.getContext('2d'); g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
    const mx = Math.log10(Math.max(...nights.map((n) => n.alerts)));
    const bw = Math.max(1.5, (R - L) / (TE - T0) - 0.4);
    const bc = BANDS.map((b) => C().band[b]);
    for (const n of nights) {
      const h = Math.log10(Math.max(1, n.alerts)) / mx * (base - top);
      let y = base;
      const tot = n.bands.reduce((a, b) => a + b, 0) || 1;
      for (let k = 0; k < 6; k++) { if (!n.bands[k]) continue; const hh = h * n.bands[k] / tot; g.fillStyle = bc[k]; g.globalAlpha = 0.85; g.fillRect(X(n.t), y - hh, bw, hh); y -= hh; }
      g.globalAlpha = 1;
    }
    for (const [a, b] of gaps) {
      const x0 = X(a), x1 = X(b);
      g.fillStyle = hatch(g, C().line, 5, 45, 1); g.fillRect(x0, top, x1 - x0, base - top);
      if (b - a <= 10) continue;
      g.font = K.font(11);
      const str = [`no data · ${Math.round(b - a)} nights`, `${Math.round(b - a)} nights`].find((t) => g.measureText(t).width + 12 <= x1 - x0);
      if (!str) continue;
      const tw = g.measureText(str).width, xm = (x0 + x1) / 2;
      text(g, str, xm, top + 14, { size: 11, color: C().ink2, align: 'center', halo: true });
      ribBoxes.push([xm - tw / 2, top + 4, xm + tw / 2, top + 17, str]);
    }
    pencilLine(g, L, base, R, base, { color: C().goldSoft, width: 1.1 });
    const perDay = new Map();
    for (let k = 0; k < NA; k++) { const d = Math.floor(AL.t[k]); perDay.set(d, (perDay.get(d) || 0) + 1); }
    const pm = Math.max(...perDay.values());
    g.fillStyle = C().gold;
    perDay.forEach((v, d) => { const r = 0.8 + Math.sqrt(v / pm) * 3; g.beginPath(); g.arc(X(d + 0.5), base + 8, r, 0, 6.283); g.fill(); });
    if (quiet.nights.length) {
      const qr = clamp((R - L) / (TE - T0) * 0.42, 1, 2.2);
      g.strokeStyle = C().ink3; g.lineWidth = 1; g.beginPath();
      for (const t of quiet.nights) { const x = X(t + 0.5); g.moveTo(x + qr, base + 8); g.arc(x, base + 8, qr, 0, 6.283); }
      g.stroke();
    }
    const months = [];
    for (let y = 2025, m = 10; y < 2027 || m <= 11; m === 11 ? (y++, m = 0) : m++) {
      const t = Date.UTC(y, m, 1) / 864e5 + 40587 - OFF;
      if (t < T0 || t > TE) { if (t > TE) break; continue; }
      const x = X(t);
      g.strokeStyle = C().line; g.lineWidth = 1; g.beginPath(); g.moveTo(x, base + 14); g.lineTo(x, base + 18); g.stroke();
      months.push({ x: x + 2, label: m === 0 ? `${MON[m]} ${y}` : MON[m], first: m === 0 || !months.length });
    }
    g.font = K.font(11, 400);
    const placed = [];
    for (const pass of [true, false]) for (const mo of months) {
      if (mo.first !== pass) continue;
      const w = g.measureText(mo.label).width, a = mo.x - 4, b = mo.x + w + 4;
      if (b > s.w || placed.some(([l, r]) => a < r && b > l)) continue;
      placed.push([a, b]);
      ribBoxes.push([mo.x, s.h - 12, mo.x + w, s.h - 1, mo.label]);
      text(g, mo.label, mo.x, s.h - 2, { size: 11, color: C().ink3 });
    }
  }
  const g = s.ctx;
  g.clearRect(0, 0, s.w, s.h);
  g.drawImage(ribCv, 0, 0, s.w, s.h);
  if (st.sel >= 0) {
    g.fillStyle = C().hi; g.fillRect(X(Ob.t0[st.sel]), base + 15, Math.max(2, X(Ob.t1[st.sel]) - X(Ob.t0[st.sel])), 3);
    const ns = selNights(st.sel), ring = (r) => { g.beginPath(); for (const d of ns) { const x = X(d + 0.5); g.moveTo(x + r, base + 8); g.arc(x, base + 8, r, 0, 6.283); } g.stroke(); };
    g.strokeStyle = C().hi; g.lineWidth = 1.2; ring(4.2);
    if (ribSel.p < 1 && ribSel.i === st.sel) { g.globalAlpha = 1 - ribSel.p; g.lineWidth = 1.5; ring(4.2 + 9 * ribSel.p); g.globalAlpha = 1; }
  }
  const x = X(st.t);
  g.strokeStyle = C().hi; g.lineWidth = 2; g.beginPath(); g.moveTo(x, top); g.lineTo(x, base + 12); g.stroke();
  g.fillStyle = C().hi; g.beginPath(); g.moveTo(x - 5, top - 6); g.lineTo(x + 5, top - 6); g.lineTo(x, top); g.fill();
  s.__X = X; s.__inv = (px) => T0 + (px - L) / (R - L) * (TE - T0);
}

const HR_BASE = { c0: -0.5, c1: 4.5, m0: -4, m1: 17 };
const HR_KMAX = 12;
const hrView = { k: 1, cc: (HR_BASE.c0 + HR_BASE.c1) / 2, mc: (HR_BASE.m0 + HR_BASE.m1) / 2 };
const SUN_HR = [0.82, 4.67];
const UP = 4;
const MS_LINE = [[-0.4, -0.3], [0, 1.6], [0.4, 2.9], [0.8, 4.5], [1.0, 5.4], [1.5, 7.4], [2.0, 9.1], [2.5, 10.6], [3.0, 12.0], [3.5, 13.3], [4.0, 14.4], [4.6, 15.4]];
const RGB_LINE = [[0.95, 3.6], [1.05, 2.4], [1.15, 1.2], [1.3, 0.0], [1.6, -1.2], [2.0, -2.3], [2.6, -3.3]];
const HR_SHAPES = { rrlyr: 'circle', ceph: 'diamond', dsct: 'triangle', lpv: 'square', ecl: 'diamond', active: 'circle', yso: 'triangle', cv: 'square', star: 'ring', sn: 'circle', sncand: 'circle', tde: 'circle', agn: 'circle', unk: 'ring' };
let hrGrid = null, hrImg = null, hrStatic = null, hrGesture = false, hrSettle = 0, hrPts = [];

const teffOf = (c) => 5040 / (0.4929 + 0.5092 * c - 0.0353 * c * c);
const colourOfTeff = (T) => { const q = 5040 / T - 0.4929; return (0.5092 - Math.sqrt(0.5092 ** 2 - 4 * 0.0353 * q)) / (2 * 0.0353); };
const absG = (i) => Ob.gaiaG[i] + 5 * Math.log10(Ob.gaiaPlx[i] / 100);
const onHr = (i) => vis[i] && Ob.gaiaPlx[i] != null && Ob.gaiaPlxErr[i] && Ob.gaiaPlx[i] / Ob.gaiaPlxErr[i] >= 5 && Ob.gaiaBpRp[i] != null && Ob.gaiaG[i] != null;
function lineDist(line, c, m) {
  let best = 1e9;
  for (let k = 1; k < line.length; k++) {
    const ax = line[k - 1][0] / 0.16, ay = line[k - 1][1] / 0.8, bx = line[k][0] / 0.16, by = line[k][1] / 0.8, px = c / 0.16, py = m / 0.8;
    const dx = bx - ax, dy = by - ay, u = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1);
    best = Math.min(best, Math.hypot(px - ax - u * dx, py - ay - u * dy));
  }
  return best;
}
function buildHrGrid() {
  const W = HR.width, H = HR.height, d = new Float32Array(W * H), tmp = new Float32Array(W * H);
  for (let k = 0; k < d.length; k++) d[k] = hrC[k] / 255;
  const ker = [0.0545, 0.2442, 0.4026, 0.2442, 0.0545];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let j = -2; j <= 2; j++) s += ker[j + 2] * d[y * W + clamp(x + j, 0, W - 1)]; tmp[y * W + x] = s; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let j = -2; j <= 2; j++) s += ker[j + 2] * tmp[clamp(y + j, 0, H - 1) * W + x]; d[y * W + x] = s; }
  const UW = W * UP, UH = H * UP, u = new Float32Array(UW * UH), glow = new Float32Array(UW * UH), coarse = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const m = HR.absGMin + (y + 0.5) * HR.absGStep;
    for (let x = 0; x < W; x++) { const c = HR.bpRpMin + (x + 0.5) * HR.bpRpStep; coarse[y * W + x] = Math.max(Math.exp(-(lineDist(MS_LINE, c, m) ** 2)), 0.9 * Math.exp(-(lineDist(RGB_LINE, c, m) ** 2))); }
  }
  const glowAt = (gx, gy) => {
    const x0 = clamp(Math.floor(gx), 0, W - 2), y0 = clamp(Math.floor(gy), 0, H - 2), fx = clamp(gx - x0, 0, 1), fy = clamp(gy - y0, 0, 1);
    return (coarse[y0 * W + x0] * (1 - fx) + coarse[y0 * W + x0 + 1] * fx) * (1 - fy) + (coarse[(y0 + 1) * W + x0] * (1 - fx) + coarse[(y0 + 1) * W + x0 + 1] * fx) * fy;
  };
  const cub = (p0, p1, p2, p3, t) => p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  const at = (x, y) => d[clamp(y, 0, H - 1) * W + clamp(x, 0, W - 1)];
  for (let y = 0; y < UH; y++) {
    const gy = (y + 0.5) / UP - 0.5, y0 = Math.floor(gy), ty = gy - y0;
    for (let x = 0; x < UW; x++) {
      const gx = (x + 0.5) / UP - 0.5, x0 = Math.floor(gx), tx = gx - x0;
      const r = [-1, 0, 1, 2].map((j) => cub(at(x0 - 1, y0 + j), at(x0, y0 + j), at(x0 + 1, y0 + j), at(x0 + 2, y0 + j), tx));
      const v = clamp(cub(r[0], r[1], r[2], r[3], ty), 0, 1);
      u[y * UW + x] = v;
      if (v > 0.02) glow[y * UW + x] = glowAt(gx, gy) * Math.min(1, v * 2.2);
    }
  }
  hrGrid = { UW, UH, u, glow };
}
function buildHrImage(dark) {
  if (!hrGrid) buildHrGrid();
  const { UW, UH, u, glow } = hrGrid, stops = dark ? SL.STAR_NIGHT : SL.STAR_DAY;
  const mk = () => { const c = document.createElement('canvas'); c.width = UW; c.height = UH; return c; };
  const img = mk(), gl = mk();
  const id = img.getContext('2d').createImageData(UW, UH), gd = gl.getContext('2d').createImageData(UW, UH);
  const lut = Array.from({ length: UW }, (_, x) => SL.lerpStops(stops, HR.bpRpMin + ((x + 0.5) / UP) * HR.bpRpStep));
  for (let y = 0; y < UH; y++) {
    for (let x = 0; x < UW; x++) {
      const k = y * UW + x, v = u[k], p = k * 4, col = lut[x];
      if (v <= 0.004) continue;
      const lum = dark ? 0.4 + 0.6 * v : 1;
      id.data[p] = col[0] * lum; id.data[p + 1] = col[1] * lum; id.data[p + 2] = col[2] * lum;
      id.data[p + 3] = 255 * Math.min(1, (dark ? 1.55 : 1.35) * v ** 1.1);
      const gw = glow[k];
      if (gw > 0.01) { gd.data[p] = col[0]; gd.data[p + 1] = col[1]; gd.data[p + 2] = col[2]; gd.data[p + 3] = 255 * gw; }
    }
  }
  img.getContext('2d').putImageData(id, 0, 0);
  gl.getContext('2d').putImageData(gd, 0, 0);
  hrImg = { dark, img, gl };
}

function hrFrame(s, v = hrView) {
  const nar = s.w < 520;
  const P = { L: nar ? 40 : 50, R: nar ? 46 : 64, T: 38, B: 42 };
  const pw = Math.max(10, s.w - P.L - P.R), ph = Math.max(10, s.h - P.T - P.B);
  const cw = (HR_BASE.c1 - HR_BASE.c0) / v.k, mh = (HR_BASE.m1 - HR_BASE.m0) / v.k;
  const c0 = v.cc - cw / 2, m0 = v.mc - mh / 2;
  return {
    ...P, pw, ph, nar, c0, c1: c0 + cw, m0, m1: m0 + mh, cw, mh,
    X: (c) => P.L + (c - c0) / cw * pw, Y: (m) => P.T + (m - m0) / mh * ph,
    C: (x) => c0 + (x - P.L) / pw * cw, M: (y) => m0 + (y - P.T) / ph * mh,
  };
}
function clampHr() {
  hrView.k = clamp(hrView.k, 1, HR_KMAX);
  const hc = (HR_BASE.c1 - HR_BASE.c0) / hrView.k / 2, hm = (HR_BASE.m1 - HR_BASE.m0) / hrView.k / 2;
  hrView.cc = clamp(hrView.cc, HR_BASE.c0 + hc, HR_BASE.c1 - hc);
  hrView.mc = clamp(hrView.mc, HR_BASE.m0 + hm, HR_BASE.m1 - hm);
}
function niceStep(span, n) {
  const raw = span / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}
const fmtTick = (v, st) => (Math.abs(v) < 1e-9 ? 0 : v).toFixed(Math.max(0, -Math.floor(Math.log10(st) + 1e-9))).replace('-', '−');
function hrLabel(g, str, x, y, { size = 13, color = C().ink2, align = 'center', angle = 0, weight = 500 } = {}) {
  g.save(); g.translate(x, y); if (angle) g.rotate(angle);
  g.font = K.font(size, weight); g.textAlign = align; g.textBaseline = 'middle';
  try { g.letterSpacing = '0.04em'; } catch {}
  g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = C().bg; g.globalAlpha = 0.85; g.strokeText(str, 0, 0);
  g.globalAlpha = 1; g.fillStyle = color; g.fillText(str, 0, 0);
  g.restore();
}
function sunSymbol(g, x, y, r, col) {
  g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1.4;
  g.beginPath(); g.arc(x, y, r, 0, 6.283); g.stroke();
  g.beginPath(); g.arc(x, y, 1.3, 0, 6.283); g.fill();
}
function buildHrStatic(s) {
  const dark = C().dark;
  if (!hrImg || hrImg.dark !== dark) buildHrImage(dark);
  const f = hrFrame(s);
  hrStatic = { cv: hrStatic && hrStatic.cv || document.createElement('canvas'), view: { ...hrView }, w: s.w, h: s.h, dpr: s.dpr, dark };
  const cv = hrStatic.cv;
  cv.width = Math.round(s.w * s.dpr); cv.height = Math.round(s.h * s.dpr);
  const g = cv.getContext('2d');
  g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
  g.save(); g.beginPath(); g.rect(f.L, f.T, f.pw, f.ph); g.clip();
  const ix = f.X(HR.bpRpMin), iy = f.Y(HR.absGMin), iw = f.X(HR.bpRpMin + HR.width * HR.bpRpStep) - ix, ih = f.Y(HR.absGMin + HR.height * HR.absGStep) - iy;
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  const sc = 1 / 6, small = document.createElement('canvas');
  small.width = Math.max(2, Math.ceil(f.pw * sc)); small.height = Math.max(2, Math.ceil(f.ph * sc));
  const sg = small.getContext('2d'); sg.imageSmoothingEnabled = true;
  sg.drawImage(hrImg.gl, (ix - f.L) * sc, (iy - f.T) * sc, iw * sc, ih * sc);
  g.globalCompositeOperation = dark ? 'lighter' : 'source-over'; g.globalAlpha = dark ? 0.55 : 0.28;
  g.drawImage(small, f.L - 4, f.T - 4, f.pw + 8, f.ph + 8);
  g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  g.drawImage(hrImg.img, ix, iy, iw, ih);
  const blue = (m) => 0.15 + (3.2 - m) * 0.057, red = (m) => 0.52 + (3.2 - m) * 0.095;
  g.beginPath(); g.moveTo(f.X(blue(3.2)), f.Y(3.2)); g.lineTo(f.X(blue(-4.6)), f.Y(-4.6)); g.lineTo(f.X(red(-4.6)), f.Y(-4.6)); g.lineTo(f.X(red(3.2)), f.Y(3.2)); g.closePath();
  g.fillStyle = hrGold; g.globalAlpha = dark ? 0.11 : 0.14; g.fill();
  g.globalAlpha = 0.55; g.strokeStyle = hrGold; g.lineWidth = 1; g.setLineDash([4, 4]);
  g.beginPath(); g.moveTo(f.X(blue(3.2)), f.Y(3.2)); g.lineTo(f.X(blue(-4.6)), f.Y(-4.6)); g.moveTo(f.X(red(3.2)), f.Y(3.2)); g.lineTo(f.X(red(-4.6)), f.Y(-4.6)); g.stroke();
  g.setLineDash([]); g.globalAlpha = 1;
  g.restore();
}
function hrNotes(g, f) {
  const big = f.nar ? 11.5 : 13;
  const blue = (m) => 0.15 + (3.2 - m) * 0.057, red = (m) => 0.52 + (3.2 - m) * 0.095;
  const ang = (a, b) => Math.atan2(f.Y(b[1]) - f.Y(a[1]), f.X(b[0]) - f.X(a[0]));
  hrLabel(g, 'instability strip', f.X((blue(-1.8) + red(-1.8)) / 2), f.Y(-1.8), { size: big - 1, color: hrGold, angle: ang([blue(1.5), 1.5], [blue(-2.5), -2.5]), weight: 600 });
  hrLabel(g, 'RR Lyrae', f.X(blue(0.6)) - 8, f.Y(0.6), { size: big - 2, color: hrGold, align: 'right', weight: 600 });
  hrLabel(g, 'main sequence', f.X(3.65), f.Y(15.0), { size: big, color: C().ink, angle: ang([3.5, 13.3], [4.0, 14.4]), weight: 600 });
  hrLabel(g, 'red giants', f.X(1.95), f.Y(-2.6), { size: big, color: C().ink, align: 'left', weight: 600 });
  const rx = f.X(1.23), ry = f.Y(0.44);
  g.strokeStyle = C().ink3; g.lineWidth = 1; g.beginPath(); g.moveTo(rx + 7, ry); g.lineTo(rx + 34, ry); g.stroke();
  hrLabel(g, 'red clump', rx + 38, ry, { size: big - 1.5, color: C().ink2, align: 'left' });
  hrLabel(g, 'white dwarfs', f.X(0.55), f.Y(14.1), { size: big, color: C().ink, align: 'left', weight: 600 });
  const sx0 = f.X(SUN_HR[0]), sy0 = f.Y(SUN_HR[1]);
  sunSymbol(g, sx0, sy0, 5, hrGold);
  hrLabel(g, 'Sun', sx0 - 10, sy0, { size: big - 1.5, color: hrGold, align: 'right', weight: 600 });
}
function hrAxes(g, s, f) {
  const ink3 = C().ink3, ink2 = C().ink2, fs = f.nar ? 10 : 11;
  const cs = niceStep(f.cw, f.nar ? 4 : 6), ms = niceStep(f.mh, f.nar ? 6 : 8);
  g.save(); g.beginPath(); g.rect(f.L, f.T, f.pw, f.ph); g.clip();
  g.strokeStyle = C().grid; g.lineWidth = 1; g.globalAlpha = 0.6; g.beginPath();
  for (let c = Math.ceil(f.c0 / cs) * cs; c <= f.c1; c += cs) { const x = Math.round(f.X(c)) + 0.5; g.moveTo(x, f.T); g.lineTo(x, f.T + f.ph); }
  for (let m = Math.ceil(f.m0 / ms) * ms; m <= f.m1; m += ms) { const y = Math.round(f.Y(m)) + 0.5; g.moveTo(f.L, y); g.lineTo(f.L + f.pw, y); }
  g.stroke(); g.restore();
  const xb = f.T + f.ph, xr = f.L + f.pw;
  g.strokeStyle = hrGold; g.globalAlpha = 0.85; g.lineWidth = 1;
  g.beginPath(); g.moveTo(f.L + 0.5, f.T); g.lineTo(f.L + 0.5, xb + 0.5); g.lineTo(xr, xb + 0.5); g.stroke();
  g.globalAlpha = 0.4;
  g.beginPath(); g.moveTo(f.L, f.T - 0.5); g.lineTo(xr - 0.5, f.T - 0.5); g.lineTo(xr - 0.5, xb); g.stroke();
  g.globalAlpha = 1;
  g.strokeStyle = hrGold;
  for (let c = Math.ceil(f.c0 / cs) * cs; c <= f.c1 + 1e-9; c += cs) {
    const x = f.X(c); g.beginPath(); g.moveTo(x, xb); g.lineTo(x, xb + 4); g.stroke();
    text(g, fmtTick(c, cs), x, xb + 15, { size: fs, color: ink3, align: 'center' });
  }
  for (let m = Math.ceil(f.m0 / ms) * ms; m <= f.m1 + 1e-9; m += ms) {
    const y = f.Y(m); if (y < f.T + 6) continue; g.beginPath(); g.moveTo(f.L - 4, y); g.lineTo(f.L, y); g.stroke();
    text(g, fmtTick(m, ms), f.L - 7, y + 4, { size: fs, color: ink3, align: 'right' });
  }
  let lastX = -1e9;
  for (const T of [30000, 20000, 15000, 10000, 8000, 7000, 6000, 5000, 4500, 4000, 3500, 3000, 2700]) {
    const c = colourOfTeff(T), x = f.X(c);
    if (!(c >= f.c0 && c <= f.c1) || Math.abs(x - lastX) < (f.nar ? 40 : 46)) continue;
    lastX = x;
    g.globalAlpha = 0.6; g.beginPath(); g.moveTo(x, f.T); g.lineTo(x, f.T - 4); g.stroke(); g.globalAlpha = 1;
    text(g, fmtN(T), x, f.T - 8, { size: fs, color: ink3, align: 'center' });
  }
  let lastY = -1e9;
  for (let p = 5; p >= -5; p--) {
    const m = SUN_HR[1] - 2.5 * p, y = f.Y(m);
    if (m < f.m0 || m > f.m1 || Math.abs(y - lastY) < 16) continue;
    lastY = y;
    g.globalAlpha = 0.6; g.beginPath(); g.moveTo(xr, y); g.lineTo(xr + 4, y); g.stroke(); g.globalAlpha = 1;
    text(g, p >= 0 ? fmtN(10 ** p) : String(10 ** p), xr + 7, y + 4, { size: fs, color: ink3, align: 'left' });
  }
  text(g, 'colour BP − RP (mag) → redder, cooler', f.L + f.pw / 2, s.h - 5, { size: fs + 0.5, color: ink2, align: 'center' });
  text(g, 'surface temperature, K (approx.)', f.L + f.pw / 2, 12, { size: fs + 0.5, color: ink2, align: 'center' });
  g.save(); g.translate(11, f.T + f.ph / 2); g.rotate(-Math.PI / 2); text(g, 'absolute magnitude M_G (brighter ↑)', 0, 0, { size: fs + 0.5, color: ink2, align: 'center', base: 'middle' }); g.restore();
  g.save(); g.translate(s.w - 9, f.T + f.ph / 2); g.rotate(Math.PI / 2); text(g, 'luminosity in G, Suns (approx.)', 0, 0, { size: fs + 0.5, color: ink2, align: 'center', base: 'middle' }); g.restore();
}
function hrMarker(g, shape, x, y, r) {
  g.beginPath();
  if (shape === 'diamond') { g.moveTo(x, y - r * 1.25); g.lineTo(x + r * 1.25, y); g.lineTo(x, y + r * 1.25); g.lineTo(x - r * 1.25, y); g.closePath(); }
  else if (shape === 'triangle') { g.moveTo(x, y - r * 1.3); g.lineTo(x + r * 1.15, y + r * 0.75); g.lineTo(x - r * 1.15, y + r * 0.75); g.closePath(); }
  else if (shape === 'square') g.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8);
  else g.arc(x, y, r, 0, 6.283);
}
function drawHr(s) {
  if (!s.w || !entered) return;
  const g = s.ctx, f = hrFrame(s);
  const key = [s.w, s.h, s.dpr, C().dark, hrView.k.toFixed(4), hrView.cc.toFixed(4), hrView.mc.toFixed(4)].join('|');
  if (!hrGesture && (key !== hrKey || !hrStatic)) { hrKey = key; buildHrStatic(s); }
  g.clearRect(0, 0, s.w, s.h);
  const sv = hrStatic.view, sf = hrFrame(s, sv), r = sf.cw / f.cw, ry = sf.mh / f.mh;
  const dx = f.X(sf.c0) - f.L * r, dy = f.Y(sf.m0) - f.T * ry;
  g.save(); g.beginPath(); g.rect(f.L, f.T, f.pw, f.ph); g.clip();
  g.drawImage(hrStatic.cv, dx, dy, s.w * r, s.h * ry);
  g.restore();
  hrAxes(g, s, f);
  hrPts = [];
  g.save(); g.beginPath(); g.rect(f.L - 6, f.T - 6, f.pw + 12, f.ph + 12); g.clip();
  const rad = f.nar ? 3.4 : 3.8;
  for (let i = 0; i < N; i++) {
    if (!onHr(i)) continue;
    const x = f.X(Ob.gaiaBpRp[i]), y = f.Y(absG(i));
    if (x < f.L - 6 || x > f.L + f.pw + 6 || y < f.T - 6 || y > f.T + f.ph + 6) continue;
    const shape = HR_SHAPES[FKEY[Ob.fam[i]]] || 'circle';
    hrMarker(g, shape, x, y, rad);
    g.lineWidth = 1.6; g.strokeStyle = C().bg; g.stroke();
    if (shape === 'ring') { g.lineWidth = 1.6; g.strokeStyle = gcol[grp[i]]; hrMarker(g, 'circle', x, y, rad - 0.8); g.stroke(); }
    else { g.fillStyle = gcol[grp[i]]; g.fill(); }
    hrPts.push([x, y, i]);
  }
  hrNotes(g, f);
  const hp = hrPts.find((q) => q[2] === st.hover);
  if (hp) { g.strokeStyle = C().ink; g.lineWidth = 1.5; g.beginPath(); g.arc(hp[0], hp[1], 8, 0, 6.283); g.stroke(); }
  const sp = hrPts.find((q) => q[2] === st.sel);
  if (sp) {
    g.strokeStyle = C().hi; g.lineWidth = 2.2; g.beginPath(); g.arc(sp[0], sp[1], 9, 0, 6.283); g.stroke();
    const right = sp[0] < f.L + f.pw * 0.62;
    hrLabel(g, nameOf(st.sel), sp[0] + (right ? 14 : -14), sp[1] - 12, { size: 13, color: C().hi, align: right ? 'left' : 'right', weight: 600 });
  }
  g.restore();
  snapHr(s);
  hrGlows(g);
}
function hrChanged() {
  hrGesture = true;
  clearTimeout(hrSettle);
  hrSettle = setTimeout(() => { hrGesture = false; drawHr(hrS); }, 180);
  drawHr(hrS);
  showReset($('#hrReset'), hrView.k > 1.001);
}
function hrZoomAt(factor, x, y) {
  const f = hrFrame(hrS), c = f.C(x), m = f.M(y);
  hrView.k = clamp(hrView.k * factor, 1, HR_KMAX);
  const cw = (HR_BASE.c1 - HR_BASE.c0) / hrView.k, mh = (HR_BASE.m1 - HR_BASE.m0) / hrView.k;
  hrView.cc = c + cw / 2 - (x - f.L) / f.pw * cw; hrView.mc = m + mh / 2 - (y - f.T) / f.ph * mh;
  clampHr(); hrChanged();
}
function hrZoomTo(c, m, k) { hrView.k = k; hrView.cc = c; hrView.mc = m; clampHr(); hrChanged(); }
function hrTip(i) {
  const c = Ob.gaiaBpRp[i], M = absG(i);
  return `${tipFor(i)}<br>M<sub>G</sub> ${M.toFixed(2).replace('-', '−')} · BP − RP ${c.toFixed(2).replace('-', '−')} · about ${fmtN(Math.round(teffOf(c) / 100) * 100)} K`;
}
function hrNearest(x, y, rad) {
  let best = -1, bd = rad * rad;
  for (const p of hrPts) { const d = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (d < bd) { bd = d; best = p[2]; } }
  return best;
}
function wireHr() {
  const cv = $('#hr');
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const r = cv.getBoundingClientRect(); hrZoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  const ptrs = new Map();
  let start = null, pinch = null, moved = false;
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    moved = false;
    if (ptrs.size === 1) start = { x: e.clientX, y: e.clientY, cc: hrView.cc, mc: hrView.mc };
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; const r = cv.getBoundingClientRect(); pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), k: hrView.k, mx: (a[0] + b[0]) / 2 - r.left, my: (a[1] + b[1]) / 2 - r.top }; }
  });
  cv.addEventListener('pointermove', (e) => {
    if (!ptrs.size && e.pointerType === 'mouse') {
      const r = cv.getBoundingClientRect(), i = hrNearest(e.clientX - r.left, e.clientY - r.top, 9);
      setHover(i);
      if (i >= 0) K.showTip(hrTip(i), e.clientX, e.clientY); else K.hideTip();
      return;
    }
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 2 && pinch) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      moved = true; hrZoomAt(pinch.k * d / pinch.d / hrView.k, pinch.mx, pinch.my);
    } else if (ptrs.size === 1 && start) {
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (hrView.k <= 1.001) return;
      moved = true; cv.style.cursor = 'grabbing'; K.hideTip();
      const f = hrFrame(hrS);
      hrView.cc = start.cc - dx / f.pw * f.cw; hrView.mc = start.mc - dy / f.ph * f.mh; clampHr(); hrChanged();
    }
  });
  const end = (e) => {
    const wasMoved = moved;
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 0) { start = null; cv.style.cursor = ''; }
    if (e.type !== 'pointerup' || wasMoved) return;
    const r = cv.getBoundingClientRect();
    select(hrNearest(e.clientX - r.left, e.clientY - r.top, e.pointerType === 'mouse' ? 9 : 16));
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('pointerleave', () => { if (!ptrs.size) { setHover(-1); K.hideTip(); } });
  cv.addEventListener('dblclick', (e) => { const r = cv.getBoundingClientRect(); hrZoomAt(2, e.clientX - r.left, e.clientY - r.top); });
  cv.addEventListener('keydown', (e) => {
    if (e.key === '+' || e.key === '=') { e.preventDefault(); hrZoomAt(1.5, hrS.w / 2, hrS.h / 2); }
    else if (e.key === '-') { e.preventDefault(); hrZoomAt(1 / 1.5, hrS.w / 2, hrS.h / 2); }
    else if (e.key === '0') { e.preventDefault(); hrZoomTo(2, 6.5, 1); }
  });
  $('#hrIn').addEventListener('click', () => hrZoomAt(2, hrS.w / 2, hrS.h / 2));
  $('#hrOut').addEventListener('click', () => hrZoomAt(0.5, hrS.w / 2, hrS.h / 2));
  $('#hrReset').addEventListener('click', () => hrZoomTo(2, 6.5, 1));
}
const PROJS = ['sky', 'dist', 'hr'];
const PROJ_WORDS = { sky: 'Sky', dist: 'Distance', hr: 'HR diagram' };
const PROJ_LABEL = {
  sky: 'All-sky map in Galactic coordinates. Plus and minus zoom, 0 resets.',
  dist: 'The same objects placed by distance on a log scale, one lane per family; objects without a distance wait in the hatched pile.',
  hr: 'The same stars on the Hertzsprung-Russell diagram: Gaia colour against absolute magnitude, for stars with a parallax better than 5 sigma.',
};
const MORPH_MS = 950;
const proj = { cur: 'sky', anim: null, raf: 0, ticking: false };
const stageLad = { key: '', cv: null, x: new Float32Array(0), y: new Float32Array(0) };
const stageHr = { static: null, key: '', pts: [], snap: null, view: { k: 1, cc: (HR_BASE.c0 + HR_BASE.c1) / 2, mc: (HR_BASE.m0 + HR_BASE.m1) / 2 } };
let cardT = 0;
function stageInsets(s) {
  const wrap = s.cv.parentElement, sw = wrap.querySelector(':scope > .proj-switch'), wide = !phoneQ.matches;
  const key = `${s.w}x${s.h}|${sw ? 1 : 0}`;
  if (s.__insetKey === key) return s.__inset;
  const cr = s.cv.getBoundingClientRect(), hud = wrap.querySelector('.hud');
  const hb = hud && hud.getBoundingClientRect(), pb = sw && sw.getBoundingClientRect();
  const top = hb && hb.height && hb.bottom > cr.top && hb.top < cr.top + 80 ? Math.ceil(hb.bottom - cr.top) + (phoneQ.matches ? 22 : 8) : 20;
  const bottom = pb && pb.height && pb.top < cr.bottom && pb.bottom > cr.bottom - 90 ? Math.ceil(cr.bottom - pb.top) + 6 : wide ? 38 : 8;
  const head = shortQ.matches ? shortRects(s).head : null;
  s.__inset = { top, bottom, left: 4, right: head ? Math.max(LAYER_STRIP, Math.ceil(s.w - head[0]) + SHORT_EDGE) : wide ? LAYER_STRIP : 6, noteRoom: pb && pb.width ? pb.left - cr.left - 16 : s.w - 24 - (wide ? LAYER_STRIP : 0) };
  s.__insetKey = key;
  return s.__inset;
}
const subState = (s, ins) => ({ ctx: s.ctx, cv: s.cv, w: Math.max(10, s.w - ins.left - ins.right), h: Math.max(10, s.h - ins.top - ins.bottom), dpr: s.dpr });
function onStageLadder(fn) {
  if (stageLad.x.length !== N) { stageLad.x = new Float32Array(N); stageLad.y = new Float32Array(N); stageLad.key = ''; }
  const saved = [lx, ly, ladderKey, ladderCv];
  [lx, ly, ladderKey, ladderCv] = [stageLad.x, stageLad.y, stageLad.key, stageLad.cv];
  try { fn(); } finally { stageLad.key = ladderKey; stageLad.cv = ladderCv; [lx, ly, ladderKey, ladderCv] = saved; }
}
function onStageHr(fn) {
  const saved = [hrStatic, hrKey, hrPts, hrSnap, hrGesture], savedView = { ...hrView };
  [hrStatic, hrKey, hrPts, hrSnap, hrGesture] = [stageHr.static, stageHr.key, stageHr.pts, stageHr.snap, false];
  Object.assign(hrView, stageHr.view);
  try { fn(); } finally {
    Object.assign(stageHr, { static: hrStatic, key: hrKey, pts: hrPts, snap: hrSnap });
    [hrStatic, hrKey, hrPts, hrSnap, hrGesture] = saved;
    Object.assign(hrView, savedView);
  }
}
function projNote(g, s, ins, which) {
  let n = 0, all = 0;
  for (let i = 0; i < N; i++) { if (!vis[i]) continue; all++; if (which === 'dist' ? hasDist(i) : onHr(i)) n++; }
  const lines = which === 'dist'
    ? [`${fmtN(n)} of ${fmtN(all)} have a distance`, 'filled: measured · ring: indirect · dotted: weak']
    : [`${fmtN(n)} of ${fmtN(all)} have a Gaia parallax better than 5σ;`, 'only they are on this diagram'];
  const room = ins.noteRoom;
  g.font = K.font(11, 400);
  const brief = which === 'dist' ? [`${fmtN(n)} of ${fmtN(all)}`, 'have a distance'] : [`${fmtN(n)} of ${fmtN(all)} placed`, '(Gaia parallax ≥ 5σ)'];
  const fits = (set) => room >= Math.max(...set.map((l) => g.measureText(l).width)) + 8;
  const under = fits(lines) ? lines : shortQ.matches && fits(brief) ? brief : null;
  if (under) under.forEach((l, k) => text(g, l, 12, s.h - ins.bottom + 16 + k * 14, { size: 11, color: C().ink2, halo: true }));
  else text(g, which === 'dist' ? lines[0] : `${fmtN(n)} of ${fmtN(all)} placed (Gaia parallax ≥ 5σ)`, 12, ins.top - 6, { size: 11, color: C().ink2, halo: true });
}
function drawProjView(s, which) {
  const ins = stageInsets(s), sub = subState(s, ins), g = s.ctx;
  g.clearRect(0, 0, s.w, s.h);
  g.save(); g.translate(ins.left, ins.top);
  if (which === 'dist') onStageLadder(() => drawLadder(sub)); else onStageHr(() => drawHr(sub));
  g.restore();
  projNote(g, s, ins, which);
}
function projPositions(which, s) {
  const x = new Float32Array(N), y = new Float32Array(N), a = new Float32Array(N);
  if (which === 'sky') {
    for (let i = 0; i < N; i++) { x[i] = qx[i]; y[i] = qy[i]; a[i] = vis[i] && Ob.t0[i] != null && Ob.t0[i] <= st.t ? 0.3 + 0.7 * W.w[i] : 0; }
    return { x, y, a };
  }
  const ins = stageInsets(s);
  if (which === 'dist') {
    for (let i = 0; i < N; i++) { x[i] = stageLad.x[i] + ins.left; y[i] = stageLad.y[i] + ins.top; a[i] = vis[i] && hasDist(i) ? 0.9 : 0; }
    return { x, y, a };
  }
  x.fill(NaN);
  for (const [px, py, i] of stageHr.pts) { x[i] = px + ins.left; y[i] = py + ins.top; a[i] = 0.95; }
  return { x, y, a };
}
function projNearest(x, y, rad) {
  const ins = stageInsets(skyS);
  if (proj.cur === 'dist') return nearest(stageLad.x, stageLad.y, x - ins.left, y - ins.top, rad, hasDist);
  let best = -1, bd = rad * rad;
  for (const [px, py, i] of stageHr.pts) { const d = (px + ins.left - x) ** 2 + (py + ins.top - y) ** 2; if (d < bd) { bd = d; best = i; } }
  return best;
}
function copyCanvas(cv) {
  const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height;
  c.getContext('2d').drawImage(cv, 0, 0);
  return c;
}
function drawMorph(s, m) {
  const p = clamp((performance.now() - m.t0) / m.ms, 0, 1), g = s.ctx, phone = s.w < 600;
  g.clearRect(0, 0, s.w, s.h);
  const fa = 1 - smoothstep(0, 1, p / 0.35), ta = smoothstep(0, 1, (p - 0.72) / 0.28);
  if (fa > 0) { g.globalAlpha = fa; g.drawImage(m.fromCv, 0, 0, m.fromW, m.fromH); }
  if (ta > 0) { g.globalAlpha = ta; g.drawImage(m.toCv, 0, 0, m.toW, m.toH); }
  const fly = (1 - smoothstep(0, 1, (p - 0.86) / 0.14)) * smoothstep(0, 1, p / 0.06), A = m.A, B = m.B, r = phone ? 1.6 : 2.1, d = 2 * r;
  if (fly > 0) for (let gi = 0; gi < GROUPS.length; gi++) {
    const bands = [[], [], []];
    for (const i of m.ids[gi]) {
      const e = ease.io(clamp((p - jit[i] * 0.22) / 0.78, 0, 1)), al = A.a[i] + (B.a[i] - A.a[i]) * e;
      if (al < 0.05) continue;
      const x0 = A.x[i], y0 = A.y[i], x1 = B.x[i] === B.x[i] ? B.x[i] : x0, y1 = B.y[i] === B.y[i] ? B.y[i] : y0;
      const bow = Math.sin(Math.PI * e) * (jit[i] - 0.5) * 60 / (Math.abs(x1 - x0) + Math.abs(y1 - y0) + 1);
      bands[al > 0.67 ? 2 : al > 0.34 ? 1 : 0].push(x0 + (x1 - x0) * e - (y1 - y0) * bow, y0 + (y1 - y0) * e + (x1 - x0) * bow);
    }
    g.fillStyle = gcol[gi];
    for (let b = 0; b < 3; b++) {
      const pts = bands[b]; if (!pts.length) continue;
      g.globalAlpha = fly * (0.35 + b * 0.3);
      g.beginPath();
      if (phone) for (let k = 0; k < pts.length; k += 2) g.rect(pts[k] - r, pts[k + 1] - r, d, d);
      else for (let k = 0; k < pts.length; k += 2) { g.moveTo(pts[k] + r, pts[k + 1]); g.arc(pts[k], pts[k + 1], r, 0, 6.283); }
      g.fill();
    }
  }
  g.globalAlpha = 1;
  if (p >= 1) { proj.anim = null; drawSky(s); }
}
function drawProjected(s) {
  if (ext.story && ext.story.chapter && proj.cur !== 'sky') { setProjection('sky', true); return; }
  if (!proj.anim) drawProjView(s, proj.cur);
  else if (proj.ticking || st.playing) drawMorph(s, proj.anim);
}
function markProj() {
  document.querySelectorAll('#projSwitch [data-proj]').forEach((b) => { const on = b.dataset.proj === proj.cur; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
  const z = document.querySelector('#zoomIn')?.parentElement, bar = layerBar('stars');
  if (z && z.hidden !== (proj.cur !== 'sky')) { z.hidden = proj.cur !== 'sky'; if (bar) bar.fit(); }
  const wrap = document.querySelector('#sky')?.parentElement; if (wrap) wrap.classList.toggle('proj-tall', proj.cur !== 'sky');
  const cv = $('#sky'); if (cv) cv.setAttribute('aria-label', PROJ_LABEL[proj.cur]);
  K.hideTip();
}
function morphTick() {
  proj.raf = 0;
  if (!proj.anim || !entered) return;
  proj.ticking = true;
  if (!st.playing) drawSky(skyS);
  proj.ticking = false;
  if (proj.anim) proj.raf = requestAnimationFrame(morphTick);
}
function setProjection(to, instant = false) {
  if (!PROJS.includes(to)) return;
  if (proj.anim) proj.anim = null;
  if (to === proj.cur) { markProj(); return; }
  const s = skyS;
  if (instant || K.reduceMotion || !entered || !s || !s.w) { proj.cur = to; markProj(); if (entered && s) { if (s.cv.getBoundingClientRect().height !== s.h) s.resize(); else drawSky(s); } return; }
  const fromCv = copyCanvas(s.cv), A = projPositions(proj.cur, s), fromW = s.w, fromH = s.h;
  proj.cur = to; markProj();
  if (s.cv.getBoundingClientRect().height !== s.h) s.resize(); else drawSky(s);
  const B = projPositions(to, s), ids = GROUPS.map(() => []);
  for (let i = 0; i < N; i++) if (A.a[i] > 0.04 || B.a[i] > 0.04) ids[grp[i]].push(i);
  proj.anim = { t0: performance.now(), ms: MORPH_MS, A, B, ids, fromCv, fromW, fromH, toCv: copyCanvas(s.cv), toW: s.w, toH: s.h };
  proj.ticking = true; drawSky(s); proj.ticking = false;
  if (!proj.raf) proj.raf = requestAnimationFrame(morphTick);
}
function cycleProjection(dir) { setProjection(PROJS[(PROJS.indexOf(proj.cur) + dir + PROJS.length) % PROJS.length]); }
function wireProjSwitch() {
  const box = $('#projSwitch');
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-proj]'); if (b) setProjection(b.dataset.proj); });
  box.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault(); cycleProjection(d);
    box.querySelector(`[data-proj="${proj.cur}"]`).focus();
  });
  K.onKey('d', (e) => { if (!entered || document.body.dataset.mode !== 'stars') return false; cycleProjection(e.shiftKey ? -1 : 1); });
  K.shell.keyHelp = K.shell.keyHelp || [];
  K.shell.keyHelp.push({ keys: ['D'], label: 'Sky, distance, HR diagram: the same stars', kw: 'projection drop distance hr diagram morph', mode: 'stars', run: () => cycleProjection(1) });
}
const SWITCH_LEADS_FROM = 640, LONG_PILL_FROM = 1040, ROW_STEPS = ['row-k', 'row-i'];
const row = { short: false, terse: false, gain: 0 };
const BACK_LONG = 'Back to the showcase', BACK_SHORT = 'Back';
const backIsLong = () => tonightOn() || (st.preset !== 'nu' && st.selNu < 0 && !scOn());
function terseGain(btn) {
  if (row.gain) return row.gain;
  const g = document.createElement('canvas').getContext('2d');
  g.font = getComputedStyle(btn).font;
  row.gain = Math.ceil(g.measureText(BACK_LONG).width - g.measureText(BACK_SHORT).width);
  return row.gain;
}
function fitRow() {
  const wrap = $('#sky').parentElement, hudL = wrap.querySelector('.hud-l'), hudR = wrap.querySelector('.hud-r'), sw = $('#projSwitch'), W = wrap.clientWidth;
  if (!W) return;
  const lead = !phoneQ.matches && W >= SWITCH_LEADS_FROM;
  if (lead !== (sw.parentElement === hudL)) {
    if (lead) hudL.prepend(sw); else wrap.insertBefore(sw, wrap.querySelector('.hud'));
    skyKey = ''; stageLad.key = '';
    if (entered) redraw();
  }
  const tab = hudR.querySelector('.hb-card'), free = W - (tab && !tab.hidden ? tab.offsetWidth + 8 : 0);
  const short = lead && free < LONG_PILL_FROM;
  if (short !== row.short) { row.short = short; lodKey = ''; if (entered) redraw(); }
  wrap.classList.remove(...ROW_STEPS);
  let terse = false;
  if (!phoneQ.matches) {
    const btn = pill.el.querySelector('button'), gain = terseGain(btn), shown = backIsLong() && btn.textContent === BACK_SHORT ? gain : 0;
    const fits = () => hudL.offsetWidth + shown - (terse ? gain : 0) + 8 + hudR.offsetWidth <= W;
    hudL.style.flex = 'none';
    if (!fits() && backIsLong()) terse = true;
    for (const step of ROW_STEPS) { if (fits()) break; wrap.classList.add(step); }
    hudL.style.flex = '';
  }
  if (terse !== row.terse) { row.terse = terse; lodKey = ''; if (entered) redraw(); }
}
function watchRow() {
  const wrap = $('#sky').parentElement, ro = new ResizeObserver(fitRow);
  [wrap, wrap.querySelector('.hud-r'), pill.el].forEach((e) => ro.observe(e));
  phoneQ.addEventListener('change', fitRow);
  fitRow();
}
const SPIKE_MAG = 18.8;
const pulsesOn = () => st.secPerDay > 0 && !K.reduceMotion;
const tauNow = () => performance.now() / 1000 / st.secPerDay + OFF + T1;
const starR = (m, sk) => clamp(3.4 - (m - 18) * 0.38, 1.3, 4.4) * sk;
function blit(g, bk, spiked, x, y, r, a) {
  const R = r * 3;
  g.globalAlpha = a;
  g.drawImage((spiked ? atlas.spiked : atlas.core)[bk], x - R, y - R, 2 * R, 2 * R);
}
function flickerOf(i, now) {
  const amp = flick.get(i);
  if (!amp || !pulsesOn()) return 1;
  const ph = (i % 97) * 0.37;
  const n = (Math.sin(1.3 * now + ph) + 0.6 * Math.sin(2.9 * now + 2 * ph) + 0.8 * Math.sin(0.7 * now + 3 * ph)) / 2.4;
  return 1 - amp * 0.5 * (1 + n);
}
const scOn = () => (st.preset === 'all' || st.preset === 'tonight') && !(ext.story && ext.story.chapter);
const tonightOn = () => st.preset === 'tonight' && !!tn;
const tn = TND ? TN.createTonight(TND, {
  atlas: () => atlas,
  selected: () => st.selT,
  pick: (k) => { st.selT = k; const r = k >= 0 ? TND.recent[k] : null; st.sel = r && r.inSample != null && r.inSample < N ? r.inSample : -1; lodKey = ''; renderCard(); redraw(); },
  changed: () => { tonightChip(); lodKey = ''; lanPainted.ra = null; renderCard(); redraw(); },
  toMap: () => { const m = $('#sky'); if (m) m.scrollIntoView({ behavior: K.reduceMotion ? 'auto' : 'smooth', block: 'center' }); },
}) : null;
function tonightChip() { const b = document.querySelector('#sPresets [data-p="tonight"]'); if (b && tn) b.textContent = tn.chipLabel(); }
function tonightSample() { return tn ? tn.targets().map((k) => TND.recent[k].inSample).filter((i) => i != null && i < N) : []; }
function runLod(s) {
  const n0 = s.w < 600 ? (scS ? scS.top.phone : 60) : (scS ? scS.top.desktop : 120);
  const key = [s.w, s.h, view.k.toFixed(3), Math.round(view.px), Math.round(view.py), Math.floor(st.t), st.preset, [...st.groupsOn].join(''), st.sel, st.hover, st.showAll, scOn(), n0].join('|');
  if (key === lodKey) return;
  lodKey = key;
  if (!scOn()) { W.tgt.fill(1); accepted = N; }
  else {
    const tgts = tonightOn() ? tonightSample() : [];
    accepted = SC.lodPass(W, { rank, n0, k: view.k, total: N, ok: (i) => vis[i] && Ob.t0[i] != null && Ob.t0[i] <= st.t, x: qx, y: qy, wpx: s.w, hpx: s.h, forced: [st.sel, st.hover, ...tgts], all: st.showAll });
    if (tgts.length) { const set = new Set(tgts.concat([st.sel, st.hover])); for (let i = 0; i < N; i++) if (!set.has(i) && W.tgt[i] > 0.35) W.tgt[i] = 0.35; }
  }
  if (lodFirst) { W.w.set(W.tgt); lodFirst = false; }
  const brief = s.w < 600 || row.short;
  if (pill && tonightOn()) pill.set(tn.pillLabel(), row.terse ? BACK_SHORT : BACK_LONG, 'back');
  else if (pill && st.preset === 'nu') pill.set(brief ? `${fmtN(NUm.NU.n)} alerts` : `${fmtN(NUm.NU.n)} neutrino alerts since 2016 · Rubin dimmed`, brief ? 'Back' : 'Back to the showcase', 'back', true);
  else if (pill && st.selNu >= 0 && NUm.alertOf(st.selNu)) pill.set(brief ? NUm.alertOf(st.selNu).name : `${NUm.alertOf(st.selNu).name} · zoomed to its region`, 'Back', 'back', true);
  else if (pill) {
    const [t, b, m] = SC.pillCopy({ phone: brief, all: st.showAll, guided: !scOn(), accepted, total: N, n0, zoomed: view.k > 1.05 });
    pill.set(t, m === 'back' && row.terse ? BACK_SHORT : b, m);
  }
  K.pingLadder();
}
const LADDER_HOW = { gaia_parallax: 'measured', tns_redshift: 'measured', sdss_specz: 'measured', rr_lyrae_candle: 'indirect', cloud_member: 'indirect', host_galaxy: 'indirect', photo_z: 'weak' };
const lightKm = (i) => (Ob.lookbackGyr && Ob.lookbackGyr[i] != null ? Ob.lookbackGyr[i] * 1e9 : Ob.dist[i] * 3.26156) * K.cosmo.KM_PER_LY;
const hasDist = (i) => Ob.distMethod[i] >= 0 && Ob.dist[i] != null;
let ladderView = { key: null, view: null };
export function ladder() {
  if (!built) return null;
  if (ladderView.key !== lodKey) {
    const d = [];
    for (let i = 0; i < N; i++) if (W.tgt[i] >= 0.5 && vis[i] && hasDist(i)) d.push(lightKm(i));
    d.sort((a, b) => a - b);
    ladderView = { key: lodKey, view: d.length ? [d[Math.floor(0.05 * (d.length - 1))], d[Math.ceil(0.95 * (d.length - 1))]] : null };
  }
  if (st.selNu >= 0 && NUm.alertOf(st.selNu)) return { band: [30 * K.cosmo.KM_PER_LY, K.cosmo.lookbackGyr(3) * 1e9 * K.cosmo.KM_PER_LY], view: ladderView.view, sel: NUm.ladderSel(st.selNu), thread: true };
  const i = st.sel;
  let sel = null;
  if (i >= 0 && i < N && hasDist(i)) {
    const z = Ob.z && Ob.z[i] != null ? Ob.z[i] : null, m = METHODS[Ob.distMethod[i]];
    sel = { km: lightKm(i), comovingKm: z != null && z >= 0.03 ? K.cosmo.comovingLy(z) * K.cosmo.KM_PER_LY : null, z, label: nameOf(i), how: LADDER_HOW[m] || 'indirect', words: METHOD_WORDS[m] || '', note: 'light travel' };
  }
  return { band: [30 * K.cosmo.KM_PER_LY, K.cosmo.lookbackGyr(3) * 1e9 * K.cosmo.KM_PER_LY], view: ladderView.view, sel };
}
export function screenOf(sel) {
  if (sel === undefined && st.selNu >= 0) return nuScreen(st.selNu);
  if (sel && sel.nu != null) return nuScreen(sel.nu);
  if (sel === undefined) sel = st.sel;
  if (!built || !skyS || !skyS.w || !(sel >= 0 && sel < N)) return null;
  let x = NaN, y = NaN;
  if (proj.cur === 'sky') { x = qx[sel]; y = qy[sel]; }
  else {
    const ins = stageInsets(skyS);
    if (proj.cur === 'dist' && hasDist(sel)) { x = stageLad.x[sel] + ins.left; y = stageLad.y[sel] + ins.top; }
    const p = proj.cur === 'hr' ? stageHr.pts.find((q) => q[2] === sel) : null;
    if (p) { x = p[0] + ins.left; y = p[1] + ins.top; }
  }
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > skyS.w || y > skyS.h) return null;
  const r = skyS.cv.getBoundingClientRect();
  return { x: r.left + x, y: r.top + y, color: gcol[grp[sel]], sel };
}
function buildHaze(s) {
  const hw = Math.max(2, Math.ceil(s.w / 2)), hh = Math.max(2, Math.ceil(s.h / 2)), dark = C().dark;
  if (!hazeSmall || hazeSmall.width !== hw || hazeSmall.height !== hh) { hazeSmall = document.createElement('canvas'); hazeSmall.width = hw; hazeSmall.height = hh; }
  const W2 = Math.round(s.w * s.dpr), H2 = Math.round(s.h * s.dpr);
  if (!hazeCv || hazeCv.width !== W2 || hazeCv.height !== H2) { hazeCv = document.createElement('canvas'); hazeCv.width = W2; hazeCv.height = H2; }
  const hg = hazeSmall.getContext('2d');
  hg.setTransform(1, 0, 0, 1, 0, 0); hg.clearRect(0, 0, hw, hh);
  hg.globalCompositeOperation = 'source-over';
  const seen = (i) => vis[i] && Ob.t0[i] != null && Ob.t0[i] <= st.t;
  const LV = 5, er = 1.3 * Math.min(2.2, Math.sqrt(view.k)), ea = dark ? 0.3 : 0.47;
  const hz = [], em = [];
  for (let gi = 0; gi < GROUPS.length; gi++) { hz.push(Array.from({ length: LV }, () => [])); em.push(Array.from({ length: LV }, () => [])); }
  for (let i = 0; i < N; i++) {
    if (!seen(i)) continue;
    const x = qx[i], y = qy[i];
    if (x < -8 || y < -8 || x > s.w + 8 || y > s.h + 8) continue;
    const wi = W.tgt[i], gi = grp[i];
    if (wi < 0.98) hz[gi][Math.min(LV - 1, Math.floor((1 - wi) * LV))].push(x / 2, y / 2);
    if (wi >= 0.02) em[gi][Math.min(LV - 1, Math.floor(wi * LV))].push(x, y);
  }
  for (let gi = 0; gi < GROUPS.length; gi++) {
    hg.fillStyle = hazeCol[gi] || gcol[gi];
    for (let lv = 0; lv < LV; lv++) {
      const pts = hz[gi][lv]; if (!pts.length) continue;
      hg.globalAlpha = 0.35 * (lv + 0.5) / LV;
      hg.beginPath();
      for (let k = 0; k < pts.length; k += 2) hg.rect(pts[k] - 1, pts[k + 1] - 1, 2, 2);
      hg.fill();
    }
  }
  const g = hazeCv.getContext('2d');
  g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0); g.clearRect(0, 0, s.w, s.h);
  g.imageSmoothingEnabled = true;
  g.globalAlpha = dark ? 0.55 : 0.65;
  if (!hazeBlur || hazeBlur.width !== hw || hazeBlur.height !== hh) { hazeBlur = document.createElement('canvas'); hazeBlur.width = hw; hazeBlur.height = hh; }
  const bg = hazeBlur.getContext('2d');
  bg.clearRect(0, 0, hw, hh);
  if (typeof bg.filter === 'string') { bg.filter = 'blur(1.25px)'; bg.drawImage(hazeSmall, 0, 0); bg.filter = 'none'; }
  else { bg.drawImage(hazeSmall, 0, 0); bg.globalAlpha = 0.33; bg.drawImage(hazeSmall, -1, -1); bg.drawImage(hazeSmall, 1, 1); bg.globalAlpha = 1; }
  g.drawImage(hazeBlur, 0, 0, s.w, s.h);
  for (let gi = 0; gi < GROUPS.length; gi++) {
    g.fillStyle = gcol[gi];
    for (let lv = 0; lv < LV; lv++) {
      const pts = em[gi][lv]; if (!pts.length) continue;
      g.globalAlpha = ea * (lv + 0.5) / LV;
      g.beginPath();
      for (let k = 0; k < pts.length; k += 2) { g.moveTo(pts[k] + er, pts[k + 1]); g.arc(pts[k], pts[k + 1], er, 0, 6.283); }
      g.fill();
    }
  }
  g.globalAlpha = 1;
}
let pill = null;
function toggleShowAll() {
  st.showAll = !st.showAll;
  lodKey = '';
  runLod(skyS);
  SC.ripple(W, rankPos, N, st.showAll, performance.now(), skyS.w < 600);
  redraw();
}
function drawStarsOnSky(g, s, sk) {
  const on = pulsesOn(), tau = on ? tauNow() : 0, dark = C().dark, now = performance.now() / 1000, ea = hooks.emberAlpha * wrapAlpha;
  const out = (x, y) => x < -24 || y < -24 || x > s.w + 24 || y > s.h + 24;
  g.globalCompositeOperation = dark ? 'lighter' : 'source-over';
  const fast = [], soft = [];
  let budget = s.w < 600 ? 300 : 1e9;
  const spare = (i) => rankPos[i] >= 120 && budget-- <= 0;
  for (const i of pl.list) {
    if (!vis[i] || Ob.t0[i] == null || Ob.t0[i] > st.t) continue;
    const x = qx[i], y = qy[i]; if (out(x, y)) continue;
    const wi = W.w[i]; if (wi < 0.02) continue;
    const v = on ? SL.pulseLevel(pl, i, tau, st.secPerDay) : 1, r = starR(magOf[i], sk), sp = magOf[i] < SPIKE_MAG;
    if (spare(i)) { soft.push(x, y, r * 0.55, (v < 0 ? 0.8 : 0.22 + 0.78 * v) * ea * wi); continue; }
    if (v < 0) { blit(g, bucket[i], sp, x, y, r, 0.8 * ea * wi); fast.push(x, y, r); continue; }
    blit(g, bucket[i], sp, x, y, r * (0.75 + 0.4 * v), (0.22 + 0.78 * v) * ea * wi);
  }
  g.globalCompositeOperation = 'source-over';
  for (const i of agnList) {
    if (!vis[i] || Ob.t0[i] == null || Ob.t0[i] > st.t) continue;
    const x = qx[i], y = qy[i]; if (out(x, y)) continue;
    const wi = W.w[i]; if (wi < 0.02) continue;
    const v = flickerOf(i, now);
    if (spare(i)) { soft.push(x, y, starR(magOf[i], sk) * 0.5, (0.2 + 0.4 * v) * ea * wi); continue; }
    blit(g, bucket[i], false, x, y, starR(magOf[i], sk) * 0.85, (0.2 + 0.4 * v) * ea * wi);
  }
  const k0 = lb(trT0, st.t - 80), k1 = lb(trT0, st.t + 1e-9);
  const rings = [], dots = [], lite = s.w < 600;
  for (let k = k0; k < k1; k++) {
    const i = trList[k];
    if (!vis[i]) continue;
    const wi = W.w[i]; if (wi < 0.02) continue;
    const x = qx[i], y = qy[i]; if (out(x, y)) continue;
    const age = st.t - Ob.t0[i];
    let tr = tracks.get(i);
    if (tr === undefined) { tr = SL.colourTrack(S, i); tracks.set(i, tr); }
    const fade = Math.exp(-age / 22), young = Math.max(0, 1 - age / 6);
    if (lite && young === 0 && fade < 0.6) { dots.push(x, y, (0.08 + 0.6 * fade) * ea * wi); continue; }
    if (young === 0 && spare(i)) { soft.push(x, y, starR(magOf[i], sk) * 0.5, Math.min(1, 0.08 + 0.6 * fade) * ea * wi); continue; }
    const bk = tr ? SL.bucketOf(SL.trackAt(tr, st.t)) : SL.NB;
    blit(g, bk, young > 0 && magOf[i] < SPIKE_MAG + 1.5, x, y, starR(magOf[i], sk) * (0.7 + 0.7 * fade + 1.3 * young), Math.min(1, 0.08 + 0.6 * fade + 0.4 * young) * ea * wi);
    if (age < 10 && !K.reduceMotion) rings.push(x, y, (3 + age * 2.6) * sk, (1 - age / 10) * wi);
  }
  g.globalCompositeOperation = 'source-over';
  if (soft.length) {
    g.fillStyle = dark ? 'rgb(236,240,255)' : C().ink;
    for (let lvl = 0; lvl < 4; lvl++) {
      g.globalAlpha = 0.15 + 0.25 * lvl; g.beginPath();
      for (let k = 0; k < soft.length; k += 4) { if (Math.min(3, Math.floor(soft[k + 3] * 4)) !== lvl) continue; g.moveTo(soft[k] + soft[k + 2], soft[k + 1]); g.arc(soft[k], soft[k + 1], soft[k + 2], 0, 6.283); }
      g.fill();
    }
    g.globalAlpha = 1;
  }
  if (dots.length) {
    g.fillStyle = dark ? 'rgb(214,226,255)' : C().ink;
    for (const lvl of [0.15, 0.3, 0.5]) {
      g.globalAlpha = lvl; g.beginPath();
      for (let k = 0; k < dots.length; k += 3) { const a = dots[k + 2]; if ((a < 0.2 ? 0.15 : a < 0.4 ? 0.3 : 0.5) === lvl) g.rect(dots[k] - 0.9, dots[k + 1] - 0.9, 1.8, 1.8); }
      g.fill();
    }
    g.globalAlpha = 1;
  }
  g.lineWidth = 1;
  for (let k = 0; k < rings.length; k += 4) {
    g.strokeStyle = dark ? 'rgb(214,226,255)' : C().ink; g.globalAlpha = rings[k + 3] * 0.75 * ea;
    g.beginPath(); g.arc(rings[k], rings[k + 1], rings[k + 2], 0, 6.283); g.stroke();
  }
  g.strokeStyle = C().ink3; g.lineWidth = 0.8;
  for (let k = 0; k < fast.length; k += 3) { g.globalAlpha = 0.7 * ea; g.beginPath(); g.arc(fast[k], fast[k + 1], fast[k + 2] + 3, 0, 6.283); g.stroke(); }
  g.globalAlpha = 1;
}
function drawLadderPulses(g) {
  const on = pulsesOn(), tau = on ? tauNow() : 0;
  g.globalCompositeOperation = C().dark ? 'lighter' : 'source-over';
  const fast = [];
  for (const i of pl.list) {
    if (!vis[i] || Ob.distMethod[i] < 0 || Ob.dist[i] == null) continue;
    const v = on ? SL.pulseLevel(pl, i, tau, st.secPerDay) : 1;
    if (v < 0) { blit(g, bucket[i], false, lx[i], ly[i], 2.6, 0.75); fast.push(i); continue; }
    blit(g, bucket[i], false, lx[i], ly[i], 2 + 1.6 * v, 0.25 + 0.7 * v);
  }
  g.globalCompositeOperation = 'source-over';
  g.strokeStyle = C().ink3; g.lineWidth = 0.8; g.globalAlpha = 0.7;
  for (const i of fast) { g.beginPath(); g.arc(lx[i], ly[i], 6.5, 0, 6.283); g.stroke(); }
  g.globalAlpha = 1;
}
let hrSnap = null;
function hrGlows(g) {
  const on = pulsesOn(), tau = on ? tauNow() : 0, dark = C().dark;
  g.globalCompositeOperation = dark ? 'lighter' : 'source-over';
  for (const p of hrPts) {
    const i = p[2]; if (!pl.P[i]) continue;
    const v = on ? SL.pulseLevel(pl, i, tau, st.secPerDay) : 1;
    if (v < 0) continue;
    blit(g, bucket[i], false, p[0], p[1], 3 + 2.5 * v, dark ? 0.2 + 0.6 * v : 0.12 + 0.35 * v);
  }
  g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
}
function snapHr(s) {
  const c = s.ctx.canvas;
  if (!hrSnap || hrSnap.width !== c.width || hrSnap.height !== c.height) { hrSnap = document.createElement('canvas'); hrSnap.width = c.width; hrSnap.height = c.height; }
  const h = hrSnap.getContext('2d'); h.clearRect(0, 0, c.width, c.height); h.drawImage(c, 0, 0);
}
function drawHrPulse(s) {
  if (!s.w || !entered) return;
  const c = s.ctx.canvas;
  if (!hrSnap || hrSnap.width !== c.width || hrSnap.height !== c.height || hrGesture) { drawHr(s); return; }
  const g = s.ctx;
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height); g.drawImage(hrSnap, 0, 0); g.restore();
  hrGlows(g);
}
const onScreen = { sky: true, ladder: false, hr: false };
let pulseRaf = 0;
function pulseTick() {
  pulseRaf = 0;
  if (!entered || !pulsesOn() || document.hidden) return;
  const c0 = performance.now();
  inPulse = true;
  if (!st.playing) { if (onScreen.sky) drawSky(skyS); if (onScreen.ladder) drawLadder(ladS); }
  inPulse = false;
  if (onScreen.hr) drawHrPulse(hrS);
  K.pushPerf(perf.pulse || (perf.pulse = []), performance.now() - c0);
  if (onScreen.sky || onScreen.ladder || onScreen.hr) pulseRaf = requestAnimationFrame(pulseTick);
}
function startPulses() { if (!pulseRaf && entered && pulsesOn()) pulseRaf = requestAnimationFrame(pulseTick); }
function pulseCaption() {
  const el = $('#sPulseCap'); if (!el) return;
  const n = pl.list.length, own = pl.list.filter((i) => pl.own[i]).length;
  if (K.reduceMotion) { el.textContent = `${fmtN(n)} periodic stars shown steady: your system asks for reduced motion.`; return; }
  if (!st.secPerDay) { el.textContent = `Pulsing off. ${fmtN(n)} stars have a known period.`; return; }
  el.textContent = `1 day = ${st.secPerDay} s · relative rhythms are real · ${fmtN(n)} stars pulse at their own period, shaped by their own folded light curve (${fmtN(own)}) or their family's average (${fmtN(n - own)}). A ring: too fast to show (over 3 per second).`;
}
function hrLegend() {
  const shapes = { circle: '<circle cx="7" cy="7" r="4.2"/>', diamond: '<path d="M7 2 12 7 7 12 2 7z"/>', triangle: '<path d="M7 2 12 11 2 11z"/>', square: '<rect x="3" y="3" width="8" height="8"/>', ring: '<circle cx="7" cy="7" r="3.6" fill="none" stroke-width="1.8"/>' };
  const fams = new Set();
  for (let i = 0; i < N; i++) if (Ob.gaiaPlx[i] != null && Ob.gaiaPlxErr[i] && Ob.gaiaPlx[i] / Ob.gaiaPlxErr[i] >= 5 && Ob.gaiaBpRp[i] != null && Ob.gaiaG[i] != null) fams.add(Ob.fam[i]);
  $('#hrLegend').innerHTML = [...fams].sort((a, b) => a - b).map((fi) => {
    const sh = HR_SHAPES[FKEY[fi]] || 'circle', col = gcol[famGroup[fi]];
    return `<span class="k"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" style="fill:${col};stroke:${col}">${shapes[sh]}</svg>${esc(FAM[fi].label)}</span>`;
  }).join('') + `<span class="k"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" style="fill:none;stroke:${hrGold}"><circle cx="7" cy="7" r="4.5" stroke-width="1.3"/><circle cx="7" cy="7" r="1.2" style="fill:${hrGold}"/></svg>the Sun</span>`;
}

const nuHere = () => proj.cur === 'sky' && !tonightOn() && !storyOn();
const layerState = () => [proj.cur, st.preset, storyOn(), NUm.NU.ready, st.nuOn, Math.floor(st.t)].join('|');
let layerKey = '';
function syncLayers() {
  const bar = layerBar('stars');
  if (!bar) return;
  layerKey = layerState();
  GROUPS.forEach((gp, gi) => {
    const n = inView[gi], all = inAll[gi], src = n === all ? `${fmtN(all)} objects` : n ? `${fmtN(n)} of ${fmtN(all)} in this view` : `none of ${fmtN(all)} in this view`;
    bar.set('g' + gi, { on: st.groupsOn.has(gi) && n > 0, src });
    bar.rows.find((r) => r.dataset.layer === 'g' + gi).title = `${gp.short || gp.label} · ${src}: ${gp.fams.map((k) => FAM[FKEY.indexOf(k)].label).join(', ')}. Alt-click to show only this.`;
  });
  const ready = NUm.NU.ready, here = nuHere();
  bar.set('nu', {
    on: ready && here && st.nuOn, off: !ready || !here,
    src: !ready ? 'IceCube alerts not loaded' : !here ? 'not on this view' : st.preset === 'nu' ? `${fmtN(NUm.NU.n)} IceCube alerts since 2016` : `${fmtN(NUm.recent(nuEnd()).length)} IceCube alerts, last ${NUm.NU.recentDays} days`,
  });
}
function leavePreset() { stopTour(); st.preset = 'all'; st.pred = null; markPresets(); }
function onLayer(id, want, { only }) {
  if (id === 'nu') {
    st.nuOn = want;
    if (!st.nuOn && st.selNu >= 0) { st.selNu = -1; K.setUrl({ nu: null }); }
    legend(); renderCard(); redraw(); K.pingLadder();
    return;
  }
  const gi = +id.slice(1), live = GROUPS.map((_, k) => k).filter((k) => st.groupsOn.has(k) && inView[k] > 0), widen = !!st.pred && !inView[gi];
  if (widen) { leavePreset(); st.groupsOn = new Set(only ? [gi] : [...live, gi]); }
  else if (only) st.groupsOn = new Set([gi]);
  else if (want) st.groupsOn.add(gi);
  else if (live.length > 1) st.groupsOn.delete(gi);
  else return;
  applyFilter(); legend(); redraw();
  if (widen) { census(); renderCard(); }
}
function legend() {
  syncLayers();
  const wd = $('#sNuWd'), hist = NUm.NU.ready && st.preset === 'nu';
  wd.hidden = !hist;
  wd.classList.toggle('on', st.nuWd); wd.setAttribute('aria-pressed', String(st.nuWd));
  wd.title = 'Alerts IceCube retracted or later called background';
  wd.textContent = hist ? `Withdrawn alerts ${fmtN(NUm.NU.A.filter((a) => !a.ok).length)}` : '';
  hrLegend();
  $('#sBandLegend').innerHTML = BANDS.map((b) => `<span class="k"><span class="sw sq" style="background:${C().band[b]}"></span>${b}</span>`).join('') + `<span class="k"><span class="sw" style="background:${C().gold}"></span>this sample's alerts per night</span><span class="k"><span class="sw sq" style="background:${C().line}"></span>no data</span>`
    + `<span class="k"><span class="sw ring" style="border-color:${gcol[0]}"></span>got fainter</span><span class="k"><span class="sw ring" style="border-color:${C().hi}"></span>selected</span>`;
}

function census() {
  const rows = FAM.map((fm, fi) => {
    let n = 0, lc = 0, di = 0, pe = 0;
    for (let i = 0; i < N; i++) if (Ob.fam[i] === fi) { n++; if (Ob.lc[i] >= 0) lc++; if (Ob.distMethod[i] >= 0) di++; if (Ob.period[i]) pe++; }
    return { fi, fm, n, lc, di, pe };
  });
  const mx = Math.sqrt(Math.max(...rows.map((r) => r.n)));
  $('#census').innerHTML = rows.map((r) => {
    const w = (v) => (Math.sqrt(v) / mx * 78).toFixed(1) + "%";
    return `<button type="button" class="nm${st.preset === 'fam-' + r.fi ? ' on' : ''}" data-f="${r.fi}" title="${esc(r.fm.blurb)}">${esc(r.fm.label)}</button>
      <div class="bar"><span class="tot" style="width:${w(r.n)};background:${gcol[famGroup[r.fi]]}"></span><span class="n" style="left:calc(${w(r.n)} + 8px)">${fmtN(r.n)}</span>
      <span class="ov" style="top:13px;width:${w(r.lc)}"></span><span class="ov" style="top:15.5px;width:${w(r.di)};opacity:.55"></span><span class="ov" style="top:18px;width:${w(r.pe)};opacity:.3"></span></div>`;
  }).join('');
  $('#census').querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => {
    const fi = +b.dataset.f;
    if (st.preset === 'fam-' + fi) { runPreset('all'); return; }
    st.preset = 'fam-' + fi; st.pred = (i) => Ob.fam[i] === fi; st.groupsOn = new Set(GROUPS.map((_, i) => i));
    markPresets(); applyFilter(); legend(); census(); redraw();
  }));
}

const PRESETS = [
  { id: 'all', label: 'Everything', pred: null },
  ...(TND ? [{ id: 'tonight', label: 'Tonight', pred: null }] : []),
  { id: 'puls', label: 'Pulsating stars', pred: (i) => grp[i] === 0 },
  { id: 'expl', label: 'Explosions', pred: (i) => grp[i] === 2 },
  { id: 'bh', label: 'Black holes', pred: (i) => grp[i] === 3 },
  { id: 'ddf', label: 'Deep drilling fields', pred: (i) => Ob.reason[i] > 0 && Ob.reason[i] < 6 },
  { id: 'halo', label: 'Halo RR Lyrae', pred: (i) => FKEY[Ob.fam[i]] === 'rrlyr' && Ob.dist[i] > 10000 },
  { id: 'far', label: 'Farthest 20', pred: null, top: (a, b) => (Ob.dist[b] || 0) - (Ob.dist[a] || 0) },
  { id: 'near', label: 'Nearest 20', pred: null, top: (a, b) => (Ob.dist[a] || 1e99) - (Ob.dist[b] || 1e99) },
  { id: 'tour', label: 'Tour', pred: null },
  { id: 'nu', label: 'Neutrinos since 2016', pred: null },
];
function markPresets() { $('#sPresets').querySelectorAll('.btn').forEach((x) => { x.classList.toggle('on', x.dataset.p === st.preset); x.setAttribute('aria-pressed', String(x.dataset.p === st.preset)); }); }
function runPreset(id) {
  stopTour();
  st.selT = -1;
  if (id === 'tonight' || st.preset === 'tonight') { st.sel = -1; lodKey = ''; lanPainted.ra = null; }
  if (id === 'tonight' || id === 'all' || id === 'nu') { if (st.selNu >= 0) K.setUrl({ nu: null }); st.selNu = -1; }
  if (id === 'nu') { st.nuOn = true; setProjection('sky', true); resetView(); }
  lodKey = '';
  if (id === 'tonight') { setPlay(false); st.tween = null; st.t = T1 - 0.5; emberN = -1; }
  const p = PRESETS.find((x) => x.id === id);
  st.preset = id; st.groupsOn = new Set(GROUPS.map((_, i) => i));
  if (p.top) { const idx = Array.from({ length: N }, (_, i) => i).filter((i) => Ob.dist[i] != null && Ob.distMethod[i] >= 0).sort(p.top).slice(0, 20); const set = new Set(idx); st.pred = (i) => set.has(i); }
  else st.pred = p.pred;
  markPresets(); applyFilter(); legend(); census();
  if (id === 'tour' || id === 'tonight') setProjection('sky', true);
  if (id === 'tour') startTour();
  renderCard(); redraw();
}

function startTour() {
  const list = S.featured.map((f) => f.o).filter((o) => Ob.lc[o] >= 0);
  let k = 0;
  const step = () => {
    const o = list[k++ % list.length];
    select(o, { keepTour: true });
    st.t = clamp(Ob.t0[o] + Math.min(20, (Ob.t1[o] - Ob.t0[o]) / 2), T0, T1);
    emberN = -1;
    if (!K.reduceMotion) setPlay(true);
  };
  step();
  st.tour = setInterval(step, 20000);
  const stop = (e) => { if (e && e.isTrusted && st.tour && !(e.target instanceof Element && e.target.closest('[data-p="tour"]'))) { stopTour(); runPresetMark(); } };
  st.tourStop = stop;
  ['pointerdown', 'keydown', 'wheel'].forEach((ev) => document.addEventListener(ev, stop, { capture: true, once: false }));
}
function runPresetMark() { if (st.preset === 'tour') { st.preset = 'all'; markPresets(); } }
function stopTour() {
  if (st.tour) clearInterval(st.tour);
  st.tour = null;
  if (st.tourStop) ['pointerdown', 'keydown', 'wheel'].forEach((ev) => document.removeEventListener(ev, st.tourStop, { capture: true }));
  st.tourStop = null;
}

function select(i, opts = {}) {
  if (!opts.keepTour) stopTour();
  const was = st.sel;
  st.sel = i;
  if (st.selNu >= 0) { st.selNu = -1; K.setUrl({ nu: null }); lodKey = ''; }
  if (i !== was) pulseRibbon(i);
  K.setUrl({ obj: i >= 0 ? Ob.id[i] : null });
  renderCard(); redraw();
}

const SINGULAR = { rrlyr: 'RR Lyrae star', ceph: 'Cepheid', dsct: 'Delta Scuti star', lpv: 'Long-period variable', ecl: 'Eclipsing binary', active: 'Flaring star', yso: 'Young star', cv: 'Cataclysmic variable', star: 'Variable star', sn: 'Supernova', sncand: 'Supernova candidate', tde: 'Star torn by a black hole', agn: 'Feeding black hole', unk: 'Unclassified transient' };
const FIELD = ['', 'in COSMOS', 'in EDFS', 'in ECDFS', 'in XMM-LSS', 'in ELAIS-S1', ''];
function humanName(i) { return Ob.name[i] ? `${Ob.name[i]}` : `${SINGULAR[FKEY[Ob.fam[i]]]} ${FIELD[Ob.reason[i]] || 'in the wide survey'}`.trim(); }
function fmtPer(d) { const h = d * 24; return h < 48 ? `${Math.floor(h)} h ${Math.round((h % 1) * 60)} min` : `${d.toFixed(1)} days`; }
function fmtAgo(gyr) { if (gyr == null) return ''; const y = gyr * 1e9; return y >= 1e9 ? `${(y / 1e9).toFixed(1)} billion years` : y >= 1e6 ? `${Math.round(y / 1e6)} million years` : `${fmtN(Math.round(y))} years`; }
function hookOf(i) {
  const k = FKEY[Ob.fam[i]], d = Ob.dist[i], P = Ob.period[i], lb = Ob.lookbackGyr ? Ob.lookbackGyr[i] : null, cat = catOf(i);
  const where = d ? fmtPc(d) + ' away' : '';
  if (k === 'rrlyr') return `a giant star ${where || 'in the halo'}, pulsing every ${P ? fmtPer(P) : 'half a day'}`;
  if (k === 'ecl') return `two stars eclipsing each other${P ? ' every ' + fmtPer(P) : ''}${where ? ', ' + where : ''}`;
  if (k === 'ceph') return `a pulsating supergiant${P ? ', period ' + fmtPer(P) : ''}`;
  if (k === 'dsct') return `a star ringing every ${P ? fmtPer(P) : 'few hours'}`;
  if (k === 'lpv') return `a cool giant that swells and fades${P ? ' over ' + fmtPer(P) : ''}`;
  if (k === 'active') return `a small red star that flares${where ? ', ' + where : ''}`;
  if (k === 'cv') return 'a white dwarf eating its companion';
  if (k === 'sn' || k === 'sncand') return `${cat.replace('TNS ', '') || 'a stellar explosion'}${lb ? `; light left ${fmtAgo(lb)} ago` : where ? ', ' + where : ''}`;
  if (k === 'tde') return `a star torn apart by a black hole${lb ? `; light ${fmtAgo(lb)} old` : ''}`;
  if (k === 'agn') return `a feeding black hole${lb ? `; light ${fmtAgo(lb)} old` : ''}`;
  if (Ob.sdssClass && Ob.sdssClass[i] === 'QSO') return `labelled a transient, but its spectrum says quasar${lb ? ` (${fmtAgo(lb)})` : ''}`;
  return `something that changed ${Ob.nDet[i]} times${where ? ', ' + where : '; no distance yet'}`;
}
const SC_KEYS = ['rare', 'outburst', 'bright', 'extreme', 'spectrum', 'odd', 'fresh'];
const SC_W = { rare: 1, outburst: 0.8, bright: 0.8, extreme: 0.9, spectrum: 0.6, odd: 0.9, fresh: 0.15 };
const cut28 = (t) => t.length > 28 ? t.slice(0, 27) + '…' : t;
function compsOf(i) {
  const f = scS && scS.facts[String(i)];
  if (f && f.c) return Object.fromEntries(SC_KEYS.map((k, n) => [k, f.c[n] / 255]));
  const why = scS ? scS.why[i] : 0;
  return Object.fromEntries(SC_KEYS.map((k) => [k, why & (1 << scS?.whyBits.indexOf(k)) ? 0.6 : 0]));
}
function chipsFor(i) {
  if (!scS) return [];
  const f = scS.facts[String(i)] || {}, c = compsOf(i), out = [];
  const cat = catOf(i), fk = FKEY[Ob.fam[i]];
  if (c.rare >= 0.5) {
    const label = f.rareLabel && !FKEY.includes(f.rareLabel) ? f.rareLabel : famLabel(i);
    out.push([c.rare * SC_W.rare, f.rareOf > 1 && f.rareOf <= 9 ? `Rare: 1 of ${f.rareOf} ${label} here` : `Rare: ${label}`]);
  }
  if (c.outburst >= 0.5) out.push([c.outburst * SC_W.outburst, (f.jump || 0) / 2 >= (f.amp || 0) / 3 && f.jumpDays ? `+${f.jump.toFixed(1)} mag in ${f.jumpDays} night${f.jumpDays > 1 ? 's' : ''}` : `Swings ${(f.amp || 0).toFixed(1)} mag`]);
  if (f.reach != null && f.reach <= 19 && (f.reachBand === 'g' || f.reachBand === 'r')) out.push([c.bright * SC_W.bright, `${f.reachBand} ${f.reach.toFixed(1)} · ${f.reach <= 17.5 ? '20' : '30'} cm scope`]);
  if (c.extreme >= 0.5 && f.extreme) out.push([c.extreme * SC_W.extreme, f.extreme === 'farthest' ? (Ob.lookbackGyr[i] ? `Farthest 1%: ${Ob.lookbackGyr[i].toFixed(1)} Gyr light` : 'Farthest 1%') : f.extreme === 'nearest' ? 'Nearest 20' : 'Fastest 1%']);
  if (c.spectrum >= 0.5) out.push([c.spectrum * SC_W.spectrum, cat.startsWith('TNS ') ? `TNS spectrum: ${cat.slice(4)}` : 'On TNS']);
  if (c.odd >= 0.5) out.push([c.odd * SC_W.odd, f.odd === 'qso' ? 'Doesn’t fit: QSO spectrum' : f.odd === 'star' ? 'Doesn’t fit: star spectrum' : 'Doesn’t fit: mixed tags']);
  if (c.fresh >= 0.5 && Ob.t1[i] != null) out.push([c.fresh * 0.5, `New: seen ${fmtDs(Ob.t1[i])}`]);
  return out.filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]).map((x) => cut28(x[1]));
}
function scoreLine(i) {
  if (!scS) return '';
  const c = compsOf(i);
  const parts = SC_KEYS.map((k) => `${k} ${c[k].toFixed(2)}`).join(' · ');
  return `<div class="note scoreline">Unusualness ${scS.score[i]} of 100 · #${fmtN(rankPos[i] + 1)} of ${fmtN(N)} tonight · <details><summary>How it’s scored</summary><p>${parts}. Each object gets 0–1 for rarity, outburst, brightness, extremes, a spectrum on TNS and not fitting its label. Its best three count (full, half, quarter), plus a little for being new. A fifth of the places go to objects seen in the last three nights.</p></details></div>`;
}
function renderCard() {
  const body = $('#sCardBody');
  cardPlots = [];
  if (tonightOn()) {
    if (st.selT >= 0) cardPlots = tn.renderTarget(body, st.selT); else tn.renderList(body);
    return;
  }
  if (st.selNu >= 0 && NUm.alertOf(st.selNu)) { body.innerHTML = NUm.cardHtml(st.selNu, { now: nuNow(), all: st.nuAll }); wireNuCard(body); if (!NUm.NU.threads) { const k = st.selNu; NUm.loadThreads().then(() => { if (st.selNu === k) renderCard(); redraw(); }, () => {}); } return; }
  if (st.preset === 'nu' && NUm.NU.ready) { body.innerHTML = NUm.historyHtml(); wireNuCard(body); return; }
  const i = st.sel;
  if (i < 0 && scS && !st.cardStories) {
    const top = [];
    const bestCount = new Map();
    for (let q = 0; q < rank.length && top.length < 8; q++) {
      const o = rank[q]; if (W.tgt[o] < 0.5 || !vis[o]) continue;
      const b = chipsFor(o)[0] || '';
      if ((bestCount.get(b) || 0) >= 2) continue;
      bestCount.set(b, (bestCount.get(b) || 0) + 1); top.push(o);
    }
    body.innerHTML = `<h3 class="ph">Most unusual right now</h3>
      <p class="cap">Chosen tonight from ${fmtN(N)} objects by rarity, outbursts, brightness, extremes and freshness.</p>
      ${st.nuOn && NUm.NU.ready ? `${NUm.listHtml(nuEnd())}<p class="nu-k">Rubin alerts</p>` : ''}
      <ul class="hooks">${top.map((o) => `<li><button type="button" data-pick="${o}"><span class="sw" style="background:${gcol[grp[o]]}"></span><b>${esc(humanName(o))}</b>${SC.chipsHtml(chipsFor(o).slice(0, 2))}</button></li>`).join('')}
      <li><button type="button" class="solo" data-stories="1"><b class="lk">Objects from the stories ${icon('next')}</b></button></li></ul>`;
    body.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => select(+b.dataset.pick)));
    body.querySelector('[data-stories]').addEventListener('click', () => { st.cardStories = true; renderCard(); });
    wireNuCard(body);
    return;
  }
  if (i < 0) {
    const feats = [...new Set([...Object.values(S.stories || {}).map((x) => x.o), ...S.featured.map((f) => f.o)])];
    body.innerHTML = `<h3 class="ph">Pick an object</h3>
      <p class="cap">Tap a spark or ember on the sky, a marker on the distance ladder or a star in the HR diagram, or search a name. Some objects worth meeting:</p>
      <ul class="hooks">${feats.map((o) => `<li><button type="button" data-pick="${o}"><span class="sw" style="background:${gcol[grp[o]]}"></span><b>${esc(humanName(o))}</b><span>${esc(hookOf(o))}</span></button></li>`).join('')}${scS ? `<li><button type="button" data-back="1"><b class="lk">${icon('back')}Most unusual right now</b></button></li>` : ''}</ul>`;
    body.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => select(+b.dataset.pick)));
    const back = body.querySelector('[data-back]'); if (back) back.addEventListener('click', () => { st.cardStories = false; renderCard(); });
    return;
  }
  const fe = featuredBy.get(i);
  const facts = [];
  const f1 = (v, d = 1) => v == null ? '—' : (+v).toFixed(d);
  facts.push(['RA, Dec', `${f1(Ob.ra[i], 3)}°, ${f1(Ob.dec[i], 3)}°`]);
  facts.push(['Galactic l, b', `${f1(Ob.l[i], 1)}°, ${f1(Ob.b[i], 1)}°`]);
  facts.push(['Seen', `${fmtDs(Ob.t0[i])} – ${fmtD(Ob.t1[i])}`]);
  facts.push(['Detections', `${fmtN(Ob.nDet[i])}`]);
  const mm = Ob.meanMag[i].map((m, k) => m == null ? null : `${BANDS[k]} ${m.toFixed(1)}`).filter(Boolean).join(' · ');
  facts.push(['Mean magnitude', mm || '—']);
  if (Ob.gaiaG[i] != null) facts.push(['Gaia DR3', `G ${f1(Ob.gaiaG[i], 2)}${Ob.gaiaBpRp[i] != null ? ` · BP−RP ${f1(Ob.gaiaBpRp[i], 2)}` : ''} <small>(match ${f1(Ob.gaiaSep[i], 2)}″)</small>`]);
  if (Ob.distMethod[i] >= 0 && Ob.dist[i] != null) {
    const lbi = Ob.lookbackGyr ? Ob.lookbackGyr[i] : null;
    const ago = lbi != null ? fmtAgo(lbi) : fmtAgo(Ob.dist[i] * 3.2616e-9);
    facts.push(['Distance', `${fmtPc(Ob.dist[i])} <small>${lbi != null ? 'luminosity distance, ' : ''}${esc(METHOD_WORDS[METHODS[Ob.distMethod[i]]] || '')}${Ob.distLo[i] != null ? `, ${fmtPc(Ob.distLo[i])}–${fmtPc(Ob.distHi[i])}` : ''}; light left it ${ago} ago</small>`]);
  }
  else facts.push(['Distance', '<small>unknown: no Gaia match, no redshift</small>']);
  if (Ob.period[i]) facts.push(['Period', `${Ob.period[i].toFixed(Ob.period[i] < 10 ? 5 : 2)} d <small>${esc(Ob.periodSrc[i] || 'Gaia DR3')}</small>`]);
  const pr = fe && fe.periodRubin && fe.periodRubin.reliable ? fe.periodRubin : null;
  const prLine = pr ? (pr.vsGaia === 'agrees' ? `Rubin alone finds ${pr.period.toFixed(5)} d (agrees).` : pr.vsGaia === 'half' ? `Rubin alone finds ${pr.period.toFixed(5)} d, half the Gaia period: two eclipses per orbit.` : `Rubin alone finds ${pr.period.toFixed(5)} d, a different, probably aliased period.`) : '';
  const isTrans = ['sn', 'sncand', 'tde', 'cv', 'agn', 'unk'].includes(FKEY[Ob.fam[i]]);
  body.innerHTML = `
    ${cardHead({ name: nameOf(i), sw: gcol[grp[i]], cls: esc(famLabel(i)), note: esc(catOf(i)), chips: SC.chipsHtml(chipsFor(i)), how: howOf(i), prov: provText(i), ladder: ladderLine(i), links: outLinks(i) })}
    ${Ob.lc[i] >= 0 ? `<h4>Light curve</h4>
    <p class="cap">${st.lcMode === 'flux' ? 'Difference flux in nJy: how much brighter (above 0) or fainter (below) than the reference image; this is what Rubin alerts on.' : 'Apparent AB magnitude of the total (science-image) flux.'}${fe ? ' Hollow points: forced photometry, including nights without a detection.' : ''} The upright line is the date on the time track.</p>
    <div class="seg sm" role="group" aria-label="Light-curve units"><button class="btn${st.lcMode === 'flux' ? ' on' : ''}" type="button" data-lc="flux">Flux</button><button class="btn${st.lcMode === 'mag' ? ' on' : ''}" type="button" data-lc="mag">Magnitude</button></div>
    <canvas class="slc"></canvas>` : '<p class="cap">No light curve was fetched for this object; only its sample alerts (sparks) are on the map.</p>'}
    ${scoreLine(i)}
    <p class="cap">${esc(FAM[Ob.fam[i]].blurb)}. Rubin object ${esc(Ob.id[i])}.</p>
    <dl>${facts.map(([k, v]) => `<div style="grid-column:span ${v.length > 40 ? 3 : 1}"><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    ${Ob.period[i] && Ob.lc[i] >= 0 ? `<h4>Folded on the period</h4><p class="cap">Folded on ${Ob.period[i].toFixed(5)} d from ${esc(Ob.periodSrc[i] || 'Gaia DR3')} (2014–2017 data); one stave per band, each scaled to its own range, two cycles shown. Rubin's 2026 points still line up. ${prLine}</p><canvas class="sfold"></canvas>` : ''}
    ${fe ? `<h4>Stamps</h4><p class="cap">Alert ${esc(fe.diaSourceId)}, ${fmtD(fe.stampT)}, ${fe.stampPx[0]} × ${fe.stampPx[1]} px at 0.2″/px.</p>
    <div class="stamps sm"><figure><span class="im"><img src="${fe.stamps.science}" alt="Science stamp"></span><figcaption><b>Science</b></figcaption></figure><div class="op">−</div><figure><span class="im"><img src="${fe.stamps.template}" alt="Template stamp"></span><figcaption><b>Template</b></figcaption></figure><div class="op">=</div><figure><span class="im"><img src="${fe.stamps.difference}" alt="Difference stamp"></span><figcaption><b>Difference</b></figcaption></figure></div>` : ''}
    <div class="legend">${BANDS.map((b) => `<span class="k"><span class="sw" style="background:${C().band[b]}"></span>${b}</span>`).join('')}</div>`;
  body.querySelectorAll('[data-lc]').forEach((b) => b.addEventListener('click', () => { st.lcMode = b.dataset.lc; renderCard(); }));
  if (Ob.lc[i] >= 0) cardPlots.push(setupCanvas(body.querySelector('.slc'), (s) => drawLc(s, i, fe, isTrans)));
  cardT = st.t;
  if (body.querySelector('.sfold')) cardPlots.push(setupCanvas(body.querySelector('.sfold'), (s) => drawFold(s, i, fe)));
  if (ext.story) ext.story.cardToys(body, i);
}
const howOf = (i) => (hasDist(i) ? LADDER_HOW[METHODS[Ob.distMethod[i]]] || 'indirect' : 'none');
const builtOn = () => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(S.meta.built || ''); return m ? `${+m[3]} ${MON[+m[2] - 1]} ${m[1]}` : ''; };
function provText(i) {
  const method = hasDist(i) ? METHOD_WORDS[METHODS[Ob.distMethod[i]]] || '' : 'no Gaia match, no redshift';
  const label = catOf(i) ? `label from ${esc(catOf(i).split(' ')[0])}, a crossmatch that can be wrong` : 'label from Fink tags, which can be wrong';
  const built = builtOn();
  return `${esc(method)} · ${label} · nightly, Rubin alerts via Fink${built ? `, as of ${built}` : ''}`;
}
function lightWords(i) {
  const lbi = Ob.lookbackGyr ? Ob.lookbackGyr[i] : null, ly = lbi != null ? lbi * 1e9 : Ob.dist[i] * 3.26156;
  if (ly >= 1e9) return `${(ly / 1e9).toFixed(1)} Gyr of light`;
  if (ly >= 1e6) return `${fmtN(Math.round(ly / 1e6))} million years of light`;
  const q = ly >= 1e4 ? 1000 : ly >= 100 ? 10 : 1;
  return `${fmtN(Math.round(ly / q) * q)} years of light`;
}
function ladderLine(i) {
  if (!hasDist(i)) return 'Not on the ladder yet.';
  const how = howOf(i), method = METHOD_WORDS[METHODS[Ob.distMethod[i]]] || '';
  return `<b>${lightWords(i)}</b> (${fmtPc(Ob.dist[i])}) · ${how}${method ? `, ${esc(method)}` : ''}`;
}
function outLinks(i) {
  const out = [];
  const tns = /^(?:SN|AT|TDE)\s?(\d{4}[a-z]+)$/.exec(Ob.name[i] || '');
  if (tns) out.push({ label: 'TNS', href: `https://www.wis-tns.org/object/${encodeURIComponent(tns[1])}` });
  if (Ob.ra[i] != null && Ob.dec[i] != null) out.push({ label: 'SIMBAD', href: `https://simbad.cds.unistra.fr/simbad/sim-coo?Coord=${Ob.ra[i].toFixed(5)}%20${Ob.dec[i] >= 0 ? '%2B' : '-'}${Math.abs(Ob.dec[i]).toFixed(5)}&CooFrame=ICRS&Radius=5&Radius.unit=arcsec` });
  out.push({ label: 'Fink', href: 'https://lsst.fink-broker.org/' });
  return out;
}
function pctl(a, p) { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))]; }
function drawLc(s, i, fe, isTrans) {
  if (!s.w) return;
  const g = s.ctx; g.clearRect(0, 0, s.w, s.h);
  const lc = S.lcs[Ob.lc[i]], mag = st.lcMode === 'mag';
  const pts = [];
  for (let k = 0; k < lc.t.length; k++) {
    if (mag) { if (lc.s[k] > 0) pts.push([lc.t[k], 31.4 - 2.5 * Math.log10(lc.s[k]), lc.b[k], null, false]); }
    else pts.push([lc.t[k], lc.f[k], lc.b[k], lc.fe[k], false]);
  }
  if (fe && !mag) for (let k = 0; k < fe.fp.t.length; k++) if (fe.fp.f[k] != null) pts.push([fe.fp.t[k], fe.fp.f[k], fe.fp.b[k], fe.fp.fe[k], true]);
  if (!pts.length) { text(g, 'No points with positive total flux', s.w / 2, s.h / 2, { size: 12, color: C().ink2, align: 'center' }); return; }
  let tA = Math.min(...pts.map((p) => p[0])), tB = Math.max(...pts.map((p) => p[0]));
  if (isTrans) { tA = Math.max(tA, Ob.t0[i] - 30); tB = Math.min(tB, Ob.t1[i] + 30); }
  const inT = pts.filter((p) => p[0] >= tA && p[0] <= tB);
  const ys = inT.map((p) => p[1]);
  let lo = pctl(ys, 0.01), hi = pctl(ys, 0.99);
  if (!mag) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
  const L = 52, Rm = 10, T = 8, Bm = 28;
  const X = (t) => L + (t - tA) / Math.max(1e-6, tB - tA) * (s.w - L - Rm);
  const Y = mag ? (m) => T + (m - lo) / (hi - lo) * (s.h - T - Bm) : (f) => s.h - Bm - (f - lo) / (hi - lo) * (s.h - T - Bm);
  for (const v of K.niceTicks(lo, hi, 4)) { const y = Y(v); pencilLine(g, L, y, s.w - Rm, y, { color: C().grid, passes: 1 }); text(g, mag ? v.toFixed(1) : K.fmtK(v), L - 5, y + 4, { size: 'micro', color: C().ink3, align: 'right' }); }
  if (!mag) pencilLine(g, L, Y(0), s.w - Rm, Y(0), { color: C().ink3, width: 1 });
  const span = tB - tA, step = span > 200 ? 60 : span > 60 ? 30 : span > 20 ? 7 : 2;
  for (let t = Math.ceil(tA / step) * step; t <= tB; t += step) text(g, fmtDs(t), X(t), s.h - Bm + 14, { size: 10.5, color: C().ink3, align: 'center' });
  text(g, mag ? 'mag (AB), brighter ↑' : 'difference flux (nJy)', L, s.h - 4, { size: 11, color: C().ink2 });
  if (st.t >= tA && st.t <= tB) {
    const cx = X(st.t);
    g.strokeStyle = C().hi; g.globalAlpha = 0.75; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(cx, T); g.lineTo(cx, s.h - Bm); g.stroke(); g.globalAlpha = 1;
    g.fillStyle = C().hi; g.beginPath(); g.moveTo(cx - 4, T - 1); g.lineTo(cx + 4, T - 1); g.lineTo(cx, T + 5); g.fill();
  }
  for (const p of inT) {
    const x = X(p[0]), y = Y(p[1]), col = C().band[BANDS[p[2]]];
    if (p[3] && !mag) { g.strokeStyle = col; g.globalAlpha = 0.5; g.lineWidth = 1; g.beginPath(); g.moveTo(x, Y(p[1] - p[3])); g.lineTo(x, Y(p[1] + p[3])); g.stroke(); g.globalAlpha = 1; }
    if (p[4]) { g.strokeStyle = col; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 2.4, 0, 6.283); g.stroke(); }
    else { g.fillStyle = col; g.beginPath(); g.arc(x, y, 2.6, 0, 6.283); g.fill(); }
  }
}
function drawFold(s, i, fe) {
  if (!s.w) return;
  const g = s.ctx; g.clearRect(0, 0, s.w, s.h);
  const P = Ob.period[i], src = fe ? fe.fp : S.lcs[Ob.lc[i]];
  const per = BANDS.map(() => []);
  for (let k = 0; k < src.t.length; k++) if (src.f[k] != null) per[src.b[k]].push([((src.t[k] + OFF) / P) % 1, src.f[k]]);
  const bands = per.map((a, k) => [a, k]).filter(([a]) => a.length >= 5);
  if (!bands.length) { text(g, 'Too few points per band to fold', s.w / 2, s.h / 2, { size: 12, color: C().ink2, align: 'center' }); return; }
  const L = 24, Rm = 8, T = 6, Bm = 22, sh = (s.h - T - Bm) / bands.length;
  const X = (ph) => L + ph / 2 * (s.w - L - Rm);
  bands.forEach(([a, k], r) => {
    const ys = a.map((p) => p[1]), lo = pctl(ys, 0.02), hi = pctl(ys, 0.98), y0 = T + r * sh;
    const Y = (v) => y0 + sh - 4 - (clamp(v, lo, hi) - lo) / Math.max(1e-9, hi - lo) * (sh - 8);
    pencilLine(g, L, y0 + sh - 2, s.w - Rm, y0 + sh - 2, { color: C().grid, passes: 1 });
    text(g, BANDS[k], 6, y0 + sh / 2 + 4, { size: 12, weight: 600, color: C().band[BANDS[k]] });
    const col = C().band[BANDS[k]];
    g.fillStyle = col;
    for (const [ph, v] of a) for (const c of [0, 1]) { g.beginPath(); g.arc(X(ph + c), Y(v), 1.8, 0, 6.283); g.fill(); }
    const bins = 20, med = [];
    for (let b = 0; b < bins; b++) { const vals = a.filter((p) => p[0] >= b / bins && p[0] < (b + 1) / bins).map((p) => p[1]); med.push(vals.length ? pctl(vals, 0.5) : null); }
    g.strokeStyle = C().gold; g.globalAlpha = 0.7; g.lineWidth = 1.3; g.beginPath();
    let started = false;
    for (let c = 0; c < 2; c++) for (let b = 0; b < bins; b++) { if (med[b] == null) { started = false; continue; } const x = X(c + (b + 0.5) / bins), y = Y(med[b]); if (!started) { g.moveTo(x, y); started = true; } else g.lineTo(x, y); }
    g.stroke(); g.globalAlpha = 1;
  });
  for (const ph of [0, 0.5, 1, 1.5, 2]) text(g, ph.toFixed(1), X(ph), s.h - 6, { size: 10.5, color: C().ink3, align: 'center' });
}

function nearest(arrX, arrY, x, y, rad, filt) {
  let best = -1, bd = rad * rad;
  for (let i = 0; i < N; i++) { if (!vis[i] || (filt && !filt(i))) continue; const d = (arrX[i] - x) ** 2 + (arrY[i] - y) ** 2; if (d < bd) { bd = d; best = i; } }
  return best;
}
function tipFor(i) {
  return `<b>${esc(nameOf(i))}</b><br>${esc(famLabel(i))} · ${esc(catOf(i))}<br>${Ob.distMethod[i] >= 0 && Ob.dist[i] != null ? fmtPc(Ob.dist[i]) + ' · ' + esc(METHOD_WORDS[METHODS[Ob.distMethod[i]]]) : 'distance unknown'}`;
}
function setHover(i) { if (st.hover === i) return; st.hover = i; ['sky', 'ladder', 'hr'].forEach((id) => $('#' + id).classList.toggle('hot', i >= 0)); if (!st.playing) redraw(); }
function wireCanvas(cv, get) {
  cv.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const r = cv.getBoundingClientRect(), i = get(e.clientX - r.left, e.clientY - r.top, 8);
    setHover(i);
    if (i >= 0) K.showTip(tipFor(i), e.clientX, e.clientY); else K.hideTip();
  });
  cv.addEventListener('pointerleave', () => { setHover(-1); K.hideTip(); });
  cv.addEventListener('click', (e) => {
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const i = get(x, y, e.pointerType === 'mouse' ? 8 : 14);
    select(i);
  });
}

let raf = 0, lastTs = 0, frameN = 0;
const WRAP_MS = 1600;
function endWrap() { wrapAt = 0; wrapAlpha = 1; }
function frame(ts) {
  raf = 0;
  if (!st.playing || !entered) return;
  const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0;
  if (lastTs) { perf.frame.push(ts - lastTs); if (perf.frame.length > 600) perf.frame.shift(); }
  lastTs = ts;
  if (wrapAt) {
    const p = Math.min(1, (ts - wrapAt) / WRAP_MS);
    wrapAlpha = 1 - p * p * (3 - 2 * p);
    if (p >= 1) { endWrap(); st.t = playLoop().from; st.tween = null; emberN = -1; dock.note(LOOP_NOTE); }
  } else if (st.tween) {
    const p = Math.min(1, (ts - st.tween.t0) / st.tween.ms), e = p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2;
    st.t = st.tween.from + (st.tween.to - st.tween.from) * e;
    if (p >= 1) st.tween = null;
  } else {
    const next = st.t + dt * st.speed, gp = st.skip && st.stopAt == null && inGap(next);
    if (gp) st.tween = { from: st.t, to: gp[1] + 0.01, t0: ts, ms: 600 };
    else st.t = next;
  }
  if (st.stopAt != null && st.t >= st.stopAt) { st.t = st.stopAt; st.stopAt = null; drawSky(skyS); drawLadder(ladS); drawRibbon(ribS); setPlay(false); if (hooks.onStop) { const cb = hooks.onStop; hooks.onStop = null; cb(); } return; }
  if (st.t >= T1 && !wrapAt) { st.t = T1 - 1e-3; st.tween = null; wrapAt = ts; }
  const c0 = performance.now();
  drawSky(skyS); drawLadder(ladS); drawRibbon(ribS);
  perf.draw.push(performance.now() - c0);
  if (perf.draw.length > 600) perf.draw.shift();
  if (++frameN % 10 === 0) dock.update();
  raf = requestAnimationFrame(frame);
}
function setPlay(p) {
  st.playing = p;
  if (!p) { st.tween = null; endWrap(); }
  lastTs = 0;
  if (p && !raf) raf = requestAnimationFrame(frame);
  if (dock) dock.sync();
}
function setT(t) { st.tween = null; endWrap(); st.t = clamp(t, T0, T1); if (dock) dock.sync(); redraw(); }
let loopOf = null;
function playLoop() {
  if (!loopOf || loopOf.nights !== nights) loopOf = { nights, ...dataLoop(nights.map((n) => n.t)) };
  return loopOf;
}
const latestNight = () => Math.min(T1, Math.max(T0, Ob.t1.reduce((a, b) => Math.max(a, b), -1e9)));
let dock = null;
function makeTimeDock() {
  dock = makeDock('stars', {
    t0: () => T0, t1: () => T1, end: latestNight, get: () => st.t, set: setT,
    playing: () => st.playing, play: setPlay,
    speeds: [1, 2, 5, 15], speed: () => st.speed, setSpeed: (v) => { st.speed = v; }, speedText: fmtSpeed('day', 'days'),
    unit: 1, big: 7, snap: (t) => Math.floor(t) + 0.5,
    fmt: fmtD, trackState: () => ribS,
  });
}
function redraw() {
  if (!entered) return;
  if (dock) dock.update();
  drawSky(skyS); drawLadder(ladS); drawRibbon(ribS); drawHr(hrS);
  cardPlots.forEach((p) => p.draw(p));
}

function searchItems(q) {
  const v = q.trim().toLowerCase();
  const out = v ? NUm.searchItems(q, (k) => { if (!st.nuOn) { st.nuOn = true; legend(); } selectNu(k, true); }, nuCol.nu || C().ink) : [];
  const seen = new Set(), fresh = (i) => { const k = Ob.name[i] || Ob.id[i]; if (seen.has(k)) return false; seen.add(k); return true; };
  if (!v) return S.featured.filter((f) => fresh(f.o)).slice(0, 8).map((f) => item(f.o));
  const nuCount = out.length;
  for (let i = 0; i < N && out.length < 8 + nuCount; i++) {
    const nm = (Ob.name[i] || '').toLowerCase();
    if ((nm.includes(v) || Ob.id[i].includes(v) || catOf(i).toLowerCase().includes(v) || famLabel(i).toLowerCase().includes(v)) && fresh(i)) out.push(item(i));
  }
  return out;
}
function item(i) { return { label: nameOf(i), des: Ob.name[i] ? null : null, color: gcol[grp[i]], meta: `${famLabel(i)} · ${catOf(i)}`, pick: () => select(i) }; }

function build() {
  buildDom();
  readColors(); makeSprites();
  const pnav = $('#sPresets');
  for (const p of PRESETS) {
    const b = document.createElement('button');
    b.className = 'btn' + (p.id === 'all' ? ' on' : ''); b.type = 'button'; b.textContent = p.label; b.dataset.p = p.id;
    if (p.id === 'tonight') b.style.minWidth = '112px';
    b.addEventListener('click', () => {
      runPreset(p.id);
      if (p.id === 'tonight') showCard('stars');
    });
    pnav.appendChild(b);
  }
  applyFilter();
  skyS = setupCanvas($('#sky'), drawSky);
  ladS = setupCanvas($('#ladder'), drawLadder);
  ribS = setupCanvas($('#ribbon'), drawRibbon);
  hrS = setupCanvas($('#hr'), drawHr);
  wireSkyZoom();
  pill = SC.makePill($('#skyTools'), { onToggle: toggleShowAll, onBack: () => { if (st.selNu >= 0 && st.preset !== 'nu') { deselectNu(); resetView(); } else runPreset('all'); } });
  wireCanvas($('#ladder'), (x, y, r) => nearest(lx, ly, x, y, r, (i) => Ob.distMethod[i] >= 0 && Ob.dist[i] != null));
  wireHr();
  makeTimeDock();
  $('#dropBtn').addEventListener('click', () => setProjection('dist'));
  $('#sNuWd').addEventListener('click', () => { st.nuWd = !st.nuWd; legend(); redraw(); });
  layerBar('stars').on(onLayer);
  wireProjSwitch();
  watchRow();
  const sp = $('#sPulse');
  if (K.reduceMotion) sp.disabled = true;
  sp.addEventListener('change', () => { st.secPerDay = +sp.value; pulseCaption(); redraw(); startPulses(); });
  const io = new IntersectionObserver((es) => { for (const e of es) onScreen[e.target.id === 'sky' ? 'sky' : e.target.id === 'ladder' ? 'ladder' : 'hr'] = e.isIntersecting; startPulses(); });
  ['#sky', '#ladder', '#hr'].forEach((q) => io.observe($(q)));
  document.addEventListener('visibilitychange', () => { if (document.hidden && st.playing) { st.wasPlaying = true; setPlay(false); } else if (!document.hidden && st.wasPlaying) { st.wasPlaying = false; if (entered) setPlay(true); } if (!document.hidden) startPulses(); });
  K.onTheme(() => { nuCol = NUm.colors(); if (!entered) { themeStale = true; return; } readColors(); makeSprites(); skyKey = ''; ladderKey = stageLad.key = ''; ribKey = ''; hrKey = ''; emberN = -1; legend(); census(); renderCard(); redraw(); });
  legend(); census(); scaleText(); pulseCaption(); tonightChip();
  loadQuiet();
  built = true;
}

const monthYear = (t) => `${MON[dateOf(t).getUTCMonth()]} ${dateOf(t).getUTCFullYear()}`;
function headerText() {
  K.shell.setSearch({ items: searchItems, empty: 'No object in this sample matches. Try a TNS name (SN 2026…), a family or a Rubin ID.' }, `Search ${fmtN(N)} objects, e.g. SN or RR Lyrae`);
}
function scaleText() { $('#sSeason').textContent = `Nights with data run from ${monthYear(T0)} to ${monthYear(T1 - 1)}.`; }
function rebuildData() {
  derive();
  buildRank();
  applyFilter();
  st.t = clamp(st.t, T0, T1);
  skyKey = ''; ladderKey = stageLad.key = ''; ribKey = ''; hrKey = ''; emberN = -1;
  if (skyS) skyS.__w = 0;
  if (built) { legend(); census(); scaleText(); pulseCaption(); }
  if (entered) { headerText(); renderCard(); dock.sync(); redraw(); }
}
function enter(objId) {
  K.ns.debug = Object.assign(K.ns.debug || {}, { weights: () => Float32Array.from(W.w) });
  if (!built) build();
  loadMilkyWay();
  entered = true;
  if (themeStale) { themeStale = false; readColors(); makeSprites(); skyKey = ''; ladderKey = stageLad.key = ''; ribKey = ''; hrKey = ''; emberN = -1; legend(); census(); }
  headerText();
  if (objId) { const i = Ob.id.indexOf(objId); if (i >= 0) st.sel = i; }
  enterNu();
  dock.sync();
  [skyS, ladS, ribS, hrS].forEach((s) => s.resize());
  legend(); census(); renderCard();
  requestAnimationFrame(() => { [skyS, ladS, ribS, hrS].forEach((s) => s.resize()); redraw(); });
  const params = new URLSearchParams(location.search);
  const handled = ext.story ? ext.story.onEnter(params) : false;
  if (!handled && !K.reduceMotion && params.has('play')) setPlay(true);
  startPulses();
}
let nuCol = {};
const nuDay = (sec) => sec / 86400 + 40587 - OFF;
const nuSec = (t) => (t + OFF - 40587) * 86400;
const nuNow = () => Math.max(NUm.NU.built || 0, nuSec(T1));
const nuEnd = () => (st.t >= T1 - 1.5 ? nuNow() : nuSec(st.t));
const storyOn = () => !!(ext.story && ext.story.chapter);
const nuActive = () => NUm.NU.ready && st.nuOn && proj.cur === 'sky' && !proj.anim && !tonightOn() && !storyOn();
function nuP(f, s) {
  return (ra, dec) => { const [l, b] = eq2gal(ra, dec), [u, v] = hammer(l, b), x = f.X(u), y = f.Y(v); return x < -80 || y < -80 || x > s.w + 80 || y > s.h + 80 ? null : [x, y]; };
}
function nuOpts() {
  const hist = st.preset === 'nu';
  const list = hist ? [] : NUm.recent(nuEnd()).slice(0, 6);
  const sel = NUm.alertOf(st.selNu);
  if (sel && !hist && !list.includes(sel)) list.push(sel);
  return { col: nuCol, w: skyS ? skyS.w : 0, sk: Math.min(2, Math.sqrt(view.k)), hist, equator: hist, withdrawn: st.nuWd, list, sel: st.selNu, end: nuEnd(), spark: st.playing && !K.reduceMotion, dayNow: st.t, dayOf: nuDay, candCol: nuCol.nu, first: true };
}
function drawNu(g, s, f) {
  if (!nuActive()) return;
  if (!nuCol.nu) nuCol = NUm.colors();
  if (st.preset === 'nu') { g.save(); g.fillStyle = C().bg; g.globalAlpha = 0.5; g.fillRect(0, 0, s.w, s.h); g.restore(); }
  NUm.drawSky(g, nuP(f, s), nuOpts());
}
function nuScreen(i) {
  if (!built || !skyS || !skyS.w || !nuActive()) return null;
  const p = NUm.screenOfAlert(i, nuP(skyFrame(skyS), skyS));
  if (!p || p[0] < 0 || p[1] < 0 || p[0] > skyS.w || p[1] > skyS.h) return null;
  const r = skyS.cv.getBoundingClientRect();
  return { x: r.left + p[0], y: r.top + p[1], color: nuCol.nu, sel: { nu: i } };
}
function selectNu(i, fly = true) {
  const a = NUm.alertOf(i);
  if (!a) return;
  stopTour();
  if (tonightOn()) runPreset('all');
  if (proj.cur !== 'sky') setProjection('sky', true);
  st.sel = -1; st.selNu = i; st.nuAll = false; st.nuOn = true;
  lodKey = '';
  K.setUrl({ obj: null, nu: a.named ? a.n : a.id });
  legend(); renderCard(); redraw(); K.pingLadder();
  if (fly) {
    const pxDeg = baseFrame(skyS).sc * Math.SQRT2 * DEG, deg = NUm.regionDeg(a);
    const k = clamp(skyS.h / 3 / Math.max(1e-3, 2 * deg * pxDeg), 4, KMAX);
    const [l, b] = eq2gal(a.ra, a.dec);
    zoomAnim(l, b, k, 1200);
  }
}
function deselectNu() { st.selNu = -1; K.setUrl({ nu: null }); lodKey = ''; renderCard(); redraw(); K.pingLadder(); }
function followNu(i) {
  const a = NUm.alertOf(i);
  if (!a || !a.geo) return false;
  NUm.handoff.toEarth = i;
  K.shell.setMode('earth');
  return true;
}
function wireNuCard(body) {
  body.querySelectorAll('[data-nu]').forEach((b) => b.addEventListener('click', () => selectNu(+b.dataset.nu, true)));
  body.querySelectorAll('[data-nu-hist]').forEach((b) => b.addEventListener('click', () => { runPreset('nu'); showCard('stars'); }));
  body.querySelectorAll('[data-nu-go]').forEach((b) => b.addEventListener('click', () => followNu(+b.dataset.nuGo)));
  body.querySelectorAll('[data-nu-more]').forEach((b) => b.addEventListener('click', () => { st.nuAll = true; renderCard(); }));
}
function enterNu() {
  if (!nuCol.nu) nuCol = NUm.colors();
  const arrive = () => {
    if (!entered) return;
    const back = NUm.handoff.toSky;
    if (back >= 0) { NUm.handoff.toSky = -1; selectNu(back, st.selNu !== back); return; }
    const q = new URLSearchParams(location.search).get('nu');
    if (q && st.selNu < 0) { const k = NUm.NU.byName.get(q.toLowerCase()); if (k != null) { selectNu(k, true); return; } }
    legend(); if (st.sel < 0) renderCard(); redraw();
  };
  if (NUm.NU.ready) arrive(); else NUm.load().then(arrive, () => {});
}
NUm.keys.stars = () => {
  if (!entered || st.selNu < 0) return false;
  return followNu(st.selNu);
};
function leave() { lan.ra = null; st.tween = null; if (ext.story && ext.story.chapter) ext.story.exitStory(); entered = false; setPlay(false); stopTour(); K.hideTip(); }

function zoomAnim(l, b, k, ms = 1200, done) {
  if (!Number.isFinite(l + b + k)) { if (done) done(); return; }
  const s = skyS, k0 = view.k;
  if (view.cu == null) clampView(s);
  const u0 = view.cu || 0, v0 = view.cv || 0, [u1, v1] = hammer(l, b);
  const k1 = clamp(k, 1, KMAX);
  if (k1 >= 4) loadTiles();
  if (K.reduceMotion || ms <= 0) { zoomTo(l, b, k); if (done) done(); return; }
  const t0 = performance.now();
  const lk0 = Math.log(k0), lk1 = Math.log(k1);
  const step = (ts) => {
    const p = Math.min(1, (ts - t0) / ms), e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
    placeCenter(s, u0 + (u1 - u0) * e, v0 + (v1 - v0) * e, Math.exp(lk0 + (lk1 - lk0) * e));
    viewChanged();
    if (p < 1) requestAnimationFrame(step); else if (done) done();
  };
  requestAnimationFrame(step);
}
export const api = (K.ns.stars = { enter, leave, zoomTo, zoomAnim, resetView, hrZoomTo, hrView, eq2gal, hammer, hooks, loadTiles, setPlay, redraw, renderCard, applyFilter, humanName, hookOf, fmtPer, fmtAgo, fmtPc, fmtD, nameOf, catOf, famLabel,
  S, Ob, get N() { return N; }, get lanternRa() { return lan.ra; }, zenithRa: (t) => zenith(t).ra, GROUPS, FKEY, get grp() { return grp; }, get vis() { return vis; }, rebuildData, get gcol() { return gcol; }, get sprites() { return sprites; }, get view() { return view; }, get skyS() { return skyS; }, get ribS() { return ribS; }, get lanGrid() { return lanGrid; }, invalidateSky: () => { skyKey = ''; emberN = -1; }, get entered() { return entered; }, get state() { return st; }, select, setT, runPreset, perf, get projection() { return { cur: proj.cur, animating: !!proj.anim }; }, setProjection,
  get skyEllipse() { const b = baseFrame(skyS), a = b.sc * 2 * Math.SQRT2, h = b.sc * Math.SQRT2; return [b.cx - a, b.cy - h, b.cx + a, b.cy + h]; },
  get labels() { return [{ el: $('#sky'), boxes: proj.cur === 'sky' && view.k <= 1.001 ? [...skyBoxes, ...capBoxes] : [] }, { el: $('#ribbon'), boxes: ribBoxes }]; } });

const dataProvider = {
  title: 'Stars & beyond data', short: 'stars', noun: 'objects', unit: 'sample alerts', bundled: sync.BUNDLED,
  counts: () => ({ nobj: N, nunit: NA, tmax: Math.max(S.meta.mjdRange[1], S.nights.length ? S.nights[S.nights.length - 1].mjd : 0) }),
  info: () => lastInfo,
  refreshText: 'Check the objects already here for new alerts',
  refreshHint: () => `(${fmtN(N)}, about ${Math.ceil(N / 100)} requests, then one per 20 changed objects)`,
  extraText: 'Add new objects, most recently seen first', extraAria: 'Number of new objects',
  note: `Also fetches the newest nightly statistics for the ribbon. New objects come from the same ${QUERIES.tags} Fink tag and ${QUERIES.classes} catalogue-class queries the build script uses, with Fink’s per-object summary; their distances come only from TNS redshifts and host galaxies (no Gaia lookup). Requests go straight to api.lsst.fink-portal.org, 3 at a time, with retries. Everything is kept in this browser (IndexedDB), apart from the asteroids; the bundled data is never changed.`,
  doneExtra: (info) => info.changed ? `, ${fmtN(info.changed)} objects had new alerts` : '',
  async update(opts) {
    const info = await sync.update(opts);
    opts.onMerge();
    await sync.loadStored();
    rebuildData();
    lastInfo = info;
    return info;
  },
  async storage() {
    const st = await sync.storageInfo();
    return `Stored in this browser for stars: ${fmtN(st.rows)} alert points, ${fmtN(st.objects)} object summaries, ${fmtBytes(st.usage)} used in all.`;
  },
  reset: () => sync.reset(),
};
registerData('stars', dataProvider);
