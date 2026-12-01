import { $, esc, fmtN, fmtShort, nightMjd } from './kit.js';

const day = (label) => fmtShort(nightMjd(+label));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const STEP_NAMES = { stars: 'stars', asteroids: 'asteroids', dm: 'dark matter', showcase: 'showcase', tonight: 'Tonight', earth: 'Earth', atmos: 'atmosphere', meteors: 'meteors', neutrinos: 'neutrino alerts' };
const MODE_NAMES = { stars: 'Stars', asteroids: 'Asteroids', dm: 'Dark matter', tonight: 'Tonight', earth: 'Earth' };
const LEVELS = { ok: 0, partial: 0, quiet: 1, warn: 2, bad: 3 };
const names = (keys, map) => keys.map((k) => map[k] || k).join(', ');

function headline(h) {
  const v = h.verdict || {};
  const live = `<a href="${esc(h.links.rubin)}" target="_blank" rel="noopener">Rubin’s live status ↗</a>`;
  switch (v.code) {
    case 'rubin-silent':
      return v.gap <= 3
        ? `Rubin has sent no alerts since ${day(v.since)}: ${plural(v.gap, 'quiet night', 'quiet nights')}. Short gaps are usually weather. ${live}`
        : `Rubin has sent no alerts since <b>${day(v.since)}</b>: ${plural(v.gap, 'silent night', 'silent nights')}. Both brokers agree, so the pause is at the telescope, not on this site. ${live} says why.`;
    case 'broker-lag':
      return `Rubin is still sending alerts (ANTARES has them up to ${day(v.ahead)}), but Fink stops at <b>${day(v.since)}</b>. This site reads Fink, so it waits for Fink to catch up.`;
    case 'pipeline':
      return `The last nightly refresh failed for <b>${esc(names(v.failed, STEP_NAMES))}</b>. Those parts show the data from the run before.`;
    case 'behind':
      return `Fink has data up to ${day(v.since)}, but ${esc(names(v.behind, MODE_NAMES))} on this page stop earlier. The nightly refresh ran out of time and catches up on the next run.`;
    case 'ok':
    case 'partial':
      return `All in step: Rubin observed on <b>${day(v.since)}</b>, the broker has it, and this page shows it.`;
    default:
      return 'Fink and ANTARES could not be reached during the last check, so the state upstream is unknown.';
  }
}

