import { reduceMotion, esc, ns, perf, pushPerf } from './kit.js';
import { smoothstep, DUR, ease, reduced } from './motion.js';
import { lookbackGyr, comovingLy, KM_PER_LY, KM_PER_AU } from './cosmo.js';

const uKm = (km) => Math.log10(km);
const uLy = (ly) => Math.log10(ly * KM_PER_LY);
const uLt = (z) => uLy(lookbackGyr(z) * 1e9);
const uCm = (z) => uLy(comovingLy(z));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const r1 = (v) => Math.round(v * 10) / 10;

export const U = { max: uCm(1090) + 0.05, fork: uLt(0.03), cmbLt: uLt(1090), cmbCm: uCm(1090), hidden: uKm(70) };
export const FLOORS = [
  { name: 'Weather and lightning', sub: '0–18 km', a: 0, b: uKm(18) },
  { name: 'Ozone layer', sub: '15–35 km', a: uKm(15), b: uKm(35), col: 1 },
  { id: 'meteors', name: 'Meteors', sub: '45–125 km, mostly 80–110', a: uKm(45), b: uKm(125), col: 1 },
  { name: 'Aurora', sub: '100–300 km', a: uKm(100), b: uKm(300) },
  { name: 'Solar wind at L1', sub: '1.5 million km', a: uKm(1.5e6), b: uKm(1.5e6), tick: true },
  { name: 'Asteroids', sub: '0.02–6 AU from Earth', a: uKm(0.02 * KM_PER_AU), b: uKm(6 * KM_PER_AU) },
  { name: 'Variable stars', sub: '30–100,000 ly', a: uLy(30), b: uLy(1e5) },
  { name: 'Supernovae, AGN', sub: '0.1–11 Gyr of light', a: uLy(1e8), b: uLt(3) },
  { name: 'Galaxy clusters', sub: '0.7–10 Gyr of light', a: uLt(0.05), b: uLt(2) },
  { name: 'The CMB', sub: '13.5 Gyr of light', extra: 'now ~44 Gly away (comoving)', a: uLt(1090), b: uLt(1090), tick: true, cmb: true },
];
export function setFloor(id, patch) {
  const f = FLOORS.find((x) => x.id === id);
  if (!f) return;
  Object.assign(f, patch);
  window.dispatchEvent(new Event('ladderfloors'));
}
const LANDMARKS = [['Weather satellites · 35,786 km', uKm(35786)], ['Moon', uKm(384400)], ['Voyager 1', uKm(2.5e10)], ['1 light-year', uLy(1)], ['Galactic centre', uLy(26000)], ['Andromeda', uLy(2.5e6)]];
const DECADES = [[uKm(10), '10 km'], [uKm(1000), '1,000 km'], [uKm(1e6), '1 M km'], [uKm(KM_PER_AU), '1 AU'], [uLy(1), '1 ly'], [uLy(1000), '1,000 ly'], [uLy(1e6), '1 Mly'], [uLy(1e9), '1 Gly'], [uLy(1e10), '10 Gly']];
const ZTICKS = [0.1, 0.5, 1, 2, 1090];
const FLOOR_ORDER = ['earth', 'asteroids', 'stars', 'dm'];
export const MODES = {
  dm: { name: 'Dark matter', floor: 'dark matter', band: [uLt(0.05), U.cmbCm], icon: 23.25, inner: true, measure: 'light travel', rest: ['0.7 to\n13.5 Gyr', 'of light'], range: '0.7 to 13.5 billion years of light' },
  stars: { name: 'Stars & beyond', floor: 'stars', band: [uLy(30), uLt(3)], icon: 19.6, measure: 'light travel', rest: ['30 ly to\n11 Gyr', 'of light'], range: '30 light-years to 11 billion years of light' },
  asteroids: { name: 'Asteroids', floor: 'asteroids', band: [uKm(0.02 * KM_PER_AU), uKm(6.2 * KM_PER_AU)], measure: 'from Earth', rest: ['0.02 to\n6 AU', 'from Earth'], range: '0.02 to 6 AU from Earth' },
  earth: { name: 'Earth', floor: 'Earth', band: [0, uKm(1.6e6)], measure: 'above the ground', rest: ['0 km to\n1.5 M km', 'above the ground'], range: 'the ground to 1.5 million km up' },
};
for (const k in MODES) { const m = MODES[k]; if (m.icon == null) m.icon = (m.band[0] + m.band[1]) / 2; }
const HOW_WORDS = { measured: 'measured', indirect: 'indirect', weak: 'weak', typical: 'typical, not measured', model: 'from a model', live: 'live' };

function fmtParts(u) {
  const km = 10 ** u, ly = km / KM_PER_LY;
  if (km < 1e7) return km >= 1e6 ? [`${r1(km / 1e6)}`, 'M km'] : [Math.round(km).toLocaleString('en-US'), 'km'];
  if (ly < 0.05) { const au = km / KM_PER_AU; return [au < 10 ? au.toFixed(2) : Math.round(au).toLocaleString('en-US'), 'AU']; }
  if (ly < 1e6) return [ly < 10 ? ly.toFixed(1) : Math.round(ly).toLocaleString('en-US'), 'ly'];
  if (ly < 1e9) return [ly < 1e7 ? (ly / 1e6).toFixed(1) : Math.round(ly / 1e6).toLocaleString('en-US'), 'Mly'];
  return [(ly / 1e9).toFixed(1), 'Gyr'];
}
const fmtU = (u) => fmtParts(u).join(' ');
function wordsOf(u, light) {
  const km = 10 ** u, ly = km / KM_PER_LY;
  if (!light || ly < 0.05) return fmtU(u).replace(' M km', ' million km');
  if (ly >= 1e9) return `${(ly / 1e9).toFixed(1)} billion years`;
  if (ly >= 1e6) return `${Math.round(ly / 1e6).toLocaleString('en-US')} million years`;
  return `${Math.round(ly).toLocaleString('en-US')} years`;
}

