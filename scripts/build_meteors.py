import argparse
import bisect
import datetime
import gzip
import json
import math
import os
import random
import re
import statistics
import sys
import time
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
GMN_DAILY = 'https://globalmeteornetwork.org/data/traj_summary_data/daily/'
GMN_YESTERDAY = GMN_DAILY + 'traj_summary_yesterday.txt'
SBDB = 'https://ssd-api.jpl.nasa.gov/sbdb.api?full-prec=1&sstr='
UA = 'observatory-data-fetch'
CREDIT = ('Meteor trajectories and orbits: Global Meteor Network (globalmeteornetwork.org), CC BY 4.0; '
          'Vida et al. 2021, MNRAS 506, 5046. Shower names: IAU Meteor Data Center. Parent-body orbits: JPL SBDB.')

PARENTS = {
    'GEM': ('3200', '(3200) Phaethon', 'asteroid'),
    'QUA': ('196256', '(196256) 2003 EH1', 'asteroid'),
    'PER': ('109P', '109P/Swift-Tuttle', 'comet'),
    'LEO': ('55P', '55P/Tempel-Tuttle', 'comet'),
    'ORI': ('1P', '1P/Halley', 'comet'),
    'ETA': ('1P', '1P/Halley', 'comet'),
    'STA': ('2P', '2P/Encke', 'comet'),
    'NTA': ('2P', '2P/Encke', 'comet'),
    'LYR': ('C/1861 G1', 'C/1861 G1 (Thatcher)', 'comet'),
    'DRA': ('21P', '21P/Giacobini-Zinner', 'comet'),
    'URS': ('8P', '8P/Tuttle', 'comet'),
    'CAP': ('169P', '169P/NEAT', 'comet'),
    'JBO': ('7P', '7P/Pons-Winnecke', 'comet'),
    'PPU': ('26P', '26P/Grigg-Skjellerup', 'comet'),
    'MON': ('C/1917 F1', 'C/1917 F1 (Mellish)', 'comet'),
    'AUR': ('C/1911 N1', 'C/1911 N1 (Kiess)', 'comet'),
    'PHO': ('289P', '289P/Blanpain', 'comet'),
}

C = dict(id=0, jd=1, utc=2, iau=3, code=4, sol=5, ra=7, sra=8, dec=9, sdec=10, vg=15, svg=16, vh=21,
         a=23, sa=24, e=25, se=26, i=27, si=28, peri=29, speri=30, node=31, snode=32, q=37, sq=38, f=39, M=41,
         tj=49, elev=57, vi=59, latb=63, lonb=65, htb=67, shtb=68, late=69, lone=71, hte=73, shte=74,
         dur=75, mag=76, pkht=77, mass=79, qc=80, fiterr=81, begin=82, endin=83, ns=84, stations=85)
HEAD = {23: 'a', 25: 'e', 27: 'i', 29: 'peri', 31: 'node', 37: 'q', 41: 'M', 67: 'HtBeg', 73: 'HtEnd', 76: 'Peak', 84: 'Num'}
NCOL = 86
R_EARTH = 6371.0
TERM_CAP = {'bright': 4.0}


def fetch(url, timeout=120, tries=3):
    last = None
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept-Encoding': 'gzip'})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                body = r.read()
                if r.headers.get('Content-Encoding') == 'gzip':
                    body = gzip.decompress(body)
                return body, dict(r.headers)
        except Exception as ex:
            last = ex
            time.sleep(2 * (k + 1))
    raise last


def sol_lon(t):
    T = (t - datetime.datetime(2000, 1, 1, 12, tzinfo=datetime.timezone.utc)).total_seconds() / 86400 / 36525
    M = math.radians(357.52911 + 35999.05029 * T)
    c = (1.914602 - 0.004817 * T) * math.sin(M) + 0.019993 * math.sin(2 * M) + 0.000289 * math.sin(3 * M)
    return (280.46646 + 36000.76983 * T + c - 1.397 * T) % 360


def sol_time(lam, near):
    t = near
    for _ in range(6):
        d = (lam - sol_lon(t) + 180) % 360 - 180
        t += datetime.timedelta(days=d / 0.9856)
    return t