function spark(h) {
  const n = h.history.nights, W = 300, H = 46, bw = W / n.length, top = Math.max(1, ...n.map(([a]) => a));
  const k = Math.log10(top + 1), start = nightMjd(+h.history.start);
  const last = h.fink.last ? nightMjd(+h.fink.last) - start : -1;
  const bars = n.map(([a, vis], i) => {
    const x = (i * bw + 0.6).toFixed(1), tip = `${fmtShort(start + i)}: ${a ? `${fmtN(a)} alerts in ${vis} visits` : 'no alerts'}`;
    if (!a) return `<circle cx="${(i * bw + bw / 2).toFixed(1)}" cy="${H - 3}" r="0.9" class="z"><title>${tip}</title></circle>`;
    const bh = Math.max(2, (Math.log10(a + 1) / k) * (H - 8));
    return `<rect x="${x}" y="${(H - 2 - bh).toFixed(1)}" width="${(bw - 1.2).toFixed(1)}" height="${bh.toFixed(1)}" class="${i === last ? 'l' : 'b'}"><title>${tip}</title></rect>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Rubin alerts per night over the last ${n.length} nights, as counted by Fink">${bars}</svg>
    <div class="hx"><span>${fmtShort(start)}</span><span>alerts per night, log scale</span><span>today</span></div>`;
}

function rows(h) {
  const v = h.verdict || {}, out = [];
  const silent = v.code === 'rubin-silent';
  out.push(['Rubin', silent ? `silent since ${day(v.since)}` : h.fink.last || h.antares.last ? `last alerts ${day(h.fink.last || h.antares.last)}` : 'unknown']);
  out.push(['Fink broker', !h.reachable.fink ? 'unreachable at the last check' : h.fink.last ? `last night ${day(h.fink.last)} · ${fmtN(h.fink.night[0])} alerts, ${h.fink.night[1]} visits` : 'no nights in the last two months']);
  out.push(['ANTARES broker', !h.reachable.antares ? 'unreachable at the last check' : h.antares.last ? `last Rubin alert ${day(h.antares.last)} (cross-check)` : 'no Rubin alerts in the last two months']);
  const failed = Object.entries(h.steps).filter(([, s]) => s === 'failure' || s === 'fallback').map(([k]) => k);
  const ran = Object.values(h.steps).filter((s) => s === 'success').length;
  const when = `${fmtShort(nightMjd(+h.checked.slice(0, 10).replace(/-/g, '')))} ${h.checked.slice(11, 16)} UTC`;
  out.push(['Nightly refresh', `${esc(when)} · ${failed.length ? `<span class="bad">failed: ${esc(names(failed, STEP_NAMES))}</span>` : ran ? `all ${ran} steps ran` : 'steps did not report'}`]);
  const dates = Object.entries(h.site), uniq = [...new Set(dates.map(([, d]) => d))];
  out.push(['This page', uniq.length === 1 ? `every mode up to ${day(uniq[0])}` : dates.map(([m, d]) => `${MODE_NAMES[m] || m} ${day(d)}`).join(' · ')]);
  return out.map(([k, val]) => `<dt>${k}</dt><dd>${val}</dd>`).join('');
}

const hm = (iso) => (iso ? iso.slice(11, 16) : '');
function earth(h) {
  const e = h.earth, out = [];
  let level = 'ok';
  if (!e) return { html: '', level };
  const g = e.glm || {}, sats = Object.values(g), files = sats.reduce((a, x) => a + (x.files || 0), 0), expected = sats.reduce((a, x) => a + (x.expected || 0), 0), flashes = sats.reduce((a, x) => a + (x.flashes || 0), 0);
  const miss = expected ? 1 - files / expected : 1;
  let glm = `24 h to ${esc(hm(e.window && e.window[1]))} UTC · ${fmtN(files)} of ${fmtN(expected)} files · ${(flashes / 1e6).toFixed(2)} M flashes`;
  if (miss > 0.05) { level = 'warn'; glm += ` <span class="bad">GOES lightning is incomplete: ${Math.round(miss * 100)}% of files missing</span>`; }
  out.push(['Lightning (GOES GLM)', glm]);
  if (e.li && e.li.state === 'nightly') {
    const lm = e.li.expected ? 1 - e.li.files / e.li.expected : 0;
    out.push(['Lightning (MTG LI)', `24 h · ${fmtN(e.li.files)} of ${fmtN(e.li.expected)} products · ${(e.li.flashes / 1e6).toFixed(2)} M flashes${lm > 0.05 ? ` <span class="bad">${Math.round(lm * 100)}% of products missing</span>` : ''}`]);
    if (lm > 0.05) level = 'warn';
  } else if (e.li && e.li.state === 'error') {
    out.push(['Lightning (MTG LI)', '<span class="bad">could not be fetched at the last refresh; Europe and Africa are hatched</span>']);
    level = 'warn';
  }
  const sw = e.swpc || {}, name = { SOLAR1: 'SWFO-L1' }[sw.source] || sw.source;
  out.push(['Space weather (NOAA SWPC)', `${sw.reachable ? 'reachable' : '<span class="bad">unreachable at the last check</span>'} · live in your browser${name ? ` · L1 spacecraft ${esc(name)}` : ''}`]);
  out.push(['Aurora model (OVATION)', sw.ovationRun ? `run ${esc(hm(sw.ovationRun))} UTC kept nightly · live in your browser` : '<span class="bad">no run kept at the last check</span> · live in your browser']);
  return { html: out.map(([k, val]) => `<dt>${k}</dt><dd>${val}</dd>`).join(''), level };
}
const isoDay = (iso) => (iso ? new Date(iso).toUTCString().slice(5, 11).replace(/^0/, '') : '');
function neutrinos(h) {
  const nu = h.neutrinos;
  if (!nu) return { html: '', level: 'ok' };
  let v = `${fmtN(nu.alerts || 0)} alerts${nu.newest ? ` · newest ${esc(nu.newest)}, ${esc(isoDay(nu.newestT))}` : ''}${nu.lastTableRow ? ` · notice table to ${esc(isoDay(nu.lastTableRow))}` : ''}`;
  if (nu.tableLagging) v += ' <span class="bad">IceCube’s notice table has stalled; the newest alerts come from circulars only, without energy or chance</span>';
  return { html: `<dt>Neutrino alerts (IceCube via GCN)</dt><dd>${v}</dd>`, level: nu.tableLagging ? 'warn' : 'ok' };
}

const EARTH_STEPS = ['earth', 'atmos', 'meteors'];
function earthLine(h, ea) {
  const v = h.verdict || {}, failed = v.code === 'pipeline' ? (v.failed || []).filter((k) => EARTH_STEPS.includes(k)) : [];
  if (failed.length) return `The last nightly refresh failed for <b>${esc(names(failed, STEP_NAMES))}</b>. Those parts show the data from the run before.`;
  if (!ea.html) return 'The last check carried no report on Earth’s feeds.';
  const to = hm(h.earth.window && h.earth.window[1]), span = to ? `the 24 h to <b>${esc(to)} UTC</b>` : 'the last 24 h';
  return ea.level === 'ok'
    ? `Lightning for ${span} is in. Space weather and the aurora model are read live in your browser.`
    : `Lightning for ${span} is incomplete; the rows below say what is missing.`;
}

let report = null;
function render() {
  const box = $('#health'), dot = $('#hDot');
  if (!box || !report) return;
  const { h, stale, ea, nu } = report, floor = document.body.dataset.mode, onEarth = floor === 'earth';
  const v = h.verdict, earthFailed = v.code === 'pipeline' && (v.failed || []).some((k) => EARTH_STEPS.includes(k));
  const rubin = (lead) => `<p class="hl">${headline(h)}${lead ? stale : ''}</p>${spark(h)}<dl>${rows(h)}${nu.html}</dl>`;
  const earthPart = (lead) => (lead || ea.html ? `<p class="hl">${earthLine(h, ea)}${lead ? stale : ''}</p>${ea.html ? `<dl>${ea.html}</dl>` : ''}` : '');
  const first = onEarth ? earthPart(true) : rubin(true), rest = onEarth ? rubin(false) : earthPart(false);
  box.innerHTML = `<h3>Data health</h3>${first}${rest ? `<h3 class="oth">Other floors</h3>${rest}` : ''}`;
  box.hidden = false;
  const worst = (...levels) => levels.reduce((a, b) => ((LEVELS[b] || 0) > (LEVELS[a] || 0) ? b : a), 'ok');
  const own = onEarth ? worst(ea.level, earthFailed ? v.level : 'ok') : worst(v.level, floor === 'stars' ? nu.level : 'ok');
  dot.dataset.level = worst(own, stale ? 'warn' : 'ok');
  dot.title = box.querySelector('.hl').textContent;
  dot.hidden = false;
}

async function load() {
  const box = $('#health');
  if (!box) return;
  let h;
  try {
    const r = await fetch('data/health.json');
    if (!r.ok) return;
    h = await r.json();
  } catch {
    return;
  }
  if (!h || !h.verdict || !h.history) return;
  const age = (Date.now() - Date.parse(h.checked.replace('Z', ':00Z'))) / 36e5;
  const stale = age > 36 ? ` <span class="bad">The last check was ${plural(Math.round(age / 24), 'day', 'days')} ago; the nightly refresh may not have run.</span>` : '';
  report = { h, stale, ea: earth(h), nu: neutrinos(h) };
  render();
  new MutationObserver(render).observe(document.body, { attributes: true, attributeFilter: ['data-mode'] });
}

load();