const RAIL = { W: 60, X: 4.5, top: 12, foot: 74, cx: 34, order: ['dm', 'stars', 'asteroids', 'earth'] };
const slots = (top, bot) => RAIL.order.map((_, i) => top + ((bot - top) / 4) * (i + 0.5));
const f1 = (v) => v.toFixed(1);

function labelLayout(y, top, bottom, pitch) {
  const items = FLOORS.map((f) => ({ y: (y(f.a) + y(f.b)) / 2, f })).concat(LANDMARKS.map(([name, u]) => ({ y: y(u), name }))).sort((a, b) => a.y - b.y);
  let last = top - pitch;
  for (const it of items) { it.ty = Math.max(it.y, last + pitch); last = it.ty; }
  let lim = bottom;
  for (let i = items.length - 1; i >= 0; i--) { if (items[i].ty > lim) items[i].ty = lim; lim = items[i].ty - pitch; }
  return items;
}

function railView(svg, g) {
  const { H } = g, { W, X, top, cx } = RAIL, bot = H - RAIL.foot;
  const y = (u) => bot - (u / U.max) * (bot - top);
  const cy = slots(top, bot);
  let s = `<path class="ax" d="M${X} ${f1(y(0))}V${f1(y(U.cmbLt))}"/>`;
  for (const [u] of DECADES) s += `<path class="dt" d="M${X - 2} ${f1(y(u))}h4"/>`;
  RAIL.order.forEach((k, i) => {
    const m = MODES[k], a = y(m.band[0]), b = y(Math.min(m.band[1], U.cmbLt)), bx = X + (m.inner ? 6 : 3), ym = clamp(cy[i], b + 3, a - 3);
    s += `<path class="brk" data-mode="${k}" d="M${bx - 3} ${f1(a)}h3V${f1(b)}h-3"/><path class="brk el" data-mode="${k}" d="M${bx} ${f1(ym)}H${X + 12}V${f1(cy[i])}H${cx - 17}"/>`;
  });
  FLOORS.forEach((f, i) => {
    const a = y(f.a), b = y(f.b);
    s += `<path class="fl lit" data-i="${i}" d="${f.tick ? `M${X + 1} ${f1(a)}h4` : `M${X + 1.5} ${f1(a)}V${f1(Math.min(b, a - 2))}`}"/>`;
  });
  s += `<path class="h7" d="M${X + 2} ${f1(y(U.hidden))}h2"/>`;
  s += `<rect class="vb" x="${X - 1.5}" width="3" y="0" height="0" rx="1.5"/><rect class="vb" x="${X - 1.5}" width="3" y="0" height="0" rx="1.5"/>`;
  s += `<path class="hair" d=""/><circle class="ring" cx="${X}" cy="0" r="3"/>`;
  const tx = X + 8, hx = [0, 1, 2, 3, 4, 5].map((k) => `${f1(tx + 5 * Math.cos((60 * k + 30) * Math.PI / 180))} ${f1(bot + 10 + 5 * Math.sin((60 * k + 30) * Math.PI / 180))}`).join('L');
  s += `<path class="nut" d="M${cx - 17} ${f1(cy[1] + 9)}H${tx}V${f1(bot + 5)}"/><path class="nuh" d="M${hx}Z"/>`;
  const chev = `<path class="cv" d="M${X + 10} -4.5V4.5L${X + 3} 0Z"/><path class="ct" d="M${X - 3.5} 0H${X + 3.5}"/><path class="cd" d="M${X + 11} 0h5"/>`;
  s += `<g class="chev ghost">${chev}</g><g class="chev main">${chev}</g>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', W); svg.setAttribute('height', H);
  svg.innerHTML = s;
  return finish(svg, {
    y, cy, place: (el, p) => el.setAttribute('transform', `translate(0 ${p})`),
    bar: (el, a, b) => { const ya = y(a), yb = y(b), h = Math.max(3, ya - yb); el.setAttribute('y', (ya + yb) / 2 - h / 2); el.setAttribute('height', h); },
    ring: () => {},
  });
}

function panelView(svg, g) {
  const { W, H, top, bot, fl } = g, X = fl + 44.5, cmX = X + 7, bx2 = X + 58, lx = X + 68;
  const y = (u) => bot - (u / U.max) * (bot - top);
  const cy = slots(top, bot), yf = y(U.fork);
  let s = '';
  RAIL.order.forEach((k, i) => {
    const m = MODES[k], a = y(m.band[0]), b = y(m.band[1]), t = cy[i] - 22, e = cy[i] + 22, bx = X - (m.inner ? 9 : 4);
    s += `<path class="fan" data-mode="${k}" d="M${fl} ${f1(t)}C${X - 22} ${f1(t)} ${X - 26} ${f1(b)} ${bx} ${f1(b)}V${f1(a)}C${X - 26} ${f1(a)} ${X - 22} ${f1(e)} ${fl} ${f1(e)}Z"/><path class="pb" data-mode="${k}" d="M${bx} ${f1(a)}V${f1(b)}"/>`;
  });
  s += `<path class="ax" d="M${X} ${f1(y(0))}V${f1(y(U.cmbLt))}"/><path class="axc" d="M${X} ${f1(yf)}L${cmX} ${f1(yf - 10)}V${f1(y(U.cmbCm))}"/>`;
  for (const z of ZTICKS) s += `<path class="zh" d="M${X} ${f1(y(uLt(z)))}L${cmX} ${f1(Math.min(y(uCm(z)), yf - 10 * clamp((uCm(z) - U.fork) / 0.6, 0, 1)))}"/>`;
  for (const z of [0.1, 0.5, 1090]) s += `<text class="zl" x="${X - 13}" y="${f1(y(uLt(z)) + 3.5)}">z ${z}</text>`;
  for (const [u, lab] of DECADES) s += `<path class="dt" d="M${X} ${f1(y(u))}h${u > U.fork ? 10 : 5}"/><text class="dc" x="${X + 13}" y="${f1(y(u) + 3.5)}">${lab}</text>`;
  FLOORS.forEach((f, i) => {
    const a = y(f.a), b = y(f.b);
    const d = f.tick ? `M${bx2 - 3} ${f1(a)}h6` : `M${bx2} ${f1(a)}V${f1(Math.min(b, a - 2))}`;
    s += `<path class="fl${f.gold ? ' gold' : ''}" d="${d}"/><path class="fl lit" data-i="${i}" d="${d}"/>`;
  });
  s += `<path class="h7" d="M${X + 3} ${f1(y(U.hidden))}h3"/>`;
  const room = W - lx - 8;
  for (const it of labelLayout(y, top + 6, bot + 2, 17)) {
    if (!it.f) s += `<circle class="lm" cx="${bx2}" cy="${f1(it.y)}" r="1.4"/>`;
    if (Math.abs(it.ty - it.y) > 1.5) s += `<path class="lead" d="M${bx2 + 3} ${f1(it.y)}L${lx - 3} ${f1(it.ty)}"/>`;
    if (it.f) {
      const sub = it.f.name.length * 6.6 + it.f.sub.length * 5.4 + 6 <= room ? `<tspan class="ls" dx="6">${esc(it.f.sub)}</tspan>` : '';
      s += `<text class="ln" x="${lx}" y="${f1(it.ty + 4)}">${esc(it.f.name)}${sub}</text>`;
    } else s += `<text class="ll" x="${lx}" y="${f1(it.ty + 4)}">${esc(room < 150 ? it.name.split(' · ')[0] : it.name)}</text>`;
  }
  s += `<rect class="vb" x="${X - 1.5}" width="3" y="0" height="0" rx="1.5"/><rect class="vb" x="${X - 1.5}" width="3" y="0" height="0" rx="1.5"/>`;
  s += `<path class="hair" d=""/><circle class="ring" cx="${cmX}" cy="0" r="3"/>`;
  const chev = `<path class="cv" d="M${X - 9} -4.5V4.5L${X - 2.5} 0Z"/><path class="ct" d="M${X - 3} 0H${X + 9}"/><path class="cd" d="M${X + 10} 0h6"/>`;
  s += `<g class="chev ghost">${chev}</g><g class="chev main">${chev}</g>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', W); svg.setAttribute('height', H);
  svg.innerHTML = s;
  return finish(svg, {
    y, cy, place: (el, p) => el.setAttribute('transform', `translate(0 ${p})`),
    bar: (el, a, b) => { const ya = y(a), yb = y(b), h = Math.max(3, ya - yb); el.setAttribute('y', (ya + yb) / 2 - h / 2); el.setAttribute('height', h); },
    ring: (el, hair, u, cu) => { el.setAttribute('cy', y(cu)); hair.setAttribute('d', `M${X + 2} ${y(u)}L${cmX - 2.5} ${y(cu)}`); },
  });
}