def pick_daily(now, min_age_h):
    body, _ = fetch(GMN_DAILY, timeout=60)
    names = sorted(set(re.findall(r'traj_summary_(\d{8})_solrange_([\d.]+)-([\d.]+)\.txt', body.decode('utf-8', 'replace'))))
    best = None
    for day, lo, hi in names:
        start = datetime.datetime.strptime(day, '%Y%m%d').replace(tzinfo=datetime.timezone.utc)
        if start < now - datetime.timedelta(days=10):
            continue
        end = sol_time(float(hi) % 360, start + datetime.timedelta(days=1))
        if end <= now - datetime.timedelta(hours=min_age_h) and (best is None or end > best[0]):
            best = (end, f'traj_summary_{day}_solrange_{lo}-{hi}.txt')
    if best is None:
        raise ValueError('no finished solar-longitude day in the GMN daily index')
    return GMN_DAILY + best[1], best[0]


def num(x):
    try:
        v = float(x)
    except ValueError:
        return None
    return v if math.isfinite(v) else None


def check_header(lines):
    names = None
    for ln in lines:
        if ln.startswith('#') and 'Unique trajectory' in ln:
            names = [c.strip() for c in ln.lstrip('#').split(';')]
            break
    if names is None or len(names) != NCOL:
        raise ValueError(f'unexpected GMN header: {None if names is None else len(names)} columns')
    for k, want in HEAD.items():
        if not names[k].startswith(want):
            raise ValueError(f'GMN column {k} is {names[k]!r}, expected {want!r}')


def parse(text):
    lines = text.replace('\r', '').split('\n')
    check_header(lines[:6])
    gen = None
    m = re.search(r'Summary generated on (\S+ \S+)', lines[0])
    if m:
        gen = m.group(1)[:19].replace(' ', 'T') + 'Z'
    out, bad = [], 0
    for ln in lines:
        if not ln or ln.startswith('#'):
            continue
        cells = [c.strip() for c in ln.split(';')]
        if len(cells) != NCOL or '\x00' in ln:
            bad += 1
            continue
        r = {}
        for k, c in C.items():
            if k in ('id', 'utc', 'code', 'begin', 'endin', 'stations'):
                r[k] = cells[c]
            else:
                r[k] = num(cells[c])
        if None in (r['jd'], r['vg'], r['latb'], r['lonb'], r['htb'], r['late'], r['lone'], r['hte'], r['e'], r['q']) \
                or r['vg'] <= 0 or r['htb'] < r['hte']:
            bad += 1
            continue
        r['code'] = r['code'] if re.fullmatch(r'[A-Z]{3}', r['code']) else None
        r['both'] = r['begin'] == 'True' and r['endin'] == 'True'
        r['ns'] = int(r['ns'] or 2)
        out.append(r)
    out.sort(key=lambda r: r['jd'])
    return out, bad, gen


def ecef(lat, lon, h):
    la, lo, rr = math.radians(lat), math.radians(lon), R_EARTH + h
    return rr * math.cos(la) * math.cos(lo), rr * math.cos(la) * math.sin(lo), rr * math.sin(la)


def path_km(r):
    a, b = ecef(r['latb'], r['lonb'], r['htb']), ecef(r['late'], r['lone'], r['hte'])
    return math.dist(a, b)


def earth_r(sol):
    g = math.radians((sol if sol is not None else 0) - 282.9)
    return 1.00014 - 0.01671 * math.cos(g) - 0.00014 * math.cos(2 * g)


def vg_ceiling(sol):
    r = earth_r(sol)
    return 42.122 / math.sqrt(r) + 29.785 * math.sqrt(2 / r - 1)


def clamp(x, lo=0.0, hi=1.0):
    return max(lo, min(hi, x))


def quality(r):
    qc = clamp((r['qc'] or 0) / 15)
    ns = 1.0 if r['ns'] >= 3 else 0.85
    svg = r['svg'] if r['svg'] is not None else 9
    qv = clamp((0.02 * r['vg'] + 0.2) / max(svg, 1e-3))
    srad = math.hypot((r['sra'] or 9) * math.cos(math.radians(r['dec'] or 0)), r['sdec'] or 9)
    qr = clamp(0.5 / max(srad, 1e-3))
    qf = clamp(120 / max(r['fiterr'] or 999, 1))
    return qc * ns * qv * qr * qf


def end_height_model(rows):
    pts = sorted((r['vi'], r['hte']) for r in rows if r['both'] and r['vi'])
    if len(pts) < 30:
        return None
    centres, meds = [], []
    step = max(30, len(pts) // 14)
    for k in range(0, len(pts), step):
        chunk = pts[k:k + step]
        if len(chunk) < 15:
            break
        centres.append(statistics.median(p[0] for p in chunk))
        meds.append(statistics.median(p[1] for p in chunk))

    def expect(v):
        if v <= centres[0]:
            return meds[0]
        if v >= centres[-1]:
            return meds[-1]
        j = bisect.bisect_left(centres, v)
        w = (v - centres[j - 1]) / (centres[j] - centres[j - 1] or 1)
        return meds[j - 1] + w * (meds[j] - meds[j - 1])

    res = [h - expect(v) for v, h in pts]
    mid = statistics.median(res)
    sig = max(2.0, 1.4826 * statistics.median(abs(x - mid) for x in res))
    return expect, sig


def fmt_signed(x, nd=1):
    s = f'{abs(x):.{nd}f}'
    return ('−' if x < 0 else '+') + s if x != 0 else s


def score(r, model, shower_n, mdc):
    terms, why = {}, []
    mag = r['mag']
    if mag is not None:
        terms['bright'] = max(0.0, (-1 - mag) / 1.5)
        if mag <= -4:
            why.append(['fireball', f'Fireball: peak magnitude {fmt_signed(mag)} (fireballs start at −4)'])
        elif mag <= -2:
            why.append(['bright', f'Bright: peak magnitude {fmt_signed(mag)}'])
    if model and r['both'] and r['vi']:
        expect, sig = model
        dh = r['hte'] - expect(r['vi'])
        z = dh / sig
        terms['deep'] = max(0.0, -z - 1.5)
        if z <= -2.5:
            why.append(['deep', f'Burned down to {r["hte"]:.0f} km, {-dh:.0f} km deeper than usual at {r["vi"]:.0f} km/s'])
    vg = r['vg']
    ceil = vg_ceiling(r['sol'])
    terms['fast'] = max(0.0, (min(vg, ceil) - 62) / 4)
    if vg > ceil + 0.3:
        why.append(['fast', f'{vg:.1f} km/s: above the {ceil:.1f} km/s limit for anything bound to the Sun, so its speed is likely overestimated'])
    elif vg >= 66:
        why.append(['fast', f'{vg:.0f} km/s, nearly head-on: the limit for anything bound to the Sun is {ceil:.1f} km/s'])
    vi = r['vi'] or vg
    terms['slow'] = max(0.0, (14 - vg) / 2)
    if vg <= 12:
        why.append(['slow', f'Slow: hit the air at {vi:.1f} km/s; nothing can arrive slower than 11.2'])
    length = path_km(r)
    elev = r['elev'] if r['elev'] is not None else 90
    terms['grazer'] = max(0.0, (15 - elev) / 5) if length >= 80 else 0.0
    if elev < 10 and length >= 100:
        why.append(['grazer', f'Earth-grazer: came in {elev:.0f}° above the horizon, {length:.0f} km of glowing path'])
    terms['long'] = max(0.0, (length - 100) / 80) + max(0.0, ((r['dur'] or 0) - 2) / 2)
    if (length >= 160 or (r['dur'] or 0) >= 3) and not (elev < 10 and length >= 100):
        why.append(['long', f'Long: {length:.0f} km in {r["dur"] or 0:.1f} s'])
    e, se = r['e'], r['se'] or 0
    unbound = e - 3 * se > 1
    if unbound:
        terms['unbound'] = 1.0
        why.append(['unbound', f'Measured orbit is open (e = {e:.2f} ± {se:.2f}); almost always a measurement error, not a visitor from another star'])
    q = r['q']
    terms['sunskim'] = max(0.0, (0.06 - q) / 0.03)
    if q < 0.05:
        why.append(['sunskim', f'Its orbit dips to {q:.3f} AU from the Sun, {q * 215.03:.0f} solar radii from its centre'])
    terms['stations'] = 0.5 * max(0.0, (r['ns'] - 4) / 4)
    if r['ns'] >= 8:
        why.append(['stations', f'Seen by {r["ns"]} stations'])
    code = r['code']
    if code and shower_n.get(code, 0) >= 5:
        terms['shower'] = 0.6
    if code:
        m = mdc.get(code) or {}
        name = m.get('name') or code
        par = PARENTS.get(code)
        tail = f' · debris of {par[1]}' if par else ('' if m.get('est') else ' · not yet a confirmed shower')
        why.insert(0, ['shower', name + tail])
    raw = sum(min(v, TERM_CAP.get(k, 3.0)) for k, v in terms.items())
    return raw, why, unbound


def select(rows, nfg, per_shower_cap, max_unbound, reserve_cap):
    shower_n = {}
    for r in rows:
        if r['code']:
            shower_n[r['code']] = shower_n.get(r['code'], 0) + 1
    chosen, used = [], set()
    count_sh, n_unb = {}, 0
    showers = sorted((c for c, n in shower_n.items() if n >= 5), key=lambda c: -shower_n[c])[:reserve_cap]
    best_of = {}
    for r in rows:
        c = r['code']
        if c in showers and r['Q'] >= 0.6 and (c not in best_of or r['S'] > best_of[c]['S']):
            best_of[c] = r
    for c in showers:
        best = best_of.get(c)
        if best is not None:
            chosen.append(best)
            used.add(best['id'])
            count_sh[c] = 1
    for r in sorted(rows, key=lambda r: -r['S']):
        if len(chosen) >= nfg:
            break
        if r['id'] in used or r['Q'] < 0.5 or r['S'] <= 0:
            continue
        if r['code'] and count_sh.get(r['code'], 0) >= per_shower_cap:
            continue
        if r['unbound']:
            if n_unb >= max_unbound or r['Q'] < 0.8:
                continue
            n_unb += 1
        chosen.append(r)
        used.add(r['id'])
        if r['code']:
            count_sh[r['code']] = count_sh.get(r['code'], 0) + 1
    chosen.sort(key=lambda r: -r['S'])
    return chosen, used, shower_n


def jd_to_iso(jd):
    t = datetime.datetime(2000, 1, 1, 12, tzinfo=datetime.timezone.utc) + datetime.timedelta(days=jd - 2451545.0)
    return t.strftime('%Y-%m-%dT%H:%M:%SZ')


def moon_illum(jd):
    d = jd - 2451545.0
    D = math.radians((297.8501921 + 12.19074912 * d) % 360)
    Ms = math.radians((357.5291092 + 0.98560028 * d) % 360)
    Mm = math.radians((134.9633964 + 13.06499295 * d) % 360)
    i = math.radians(180 - math.degrees(D) - 6.289 * math.sin(Mm) + 2.1 * math.sin(Ms)
                     - 1.274 * math.sin(2 * D - Mm) - 0.658 * math.sin(2 * D) - 0.214 * math.sin(2 * Mm)
                     - 0.11 * math.sin(D))
    waxing = math.sin(D) > 0
    return round((1 + math.cos(i)) / 2, 2), waxing


def r_(x, nd):
    return None if x is None else round(x, nd)


def elements(r):
    a = r['a']
    if a is not None and abs(a) > 1e5:
        a = None
    return [r_(a, 4), r_(r['e'], 5), r_(r['i'], 3), r_(r['node'], 4), r_(r['peri'], 3), r_(r['M'], 3),
            round(r['jd'] - 2400000.5, 6)]


def fg_record(r, t0):
    return {
        'id': r['id'], 't': round((r['jd'] - t0) * 86400, 2), 'sh': r['code'],
        'b': [round(r['latb'], 4), round(r['lonb'], 4), round(r['htb'], 2)],
        'e': [round(r['late'], 4), round(r['lone'], 4), round(r['hte'], 2)],
        'pk': r_(r['pkht'], 1), 'mag': r_(r['mag'], 2), 'vg': round(r['vg'], 2), 'svg': r_(r['svg'], 2),
        'vi': r_(r['vi'], 2), 'dur': r_(r['dur'], 2), 'elev': r_(r['elev'], 1), 'len': round(path_km(r), 1),
        'rad': [r_(r['ra'], 2), r_(r['dec'], 2)], 'srad': [r_(r['sra'], 2), r_(r['sdec'], 2)],
        'el': elements(r), 'sel': [r_(r['sa'], 4), r_(r['se'], 4), r_(r['si'], 3), r_(r['snode'], 4), r_(r['speri'], 3)],
        'q': round(r['q'], 4), 'tj': r_(r['tj'], 2), 'g': r_(r['mass'] * 1000 if r['mass'] is not None and r['mass'] > 0 else None, 4),
        'ns': r['ns'], 'qc': r_(r['qc'], 1), 'Q': round(r['Q'], 2), 'S': round(r['S'], 2),
        'unb': r['unbound'], 'why': r['why'],
    }


BG_COLS = ['t', 'latb', 'lonb', 'dlat', 'dlon', 'hb', 'he', 'mag', 'vg', 'sh', 'q', 'e', 'i', 'node', 'peri']
BG_SCALE = [1, 100, 100, 100, 100, 10, 10, 10, 10, 1, 1000, 1000, 10, 10, 10]


def bg_columns(rows, t0, shower_index):
    cols = [[] for _ in BG_COLS]
    for r in rows:
        dlon = (r['lone'] - r['lonb'] + 540) % 360 - 180
        vals = [(r['jd'] - t0) * 86400, r['latb'], r['lonb'], r['late'] - r['latb'], dlon, r['htb'], r['hte'],
                r['mag'] if r['mag'] is not None else 99, r['vg'], shower_index.get(r['code'], -1),
                r['q'], min(r['e'], 9.999), r['i'] or 0, r['node'] or 0, r['peri'] or 0]
        for k, v in enumerate(vals):
            cols[k].append(int(round(v * BG_SCALE[k])))
    return dict(zip(BG_COLS, cols))


def hist(vals, lo, hi, step):
    n = [0] * int(round((hi - lo) / step))
    for v in vals:
        if v is None:
            continue
        k = int((v - lo) // step)
        if 0 <= k < len(n):
            n[k] += 1
    return {'lo': lo, 'step': step, 'n': n}


def coverage(rows, cell=2):
    cnt = {}
    for r in rows:
        k = (int(math.floor(r['latb'] / cell)), int(math.floor(((r['lonb'] + 180) % 360 - 180) / cell)))
        cnt[k] = cnt.get(k, 0) + 1
    return {'cell': cell, 'cells': [[a * cell, b * cell, n] for (a, b), n in sorted(cnt.items())]}


def median_el(rs):
    out = {}
    for k in ('q', 'e', 'i', 'node', 'peri', 'vg', 'ra', 'dec'):
        v = [r[k] for r in rs if r[k] is not None]
        if v:
            if k in ('node', 'peri', 'ra'):
                s = sum(math.sin(math.radians(x)) for x in v)
                c = sum(math.cos(math.radians(x)) for x in v)
                out[k] = round(math.degrees(math.atan2(s, c)) % 360, 2)
            else:
                out[k] = round(statistics.median(v), 4 if k in ('q', 'e') else 2)
    return out


def sbdb_parent(desig):
    body, _ = fetch(SBDB + urllib.parse.quote(desig), timeout=20, tries=1)
    d = json.loads(body)
    o = d['orbit']
    el = {x['name']: float(x['value']) for x in o['elements'] if x.get('value') not in (None, '')}
    ep = float(o['epoch']) - 2400000.5
    return {'name': d['object']['fullname'], 'el': [round(el['a'], 6), round(el['e'], 6), round(el['i'], 4),
                                                   round(el['om'], 4), round(el['w'], 4), round(el['ma'] % 360, 4),
                                                   round(ep, 1)],
            'q': round(el['q'], 6)}


def parents_for(codes, prev, offline, cache):
    out, failed = {}, []
    old = dict(cache or {})
    old.update({p['id']: p for p in (prev or {}).get('parents', [])})
    for code in codes:
        if code not in PARENTS:
            continue
        desig, label, kind = PARENTS[code]
        if desig in out:
            out[desig]['showers'].append(code)
            continue
        rec = None
        if not offline:
            try:
                rec = sbdb_parent(desig)
            except Exception:
                rec, offline = None, True
        if rec is None and desig in old:
            rec = {k: old[desig][k] for k in ('name', 'el', 'q')}
        if rec is None:
            failed.append(desig)
            continue
        out[desig] = {'id': desig, 'label': label, 'kind': kind, 'name': rec['name'], 'el': rec['el'], 'q': rec['q'],
                      'showers': [code], 'src': 'JPL SBDB osculating elements, heliocentric ecliptic J2000'}
    return list(out.values()), failed


def build(text, mdc, prev, args, source):
    t_start = time.time()
    rows, bad, gen = parse(text)
    if len(rows) < args.min_rows:
        raise SystemExit(f'only {len(rows)} usable trajectories (bad {bad}); refusing to overwrite')
    shower_n = {}
    for r in rows:
        if r['code']:
            shower_n[r['code']] = shower_n.get(r['code'], 0) + 1
    model = end_height_model(rows)
    for r in rows:
        r['Q'] = quality(r)
        raw, why, unb = score(r, model, shower_n, mdc)
        r['S'], r['why'], r['unbound'] = raw * r['Q'], why, unb
    fg, used, _ = select(rows, args.fg, args.per_shower, args.max_unbound, args.reserve)
    t0 = rows[0]['jd']
    codes = sorted(shower_n, key=lambda c: -shower_n[c])
    shower_index = {c: k for k, c in enumerate(codes)}
    rest = [r for r in rows if r['id'] not in used]
    nrest = len(rest)
    if nrest > args.bg_cap:
        rng = random.Random(int(t0 * 10))
        rest = sorted(rng.sample(rest, args.bg_cap), key=lambda r: r['jd'])
    groups = {}
    for r in rows:
        if r['code']:
            groups.setdefault(r['code'], []).append(r)
    showers = []
    for c in codes:
        rs = groups[c]
        m = mdc.get(c) or {}
        rec = {'c': c, 'no': int(rs[0]['iau']) if rs[0]['iau'] is not None else m.get('no'), 'name': m.get('name', c),
               'est': bool(m.get('est')), 'n': len(rs), 'med': median_el(rs)}
        ref = {k: m[k] for k in ('los', 'ra', 'dec', 'vg', 'q', 'e', 'inc', 'node', 'peri') if k in m}
        if ref:
            rec['mdc'] = ref
            rec['mdcRef'] = m.get('ref')
        if c in PARENTS:
            rec['parent'] = PARENTS[c][0]
        showers.append(rec)
    parents, pfail = parents_for(codes, prev, args.offline, load_json(args.parents_cache))
    jd0, jd1 = rows[0]['jd'], rows[-1]['jd']
    illum, waxing = moon_illum((jd0 + jd1) / 2)
    n_e1 = sum(1 for r in rows if r['e'] >= 1)
    n_e3 = sum(1 for r in rows if r['unbound'])
    sols = [r['sol'] for r in rows if r['sol'] is not None]
    meta = {
        'source': source, 'generated': gen, 'built': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
        't0': jd_to_iso(jd0), 't1': jd_to_iso(jd1), 'jd0': round(jd0, 6), 'solLon': [round(min(sols), 3), round(max(sols), 3)],
        'n': len(rows), 'dropped': bad, 'nFg': len(fg), 'nBg': len(rest), 'nBgOf': nrest,
        'nShower': sum(shower_n.values()), 'nSporadic': len(rows) - sum(shower_n.values()),
        'south': sum(1 for r in rows if r['latb'] < 0), 'eGe1': n_e1, 'unbound3s': n_e3,
        'moon': {'illum': illum, 'waxing': waxing},
        'endModel': None if model is None else {'sigmaKm': round(model[1], 1)},
        'parentsMissing': pfail,
        'frame': 'el = [a AU, e, i, node, peri, M (deg, heliocentric ecliptic J2000), epoch MJD UTC]; a null if |a| > 1e5',
        'bgScale': dict(zip(BG_COLS, BG_SCALE)),
        'licence': 'CC BY 4.0', 'credit': CREDIT,
    }
    out = {
        'v': 1, 'meta': meta, 'showers': showers, 'parents': parents,
        'fg': [fg_record(r, t0) for r in fg],
        'bg': bg_columns(rest, t0, shower_index),
        'hist': {'htBeg': hist([r['htb'] for r in rows if r['both']], 40, 140, 2),
                 'htEnd': hist([r['hte'] for r in rows if r['both']], 20, 130, 2),
                 'mag': hist([r['mag'] for r in rows], -8, 6, 0.5),
                 'vg': hist([r['vg'] for r in rows], 0, 76, 2),
                 'hour': hist([(r['jd'] - jd0) * 24 for r in rows], 0, 24, 1)},
        'cover': coverage(rows),
    }
    end = datetime.datetime.strptime(meta['t1'], '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=datetime.timezone.utc)
    meta['ageH'] = round((datetime.datetime.now(datetime.timezone.utc) - end).total_seconds() / 3600, 1)
    meta['secs'] = round(time.time() - t_start, 2)
    return out


def load_json(fn):
    try:
        with open(fn, encoding='utf-8') as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def main():
    ap = argparse.ArgumentParser(description="Build the site's meteors.json from the Global Meteor Network daily trajectory summary.")
    ap.add_argument('--url', default='auto', help="'auto' picks the newest solar-longitude day that ended at least --min-age hours ago")
    ap.add_argument('--min-age', type=float, default=20.0)
    ap.add_argument('--file', help='read a local GMN traj_summary file instead of fetching')
    ap.add_argument('--out', default='meteors.json')
    ap.add_argument('--mdc', default=os.path.join(HERE, 'showers-mdc.json'))
    ap.add_argument('--save-raw', help='also save the fetched GMN text here')
    ap.add_argument('--fg', type=int, default=100)
    ap.add_argument('--per-shower', type=int, default=50)
    ap.add_argument('--max-unbound', type=int, default=3)
    ap.add_argument('--reserve', type=int, default=25)
    ap.add_argument('--bg-cap', type=int, default=3000)
    ap.add_argument('--min-rows', type=int, default=200)
    ap.add_argument('--offline', action='store_true', help='do not call JPL SBDB; reuse parents from the previous output or the cache')
    ap.add_argument('--parents-cache', default=os.path.join(HERE, 'parents-sbdb.json'))
    ap.add_argument('--write-parents-cache', action='store_true', help='fetch every known parent from JPL SBDB into --parents-cache and exit')
    args = ap.parse_args()
    if args.write_parents_cache:
        cache = {}
        for desig, label, kind in PARENTS.values():
            if desig not in cache:
                cache[desig] = sbdb_parent(desig)
        with open(args.parents_cache, 'w', encoding='utf-8') as fh:
            json.dump(cache, fh, separators=(',', ':'), ensure_ascii=False)
        print('wrote', args.parents_cache, len(cache), 'parents')
        return 0
    t0 = time.time()
    if args.file:
        with open(args.file, encoding='utf-8', errors='replace') as fh:
            text = fh.read()
        source = os.path.basename(args.file)
    else:
        url = args.url
        if url == 'auto':
            try:
                url, _ = pick_daily(datetime.datetime.now(datetime.timezone.utc), args.min_age)
            except Exception as ex:
                print('daily index failed, using yesterday:', ex)
                url = GMN_YESTERDAY
        body, hdr = fetch(url)
        text = body.decode('utf-8', errors='replace')
        source = url
        if args.save_raw:
            with open(args.save_raw, 'w', encoding='utf-8') as fh:
                fh.write(text)
    t_fetch = time.time() - t0
    mdc = load_json(args.mdc) or {}
    prev = load_json(args.out)
    out = build(text, mdc, prev, args, source)
    out['meta']['fetchSecs'] = round(t_fetch, 2)
    body = json.dumps(out, separators=(',', ':'), ensure_ascii=False)
    tmp = args.out + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as fh:
        fh.write(body)
    os.replace(tmp, args.out)
    gz = len(gzip.compress(body.encode('utf-8'), 9))
    m = out['meta']
    print(f"wrote {args.out}: {len(body) / 1024:.0f} KB, {gz / 1024:.0f} KB gzip; {m['n']} trajectories "
          f"({m['dropped']} dropped), fg {m['nFg']}, bg {m['nBg']} of {m['nBgOf']}, showers {len(out['showers'])}, "
          f"parents {[p['id'] for p in out['parents']]}; fetch {t_fetch:.1f} s, total {time.time() - t0:.1f} s")
    return 0


if __name__ == '__main__':
    sys.exit(main())