function horizontal(svg, g) {
  const { W } = g, H = 16, ty = 8, x0 = 2, x1 = W - 2;
  const x = (u) => x0 + (u / U.max) * (x1 - x0);
  const xf = x(U.fork), yc = ty + 3.5;
  const fade = `<linearGradient id="ladFade" gradientUnits="userSpaceOnUse" x1="${x0}" x2="${x1}" y1="0" y2="0"><stop offset="0" stop-color="currentColor" stop-opacity="0"/><stop offset="0.05" stop-color="currentColor"/><stop offset="0.975" stop-color="currentColor"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient>`;
  const knock = `<mask id="ladKnock" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fff"/><rect class="knock" x="0" y="0" width="0" height="${H}" fill="#000"/></mask>`;
  let s = `<defs>${fade}${knock}</defs><g mask="url(#ladKnock)">`;
  s += `<path class="hl" d="M${x0} ${ty}H${x(U.cmbLt)}"/><path class="hl hlc" d="M${xf} ${ty}Q${xf + 5} ${ty} ${xf + 8} ${yc}H${x(U.cmbCm)}"/>`;
  s += `<rect class="vb" y="${ty - 0.75}" height="1.5" x="0" width="0"/><rect class="vb" y="${ty - 0.75}" height="1.5" x="0" width="0"/>`;
  s += `<path class="h7" d="M${x(U.hidden)} ${ty - 3}v2"/></g>`;
  s += `<path class="nut" d="M${x(MODES.stars.icon)} ${ty + 6}H${x0 + 6}"/><path class="nuh" d="M${x0 + 6} ${ty + 3}l2.6 1.5v3l-2.6 1.5l-2.6 -1.5v-3Z"/>`;
  s += `<path class="hair" d=""/><circle class="ring" cy="${yc}" cx="0" r="2"/>`;
  const dot = `<circle class="halo" cx="0" cy="${ty}" r="6"/><circle class="cv" cx="0" cy="${ty}" r="2.6"/>`;
  s += `<g class="chev ghost">${dot}</g><g class="chev main">${dot}</g><text class="val" y="${ty + 3.8}" x="0"><tspan class="vv"></tspan><tspan class="vm"></tspan></text>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', W); svg.setAttribute('height', H);
  svg.innerHTML = s;
  const val = svg.querySelector('.val'), vv = val.querySelector('.vv'), vm = val.querySelector('.vm'), hole = svg.querySelector('.knock');
  let key = '', tw = 0;
  return finish(svg, {
    y: x, val,
    place: (el, p) => el.setAttribute('transform', `translate(${p} 0)`),
    bar: (el, a, b) => { const xa = x(a), xb = x(b), w = Math.max(2, xb - xa); el.setAttribute('x', (xa + xb) / 2 - w / 2); el.setAttribute('width', w); },
    ring: (el, hair, u, cu) => { el.setAttribute('cx', x(cu)); hair.setAttribute('d', ''); },
    label: (u, text, sub = '') => {
      const p = Math.round(x(u) * 2) / 2, tail = sub ? ` · ${sub}` : '', k = `${p}|${text}|${tail}`;
      if (k === key) return;
      key = k;
      if (vv.textContent !== text || vm.textContent !== tail) { vv.textContent = text; vm.textContent = tail; tw = text ? val.getComputedTextLength() : 0; }
      const right = p + 11 + tw <= x1 || p - 11 - tw < x0, lx = right ? p + 11 : p - 11;
      val.setAttribute('x', lx);
      val.setAttribute('text-anchor', right ? 'start' : 'end');
      const a = Math.min(p - 9, right ? lx : lx - tw) - 4, b = Math.max(p + 9, right ? lx + tw : lx) + 4;
      hole.setAttribute('x', a); hole.setAttribute('width', b - a);
    },
  });
}

function finish(svg, v) {
  v.svg = svg;
  v.main = svg.querySelector('.chev.main');
  v.ghost = svg.querySelector('.chev.ghost');
  v.vb = [...svg.querySelectorAll('.vb')];
  v.lit = [...svg.querySelectorAll('.fl.lit')];
  v.ringEl = svg.querySelector('.ring');
  v.hair = svg.querySelector('.hair');
  v.brk = [...svg.querySelectorAll('[data-mode]')];
  v.nut = [...svg.querySelectorAll('.nut, .nuh')];
  v.litOp = new Float32Array(v.lit.length).fill(-1);
  v.py = null; v.vbKey = [null, null];
  return v;
}


function flowThumb(group) {
  const th = document.createElement('span');
  th.className = 'lad-thumb';
  th.setAttribute('aria-hidden', 'true');
  group.prepend(th);
  group.classList.add('flow');
  let raf = 0, cur = null;
  const boxOf = (b) => { const x = b.querySelector('.box'); return x && parseFloat(getComputedStyle(x).borderTopWidth) > 0 ? x : b; };
  const rel = (r) => { const o = (th.offsetParent || document.body).getBoundingClientRect(); return { l: r.left - o.left, t: r.top - o.top, r: r.right - o.left, b: r.bottom - o.top }; };
  const put = (q) => {
    cur = q;
    Object.assign(th.style, { transform: `translate(${q.l}px, ${q.t}px)`, width: `${q.r - q.l}px`, height: `${q.b - q.t}px`, opacity: '1' });
  };
  const target = () => {
    const on = group.querySelector('[role=radio][aria-checked="true"]');
    return on && on.getClientRects().length ? rel(boxOf(on).getBoundingClientRect()) : null;
  };
  const snap = () => { if (raf) return; const q = target(); if (q) put(q); else th.style.opacity = '0'; };
  const mix = (a, b, e) => a + (b - a) * e;
  const lead = (p) => ease.io(Math.min(1, p / 0.65)), trail = (p) => ease.io(Math.max(0, (p - 0.35) / 0.65));
  const go = () => {
    const from = cur;
    cancelAnimationFrame(raf); raf = 0;
    if (!from || reduced) { snap(); return; }
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / DUR.travel), to = target();
      if (!to) { raf = 0; snap(); return; }
      const fx = to.l + to.r > from.l + from.r, fy = to.t + to.b > from.t + from.b;
      put({
        l: mix(from.l, to.l, fx ? trail(p) : lead(p)), r: mix(from.r, to.r, fx ? lead(p) : trail(p)),
        t: mix(from.t, to.t, fy ? trail(p) : lead(p)), b: mix(from.b, to.b, fy ? lead(p) : trail(p)),
      });
      raf = p < 1 ? requestAnimationFrame(step) : 0;
    };
    raf = requestAnimationFrame(step);
  };
  new ResizeObserver(snap).observe(group);
  addEventListener('resize', snap);
  return { go, snap };
}

export function initLadder({ onPick }) {
  const nav = document.getElementById('altLadder');
  const group = nav.querySelector('[role=radiogroup]');
  const radios = [...group.querySelectorAll('[role=radio]')];
  const thumb = flowThumb(group);
  const track = nav.querySelector('.lad-track');
  const railSvg = nav.querySelector('.lad-svg');
  const read = nav.querySelector('.lad-read');
  const readV = read.querySelector('b'), readM = read.querySelector('span');
  const tabRead = radios.map((b) => b.querySelector('.lr'));
  const now = document.getElementById('ladderNow');
  const peek = document.getElementById('ladderPeek');
  const peekSvg = peek.querySelector('.lp-body > svg');
  const peekGroup = peek.querySelector('[role=radiogroup]');
  const peekBody = peek.querySelector('.lp-body');
  const peekSel = peek.querySelector('.lp-sel');
  const peekClose = peek.querySelector('.lp-close');
  const wideQ = matchMedia('(min-width: 1200px)');
  radios.forEach((b) => {
    const c = b.cloneNode(true), k = b.dataset.mode;
    c.removeAttribute('id'); c.removeAttribute('title'); c.setAttribute('aria-label', MODES[k].name);
    c.querySelector('.lr').remove();
    c.querySelector('.lw').outerHTML = `<span class="lw" aria-hidden="true"><b>${esc(b.querySelector('.lw').textContent)}</b><small>${esc(MODES[k].range)}</small></span>`;
    peekGroup.appendChild(c);
  });
  const peekRadios = [...peekGroup.querySelectorAll('[role=radio]')];

  const S = { mode: null, shown: null, u: null, target: null, cm: null, how: 'measured', info: null, segs: [null, null], segT: [null, null], anim: null, raf: 0, last: 0, mod: null, token: 0, announced: '' };
  let rail = null, pk = null, wide = wideQ.matches, peekOpen = false, sheetOpen = false;

  function layout() {
    wide = wideQ.matches;
    nav.classList.toggle('rail', wide); nav.classList.toggle('strip', !wide);
    track.tabIndex = wide ? -1 : 0;
    if (wide) track.setAttribute('aria-hidden', 'true'); else track.removeAttribute('aria-hidden');
    if (wide) {
      rail = railView(railSvg, { H: Math.max(360, Math.round(nav.clientHeight)) });
      radios.forEach((b) => { b.style.setProperty('--y', `${Math.round(rail.cy[RAIL.order.indexOf(b.dataset.mode)] - 20)}px`); });
      if (sheetOpen) closePeek(false);
    } else {
      rail = horizontal(railSvg, { W: Math.max(200, Math.round(nav.clientWidth)) });
      radios.forEach((b) => b.style.removeProperty('--y'));
      if (peekOpen && !sheetOpen) closePeek(false);
    }
    pk = null;
    if (peekOpen) buildPeek();
    applyShown();
    render(performance.now(), true);
  }
  function buildPeek() {
    const H = Math.round(peekBody.clientHeight), W = Math.round(peekBody.clientWidth);
    if (H < 200 || W < 240) { pk = null; return; }
    pk = panelView(peekSvg, sheetOpen ? { W, H, top: 14, bot: H - 14, fl: 62 } : { W, H, top: RAIL.top, bot: H, fl: 124 });
    peekRadios.forEach((b) => { b.style.setProperty('--y', `${Math.round(pk.cy[RAIL.order.indexOf(b.dataset.mode)] - 22)}px`); });
    applyShown();
  }
  const views = () => [rail, peekOpen ? pk : null].filter(Boolean);

  function applyShown() {
    for (const v of [rail, pk]) if (v) v.brk.forEach((el) => el.classList.toggle('on', el.dataset.mode === S.shown));
    peekRadios.forEach((b) => b.classList.toggle('on', b.dataset.mode === S.shown));
    radios.forEach((b) => b.classList.toggle('on', b.getAttribute('aria-checked') === 'true'));
    thumb.snap();
  }
  function setShown(m) { if (S.shown === m) return; S.shown = m; applyShown(); }

  function select(m) {
    for (const list of [radios, peekRadios]) list.forEach((b) => { const on = b.dataset.mode === m; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
    if (!wide && !sheetOpen) peekRadios.forEach((b) => { b.tabIndex = -1; });
    radios.forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    thumb.go();
  }

  function normalize(r) {
    const m = MODES[S.mode];
    if (!r) return { approx: true, u: m.icon, segs: [null, null], how: 'measured', sel: null };
    const seg = (v) => (v && v[0] > 0 && v[1] > 0 ? [uKm(Math.min(v[0], v[1])), uKm(Math.max(v[0], v[1]))] : null);
    const segs = [seg(r.view), seg(r.also)];
    if (r.sel && r.sel.unknown) { const u0 = (m.band[0] + m.band[1]) / 2; return { approx: false, unknown: true, u: S.u != null ? clamp(S.u, m.band[0], m.band[1]) : u0, trueU: null, segs, how: 'none', cm: null, sel: r.sel, thread: !!r.thread }; }
    if (r.sel && r.sel.below > 0) return { approx: false, below: r.sel.below, u: 0, trueU: 0, segs, how: r.sel.how || 'measured', cm: null, sel: r.sel, thread: !!r.thread };
    const sel = r.sel && r.sel.km > 0 ? r.sel : null;
    const trueU = sel ? uKm(sel.km) : r.rest > 0 ? uKm(r.rest) : segs[0] ? (segs[0][0] + segs[0][1]) / 2 : (m.band[0] + m.band[1]) / 2;
    const u = clamp(trueU, m.band[0], m.band[1]);
    const cm = sel && sel.comovingKm > 0 && sel.z != null && sel.z >= 0.03 ? uKm(sel.comovingKm) : null;
    return { approx: !sel, u, trueU, segs, how: sel ? sel.how || 'measured' : 'measured', cm, sel, thread: !!r.thread };
  }

  function readoutText(info) {
    if (info.unknown) return ['?', info.sel.note || 'source unknown'];
    if (info.below) return [`−${Math.round(info.below)} km`, info.sel.note || 'under the ice'];
    const m = MODES[S.mode];
    if (info.approx) return m.rest;
    const [v, unit] = fmtParts(info.trueU != null ? info.trueU : info.u);
    const light = unit === 'Gyr' || ((S.mode === 'stars' || S.mode === 'dm') && (unit === 'ly' || unit === 'Mly'));
    const value = `${v} ${unit}`;
    const measure = info.sel && info.sel.note ? info.sel.note : light ? 'light travel' : unit === 'AU' || unit === 'M km' ? 'from Earth' : m.measure;
    return [value, measure];
  }

  function announce(info) {
    const m = MODES[S.mode];
    let t = `You are on the ${m.floor} floor.`;
    if (info.unknown) t += ` Selected: ${info.sel.label}, a neutrino alert. Its source and distance are unknown.`;
    else if (info.below) t += ` Selected: ${info.sel.label}, ${info.below} kilometres under the South Pole ice.`;
    else if (info.sel) {
      const light = S.mode === 'stars' || S.mode === 'dm';
      t += ` Selected: ${info.sel.label}, ${light ? `light travel ${wordsOf(info.trueU, true)}` : `${wordsOf(info.trueU, false)} ${info.sel.note || m.measure}`}`;
      if (info.cm != null) t += `, now ${(10 ** info.cm / KM_PER_LY / 1e9).toFixed(1)} billion light-years away`;
      t += '.';
    }
    if (t !== S.announced) { S.announced = t; now.textContent = t; }
  }

  function peekLines(info) {
    const far = S.mode === 'stars' || S.mode === 'dm';
    const note = `<p class="lp-note">One log scale from the ground to the oldest light: each labelled tick is 1,000 times farther.${far ? ' Above 0.4 Gly it forks: how long the light travelled on the left, where that matter is now on the right (the CMB: about 44 Gly).' : ''} <button type="button" class="link lp-brief">All floors this morning</button></p>`;
    if (!info || !info.sel) {
      const m = MODES[S.mode];
      peekSel.innerHTML = `<p class="lp-n">${esc(m ? `${m.name} · ${m.range}` : '')}</p>${note}`;
      return;
    }
    const s = info.sel, light = S.mode === 'stars' || S.mode === 'dm';
    if (info.unknown || info.below) { peekSel.innerHTML = `<p class="lp-n">${esc(s.label)}</p><p>${esc(readoutText(info).join(' · '))}</p><p class="lp-h">${esc(s.words || '')}</p>`; return; }
    const l2 = light ? `light travel ${fmtU(info.trueU)}${s.z != null ? ` (z = ${s.z >= 100 ? Math.round(s.z) : s.z.toFixed(s.z < 0.1 ? 3 : 2)})` : ''}` : `${fmtU(info.trueU)} ${s.note || MODES[S.mode].measure}`;
    const l3 = info.cm != null ? `now ${(10 ** info.cm / KM_PER_LY / 1e9).toFixed(1)} Gly away, comoving` : '';
    peekSel.innerHTML = `<p class="lp-n">${esc(s.label)}</p><p>${esc(l2)}${l3 ? ` · ${esc(l3)}` : ''}</p><p class="lp-h">${esc(s.words || HOW_WORDS[s.how] || '')}</p>`;
  }

  function pull(kind) {
    const c0 = performance.now();
    update(kind);
    pushPerf(perf.ladderPull || (perf.ladderPull = []), performance.now() - c0);
  }
  function update(kind) {
    if (!S.mod || typeof S.mod.ladder !== 'function') return;
    let r = null;
    try { r = S.mod.ladder(); } catch { r = null; }
    if (r === null && kind !== 'force') { if (S.anim && S.anim.wait) return; }
    const info = normalize(r);
    const prev = S.info;
    S.info = info;
    S.segT = info.segs;
    S.cm = info.cm; S.how = info.how;
    const selKey = info.sel ? info.sel.label : '';
    const prevKey = prev && prev.sel ? prev.sel.label : '';
    if (S.anim && S.anim.wait) {
      if (r === null) return;
      startClimb(info.u);
    } else if (S.anim && S.anim.climb) {
      S.target = info.u;
    } else if (S.u == null) {
      S.u = info.u;
    } else if (selKey !== prevKey || Math.abs(info.u - S.u) > 0.6) {
      if (reduceMotion) crossFade(info.u); else S.anim = { from: S.u, to: info.u, t0: performance.now(), dur: 400 };
    } else S.target = info.u;
    if (!S.anim || !S.anim.climb) { finalRead(); if (selKey !== prevKey || kind === 'mode') announce(info); }
    if (peekOpen) peekLines(info);
    paintMarker();
    kick();
  }

  function finalRead() {
    if (!S.info) return;
    const [v, m] = readoutText(S.info);
    if (readV.textContent !== v) readV.textContent = v;
    if (readM.textContent !== m) readM.textContent = m;
    const flat = v.replace('\n', ' '), line = S.info.approx ? flat : `${flat} ${m}`;
    tabRead.forEach((el) => { if (el && el.textContent !== line) el.textContent = line; });
    if (rail && rail.label) rail.label(S.u, v.replace('\n', ' '), m);
  }

  function paintMarker() {
    for (const v of views()) {
      v.main.setAttribute('class', `chev main how-${S.how}${S.anim && S.anim.wait ? ' wait' : ''}`);
      const moving = !!(S.anim && (S.anim.climb || S.anim.wait));
      v.main.classList.toggle('none', S.u == null || !!(S.info && S.info.unknown && !moving));
      v.main.classList.toggle('rest', !!(S.info && S.info.approx && !moving));
      v.nut.forEach((el) => el.classList.toggle('on', !!(S.info && S.info.thread)));
      const showRing = S.cm != null && !(S.anim && (S.anim.climb || S.anim.wait));
      v.ringEl.classList.toggle('on', showRing); v.hair.classList.toggle('on', showRing);
    }
  }

  function crossFade(to) {
    for (const v of views()) {
      if (S.u != null) { v.place(v.ghost, v.y(S.u)); v.ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.quick, fill: 'forwards' }); }
      v.main.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.quick });
    }
    S.u = to; S.target = null; S.anim = null;
  }

  function startClimb(to) {
    if (S.u == null || reduceMotion) { setShown(S.mode); crossFade(to); finalRead(); announce(S.info); paintMarker(); return; }
    const d = Math.abs(to - S.u);
    S.target = null;
    S.anim = { from: S.u, to, t0: performance.now(), dur: Math.min(1400, 600 + 35 * d), climb: true };
    ns.lastClimb = { from: S.u, to, dur: S.anim.dur, t0: S.anim.t0 };
  }

  function mode(m, modPromise) {
    if (m === S.mode) return;
    S.mode = m;
    const token = ++S.token;
    S.mod = null;
    if (S.shown == null || reduceMotion) setShown(m);
    S.anim = { wait: true };
    paintMarker();
    Promise.resolve(modPromise).then((mod) => {
      if (token !== S.token) return;
      S.mod = mod;
      setTimeout(() => { if (token === S.token) pull('mode'); }, 0);
    }, () => { if (token === S.token) { S.anim = null; setShown(m); paintMarker(); } });
  }

  function render(t, force) {
    const dt = Math.min(100, S.last ? t - S.last : 16);
    S.last = t;
    let moving = false;
    const a = S.anim;
    if (a && !a.wait) {
      const p = Math.max(a.p || 0, clamp((t - a.t0) / a.dur, 0, 1)), u = a.from + (a.to - a.from) * smoothstep(0, 1, p);
      a.p = p;
      S.u = u;
      if (a.climb) {
        if (p >= 0.5) setShown(S.mode);
        FLOORS.forEach((f, i) => { if (u >= Math.min(f.a, f.b) - 0.15 && u <= Math.max(f.a, f.b) + 0.15) litAt[i] = t; });
        const [v, unit] = fmtParts(u);
        readV.textContent = v; readM.textContent = unit;
        if (ns.ladderFrame) ns.ladderFrame(u, t);
      }
      if (p >= 1) {
        S.anim = null; S.u = a.to;
        if (a.climb) { setShown(S.mode); finalRead(); if (S.info) announce(S.info); if (S.target != null) moving = true; }
        paintMarker();
      } else moving = true;
    } else if (!a && S.target != null && S.u != null) {
      const d = S.target - S.u;
      if (Math.abs(d) < 0.01) { S.u = S.target; S.target = null; } else { S.u += d * (1 - Math.exp(-dt / 250)); moving = true; }
    }
    if (rail && rail.label && S.u != null) { const c = S.anim && (S.anim.climb || S.anim.wait); if (c) rail.label(S.u, '', ''); else if (S.info) rail.label(S.u, readV.textContent.replace('\n', ' '), readM.textContent); }
    for (let k = 0; k < 2; k++) {
      const tg = S.segT[k], cur = S.segs[k];
      if (!tg) { S.segs[k] = null; continue; }
      if (!cur || reduceMotion || force) { S.segs[k] = tg.slice(); continue; }
      const f = 1 - Math.exp(-dt / 250);
      let still = true;
      for (let e = 0; e < 2; e++) { const d = tg[e] - cur[e]; if (Math.abs(d) > 0.01) { cur[e] += d * f; still = false; } else cur[e] = tg[e]; }
      if (!still) moving = true;
    }
    for (const v of views()) {
      if (S.u != null) { const py = Math.round(v.y(S.u) * 4) / 4; if (py !== v.py) { v.py = py; v.place(v.main, py); } }
      v.vb.forEach((el, k) => {
        const s = S.segs[k], key = s ? `${Math.round(v.y(s[0]) * 2)},${Math.round(v.y(s[1]) * 2)}` : '';
        if (key === v.vbKey[k]) return;
        v.vbKey[k] = key; el.classList.toggle('on', !!s); if (s) v.bar(el, s[0], s[1]);
      });
      if (S.cm != null && S.u != null) v.ring(v.ringEl, v.hair, S.u, S.cm);
      for (let i = 0; i < v.lit.length; i++) {
        const op = reduceMotion ? 0 : clamp(1 - (t - litAt[i]) / 300, 0, 1);
        if (op > 0 && (t - litAt[i]) > 0) moving = true;
        if (Math.abs(op - v.litOp[i]) > 0.01) { v.litOp[i] = op; v.lit[i].style.opacity = op; }
      }
    }
    return moving;
  }
  const litAt = new Float64Array(FLOORS.length).fill(-1e9);

  function loop(t) {
    S.raf = 0;
    const c0 = performance.now(), more = render(t);
    pushPerf(perf.ladder || (perf.ladder = []), performance.now() - c0);
    if (more) S.raf = requestAnimationFrame(loop);
    else S.last = 0;
  }
  function kick() { if (!S.raf) { S.last = 0; S.raf = requestAnimationFrame(loop); } }

  let lastFocus = null;
  function openPeek(asSheet) {
    if (peekOpen) return;
    peekOpen = true; sheetOpen = !!asSheet;
    peek.classList.toggle('sheet-mode', sheetOpen);
    peek.setAttribute('aria-modal', sheetOpen ? 'true' : 'false');
    peekGroup.toggleAttribute('aria-hidden', !sheetOpen);
    peek.hidden = false;
    read.setAttribute('aria-expanded', 'true');
    peekLines(S.info);
    buildPeek();
    paintMarker();
    render(performance.now(), true);
    if (!reduced && peek.animate && !sheetOpen) peekSvg.querySelectorAll('.fan').forEach((el, i, all) => el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.gentle, delay: 60 * (all.length - 1 - i), fill: 'backwards', easing: 'ease-out' }));
    lastFocus = document.activeElement;
    if (sheetOpen) {
      peekRadios.forEach((b) => { b.tabIndex = b.getAttribute('aria-checked') === 'true' ? 0 : -1; });
      (peekRadios.find((b) => b.tabIndex === 0) || peekClose).focus();
    } else peekRadios.forEach((b) => { b.tabIndex = -1; });
  }
  function closePeek(restore = true) {
    if (!peekOpen) return;
    const wasSheet = sheetOpen, had = peek.contains(document.activeElement);
    peekOpen = false; sheetOpen = false; peek.hidden = true;
    read.setAttribute('aria-expanded', 'false');
    if ((wasSheet || had) && restore) (lastFocus && lastFocus.isConnected ? lastFocus : track).focus();
  }
  const togglePeek = () => { if (peekOpen) closePeek(); else openPeek(!wide); };
  document.addEventListener('pointerdown', (e) => { if (peekOpen && !sheetOpen && !peek.contains(e.target) && !nav.contains(e.target)) closePeek(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && peekOpen) { e.stopPropagation(); closePeek(); } }, true);
  nav.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && sheetOpen) {
      const f = [peekClose, ...peekRadios.filter((b) => b.tabIndex === 0)];
      const i = f.indexOf(document.activeElement), n = e.shiftKey ? i - 1 : i + 1;
      e.preventDefault(); f[(n + f.length) % f.length].focus();
    }
  });
  track.addEventListener('click', togglePeek);
  track.addEventListener('keydown', (e) => { if (!wide && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openPeek(true); } });
  read.addEventListener('click', togglePeek);
  peekClose.addEventListener('click', () => closePeek());
  peekSel.addEventListener('click', (e) => { if (e.target.closest('.lp-brief')) { closePeek(false); import('./brief.js').then((b) => b.toggleBrief()); } });

  function keyNav(list, isVertical) {
    return (e) => {
      const vertical = isVertical();
      const b = e.target.closest('[role=radio]');
      if (!b) return;
      const k = FLOOR_ORDER.indexOf(b.dataset.mode);
      const up = vertical ? ['ArrowUp', 'ArrowRight'] : ['ArrowRight', 'ArrowUp'];
      const down = vertical ? ['ArrowDown', 'ArrowLeft'] : ['ArrowLeft', 'ArrowDown'];
      let next = null;
      if (up.includes(e.key)) next = FLOOR_ORDER[(k + 1) % 4];
      else if (down.includes(e.key)) next = FLOOR_ORDER[(k + 3) % 4];
      else if (e.key === 'Home') next = FLOOR_ORDER[0];
      else if (e.key === 'End') next = FLOOR_ORDER[3];
      if (!next) return;
      e.preventDefault();
      onPick(next);
      list().find((x) => x.dataset.mode === next).focus();
    };
  }
  group.addEventListener('keydown', keyNav(() => radios, () => wide));
  peekGroup.addEventListener('keydown', keyNav(() => peekRadios, () => true));
  const phoneQ = matchMedia('(max-width: 699.98px)');
  group.addEventListener('click', (e) => {
    const b = e.target.closest('[role=radio]');
    if (!b) return;
    if (phoneQ.matches && b.getAttribute('aria-checked') === 'true') { openPeek(true); return; }
    closePeek(false);
    onPick(b.dataset.mode);
  });
  peekGroup.addEventListener('click', (e) => { const b = e.target.closest('[role=radio]'); if (b) { closePeek(); onPick(b.dataset.mode); } });

  window.addEventListener('ladder', () => pull('event'));
  let relayout = 0;
  new ResizeObserver(() => { cancelAnimationFrame(relayout); relayout = requestAnimationFrame(() => { layout(); pull('event'); }); }).observe(nav);
  wideQ.addEventListener('change', layout);
  window.addEventListener('ladderfloors', () => { layout(); pull('event'); });
  layout();

  return { select, mode, togglePeek, get state() { return S; } };
}
