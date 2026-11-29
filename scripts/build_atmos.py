import argparse
import base64
import concurrent.futures
import datetime
import gzip
import hashlib
import io
import json
import math
import os
import re
import shutil
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import zlib

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from grib2lite import decode as grib_decode
import nc3lite

ROOT = os.path.dirname(HERE)
SITE_DATA = os.path.join(ROOT, 'site', 'data')
CACHE = os.path.join(ROOT, 'data', 'atmos')
UA = 'Mozilla/5.0 (compatible; static-site-build)'
EUM = 'https://api.eumetsat.int/'
R_KM = 6371.0
NEAR_KM = 50.0
MAP_GRID = 0.5
TOPS_DIR = 'atmos-tops'
GOES = [{'id': 'G19', 'bucket': 'noaa-goes19', 'name': 'GOES-19 ABI'}, {'id': 'G18', 'bucket': 'noaa-goes18', 'name': 'GOES-18 ABI'}]
MTG_CTTH = 'EO:EUM:DAT:0681'
ASCAT = 'EO:EUM:DAT:METOP:OAS025'
S5P = 'https://meeo-s5p.s3.amazonaws.com/'
OZONE_WATCH = 'https://ozonewatch.gsfc.nasa.gov/'
DU_PER_MOL_M2 = 2241.3962
HOLE_DU = 220.0
OZ_EDGE = -45
OZ_QA = 50
GFS = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com/'
GFS_LEVELS = {'10 m above ground': ('10_m_above_ground', 0.5), '250 mb': ('250_mb', 1.0)}
GDACS = 'https://www.gdacs.org/gdacsapi/api/'
IBTRACS = 'https://www.ncei.noaa.gov/data/international-best-track-archive-for-climate-stewardship-ibtracs/v04r01/access/csv/ibtracs.ACTIVE.list.v04r01.csv'
NHC = 'https://www.nhc.noaa.gov/'
NHC_BTK = 'https://ftp.nhc.noaa.gov/atcf/btk/'
JTWC_RSS = 'https://www.metoc.navy.mil/jtwc/rss/jtwc.rss'
ASCAT_RADIUS_KM = 1000.0
ASCAT_REJECT = ('knmi_quality_control_fails', 'variational_quality_control_fails', 'distance_to_gmf_too_large', 'data_are_redundant',
                'wind_inversion_not_successful', 'not_usable_for_visualisation', 'not_enough_good_sigma0_for_wind_retrieval',
                'some_portion_of_wvc_is_over_land', 'some_portion_of_wvc_is_over_ice')
ONE_MIN_AGENCIES = ('hurdat_atl', 'hurdat_epa', 'atcf', 'tcvitals', 'jtwc', 'nhc', 'cphc')
AVG_MINUTES = {'tokyo': 10, 'reunion': 10, 'bom': 10, 'nadi': 10, 'wellington': 10, 'hko': 10, 'newdelhi': 3, 'cma': 2, 'rsmc': 10}
TEN_TO_ONE = 0.93
TO_1MIN = {2: 1.0, 3: 1.0, 10: 1 / TEN_TO_ONE}
WIND_RULE = {'factor10to1': TEN_TO_ONE, 'factor3or2to1': 1.0, 'range': [0.88, 0.95], 'effect': [-0.02, 0.06],
             'source': 'Harper, Kepert and Ginger 2010, Guidelines for converting between various wind averaging periods in tropical cyclone conditions, WMO/TD-No. 1555: at sea, 10-min = 0.93 x 1-min; at sea a 2- or 3-min mean equals the 1-min (draft table, Harper et al. 2008)',
             'scale': 'Saffir-Simpson on 1-min sustained wind in kt: TD < 34, TS 34-63, 1: 64-82, 2: 83-95, 3: 96-112, 4: 113-136, 5: >= 137'}


def log(msg):
    print(msg, flush=True)


def warn(msg):
    print('::warning::' + msg, flush=True)


def now_utc():
    return datetime.datetime.now(datetime.timezone.utc)


def iso(dt):
    return dt.strftime('%Y-%m-%dT%H:%MZ')


def http_get(url, headers=None, timeout=90, tries=3, rng=None):
    h = {'User-Agent': UA, **(headers or {})}
    if rng:
        h['Range'] = f'bytes={rng[0]}-{rng[1]}' if rng[1] is not None else f'bytes={rng[0]}-'
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 404) or k == tries - 1:
                raise
        except Exception:
            if k == tries - 1:
                raise
        time.sleep(2 * (k + 1))


def get_json(url, **kw):
    return json.loads(http_get(url, **kw).decode('utf-8'))


def s3_keys(base, prefix):
    keys, token = [], None
    while True:
        q = 'list-type=2&prefix=' + urllib.parse.quote(prefix, safe='/')
        if token:
            q += '&continuation-token=' + urllib.parse.quote(token, safe='')
        t = http_get(base + '?' + q).decode('utf-8')
        keys += re.findall(r'<Key>([^<]*)</Key>.*?<Size>(\d+)</Size>', t)
        m = re.search(r'<NextContinuationToken>([^<]*)<', t)
        if not m:
            return keys
        token = m.group(1)


def write_json(name, obj):
    os.makedirs(CACHE, exist_ok=True)
    body = json.dumps(obj, separators=(',', ':'), ensure_ascii=False)
    for folder in (SITE_DATA, CACHE):
        tmp = os.path.join(folder, name + '.tmp')
        with open(tmp, 'w', encoding='utf-8') as f:
            f.write(body)
        os.replace(tmp, os.path.join(folder, name))
    return len(body)


def keep_last_good(name, reason, extra_dir=None):
    shutil.rmtree(os.path.join(SITE_DATA, TOPS_DIR + '.tmp'), ignore_errors=True)
    cached = os.path.join(CACHE, name)
    if os.path.exists(cached):
        with open(cached, encoding='utf-8') as f:
            obj = json.load(f)
        obj['stale'] = True
        obj['state'] = 'stale'
        obj['reason'] = reason
        with open(os.path.join(SITE_DATA, name), 'w', encoding='utf-8') as f:
            json.dump(obj, f, separators=(',', ':'), ensure_ascii=False)
        if extra_dir and os.path.isdir(os.path.join(CACHE, extra_dir)):
            dst = os.path.join(SITE_DATA, extra_dir)
            shutil.rmtree(dst, ignore_errors=True)
            shutil.copytree(os.path.join(CACHE, extra_dir), dst)
        return 'stale'
    try:
        with open(os.path.join(SITE_DATA, name), encoding='utf-8') as f:
            obj = json.load(f)
        obj['stale'] = True
        obj['state'] = 'stale'
        obj['reason'] = reason
        with open(os.path.join(SITE_DATA, name), 'w', encoding='utf-8') as f:
            json.dump(obj, f, separators=(',', ':'), ensure_ascii=False)
    except Exception:
        pass
    return 'committed'


def png_gray(arr):
    h, w = arr.shape
    raw = b''.join(b'\x00' + arr[i].tobytes() for i in range(h))

    def chunk(t, d):
        c = struct.pack('>I', len(d)) + t + d
        return c + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)

    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 0, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')


def gc_km(la1, lo1, la2, lo2):
    p1, p2 = np.radians(la1), np.radians(la2)
    c = np.sin(p1) * np.sin(p2) + np.cos(p1) * np.cos(p2) * np.cos(np.radians(np.asarray(lo2) - lo1))
    return R_KM * np.arccos(np.clip(c, -1, 1))


def eum_token():
    key, secret = os.environ.get('METSAT_KEY', ''), os.environ.get('METSAT_SECRET', '')
    if not key or not secret:
        return None
    auth = base64.b64encode(f'{key}:{secret}'.encode()).decode()
    req = urllib.request.Request(EUM + 'token', data=b'grant_type=client_credentials', method='POST',
                                 headers={'User-Agent': UA, 'Authorization': 'Basic ' + auth, 'Content-Type': 'application/x-www-form-urlencoded'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read().decode('utf-8'))['access_token']
    except urllib.error.HTTPError as e:
        raise RuntimeError(f'token request refused with HTTP {e.code}') from None
    except Exception as e:
        raise RuntimeError(f'token request failed ({e.__class__.__name__})') from None


def eum_search(collection, t0, t1, extra=None, limit=500):
    out, si = [], 0
    while True:
        q = {'format': 'json', 'pi': collection, 'dtstart': iso(t0)[:-1] + ':00Z', 'dtend': iso(t1)[:-1] + ':00Z', 'si': si, 'c': 100, **(extra or {})}
        d = get_json(f'{EUM}data/search-products/1.0.0/os?{urllib.parse.urlencode(q)}')
        feats = d.get('features') or []
        for f in feats:
            p = f.get('properties') or {}
            a, _, b = (p.get('date') or '').partition('/')
            links = p.get('links') or {}
            data = (links.get('data') or [{}])[0].get('href')
            entries = [e.get('href') for e in links.get('sip-entries') or [] if (e.get('href') or '').endswith(('.nc', '.nc.gz'))]
            if a and data:
                out.append({'id': f.get('id'), 't0': a, 't1': b or a, 'href': data, 'nc': entries[0] if entries else None})
        si += len(feats)
        if not feats or si >= min(int(d.get('totalResults') or 0), limit):
            return out


def h5_open(blob):
    import h5py
    if blob[:2] == b'\x1f\x8b':
        blob = gzip.decompress(blob)
    if zipfile.is_zipfile(io.BytesIO(blob)):
        z = zipfile.ZipFile(io.BytesIO(blob))
        names = [n for n in z.namelist() if n.endswith(('.nc', '.nc.gz'))]
        if not names:
            raise RuntimeError(f'zip holds no .nc file: {z.namelist()[:6]}')
        blob = z.read(names[0])
        if blob[:2] == b'\x1f\x8b':
            blob = gzip.decompress(blob)
    if nc3lite.is_classic(blob):
        return nc3lite.File(blob)
    try:
        return h5py.File(io.BytesIO(blob), 'r')
    except OSError as e:
        raise RuntimeError(f'{e}; first bytes {blob[:16]!r}, {len(blob)} B') from None


def scaled(d, idx=()):
    a = d[idx] if idx else d[()]
    a = np.asarray(a).astype(np.float64)
    fill = d.attrs.get('_FillValue')
    bad = np.zeros(a.shape, bool)
    if fill is not None:
        bad |= a == float(np.asarray(fill).ravel()[0])
    vr = d.attrs.get('valid_range')
    sf = float(np.asarray(d.attrs.get('scale_factor', [1.0])).ravel()[0])
    ao = float(np.asarray(d.attrs.get('add_offset', [0.0])).ravel()[0])
    if vr is not None:
        vr = np.asarray(vr).ravel().astype(np.float64)
        bad |= (a < vr[0]) | (a > vr[-1])
    a = a * sf + ao
    a[bad] = np.nan
    return a


def attr_text(d, name):
    v = d.attrs.get(name)
    if v is None:
        return ''
    if isinstance(v, bytes):
        return v.decode('utf-8', 'replace')
    if isinstance(v, np.ndarray):
        return ' '.join(x.decode() if isinstance(x, bytes) else str(x) for x in v.ravel())
    return str(v)


def geos_latlon(xa, ya, h, a, b, lon0, sweep):
    x, y = np.meshgrid(xa, ya)
    rg = 1.0 + h / a
    rp = b / a
    if sweep == 'x':
        vz = np.tan(y)
        vy = np.tan(x) * np.hypot(1.0, vz)
    else:
        vy = np.tan(x)
        vz = np.tan(y) * np.hypot(1.0, vy)
    vx = -1.0
    aa = (vz / rp) ** 2 + vy ** 2 + vx * vx
    bb = 2 * rg * vx
    det = bb * bb - 4 * aa * (rg * rg - 1.0)
    with np.errstate(invalid='ignore'):
        k = (-bb - np.sqrt(det)) / (2 * aa)
        px, py, pz = rg + k * vx, vy * k, vz * k
        lam = np.arctan2(py, px)
        phi = np.arctan(pz * np.cos(lam) / px)
        phi = np.arctan(np.tan(phi) / (rp * rp))
    lat, lon = np.degrees(phi), ((np.degrees(lam) + lon0 + 180) % 360) - 180
    lat[det < 0] = np.nan
    lon[det < 0] = np.nan
    return lat, lon


def angles(d, h):
    v = scaled(d)
    u = attr_text(d, 'units').lower()
    if u.startswith('deg'):
        return np.radians(v)
    if u in ('m', 'meter', 'metre', 'meters', 'metres'):
        return v / h
    return v


def projection(f):
    for name in f:
        d = f[name]
        if hasattr(d, 'attrs') and 'perspective_point_height' in d.attrs and 'longitude_of_projection_origin' in d.attrs:
            a = d.attrs
            g = lambda k, dflt=None: float(np.asarray(a[k]).ravel()[0]) if k in a else dflt
            return {'h': g('perspective_point_height'), 'a': g('semi_major_axis', 6378137.0), 'b': g('semi_minor_axis', 6356752.31414),
                    'lon0': g('longitude_of_projection_origin'), 'sweep': attr_text(d, 'sweep_angle_axis') or 'y'}
    raise RuntimeError('no geostationary projection variable found')


def goes_snap(blob, cache):
    f = h5_open(blob)
    with f:
        p = projection(f)
        key = ('goes', p['lon0'])
        if key not in cache:
            xa, ya = angles(f['x'], p['h']), angles(f['y'], p['h'])
            cache[key] = geos_latlon(xa, ya, p['h'], p['a'], p['b'], p['lon0'], p['sweep'])
        lat, lon = cache[key]
        ht = scaled(f['HT'])
        dqf = f['DQF'][()]
        t = float(f['t'][()]) + 946728000.0
    good = np.isfinite(ht) & (dqf <= 1) & np.isfinite(lat)
    return {'lat': lat, 'lon': lon, 'lon0': p['lon0'], 'ht': np.where(good, ht, 0.0).astype(np.float32), 'good': good, 'disk': np.isfinite(lat) & (dqf != 255), 't': t}


def mtg_snap(blob, cache, stride):
    f = h5_open(blob)
    with f:
        names = list(f.keys())
        hv = next((n for n in names if n == 'cloud_top_height'), None) or next((n for n in names if 'cloud_top_height' in n or n.lower() in ('cth', 'ctth_alti')), None)
        if hv is None:
            raise RuntimeError('no cloud-top height variable; variables: ' + ', '.join(names[:40]))
        p = projection(f)
        xn = next((n for n in ('x', 'number_of_columns') if n in f and f[n].ndim == 1), None)
        yn = next((n for n in ('y', 'number_of_rows') if n in f and f[n].ndim == 1), None)
        if not xn or not yn:
            raise RuntimeError('no x/y coordinate variables; variables: ' + ', '.join(names[:40]))
        key = ('mtg', p['lon0'], stride)
        if key not in cache:
            xa, ya = -angles(f[xn], p['h'])[::stride], angles(f[yn], p['h'])[::stride]
            cache[key] = geos_latlon(xa, ya, p['h'], p['a'], p['b'], p['lon0'], p['sweep'])
        lat, lon = cache[key]
        d = f[hv]
        ht = scaled(d, (slice(None, None, stride), slice(None, None, stride)))
        units = attr_text(d, 'units').lower()
        if units in ('km',):
            ht = ht * 1000
        info = {'var': hv, 'units': units, 'shape': list(d.shape), 'sweep': p['sweep'], 'x_units': attr_text(f[xn], 'units'), 'x': 'negated: FCI x grows westward'}
    if lat.shape != ht.shape:
        raise RuntimeError(f'geolocation {lat.shape} and height {ht.shape} differ')
    good = np.isfinite(ht) & np.isfinite(lat) & (ht >= 0) & (ht < 25000)
    disk = np.isfinite(lat)
    return {'lat': lat, 'lon': lon, 'lon0': p['lon0'], 'ht': np.where(good, ht, 0.0).astype(np.float32), 'good': good, 'disk': disk, 't': None, 'info': info}


def acha_hour_files(sat, t0, hours, minute=20):
    base = f"https://{sat['bucket']}.s3.amazonaws.com/"
    out = {}
    for h in range(hours):
        t = datetime.datetime.fromtimestamp(t0 + h * 3600, datetime.timezone.utc)
        keys = s3_keys(base, f'ABI-L2-ACHAF/{t.year}/{t.timetuple().tm_yday:03d}/{t.hour:02d}/')
        if keys:
            k = min(keys, key=lambda kv: abs(int(re.search(r'_s\d{9}(\d{2})', kv[0]).group(1)) - minute))[0]
            out[h] = base + k
    return out


def cell_top(snaps, la, lo):
    best = None
    for sid, s in snaps.items():
        ang = float(gc_km(0.0, s['lon0'], la, lo)) / R_KM
        if ang > math.radians(65):
            continue
        if best and best[1] <= ang:
            continue
        best = (sid, ang)
    if not best:
        return None
    sid = best[0]
    s = snaps[sid]
    coslat = max(math.cos(math.radians(la)), 0.2)
    box = (np.abs(s['lat'] - la) < 1.0) & (np.abs(((s['lon'] - lo + 180) % 360) - 180) < 1.0 / coslat) & s['disk']
    if not box.any():
        return None
    near = gc_km(la, lo, s['lat'][box], s['lon'][box]) < NEAR_KM
    g = s['good'][box] & near
    if near.sum() == 0 or g.sum() < 3:
        return [sid, None, None, 0.0]
    v = s['ht'][box][g]
    return [sid, round(float(np.percentile(v, 95)) / 1000, 1), round(float(v.max()) / 1000, 1), round(float(g.sum() / near.sum()), 2)]


def tops_map(snaps):
    nlat, nlon = int(180 / MAP_GRID), int(360 / MAP_GRID)
    best = np.full((nlat, nlon), np.inf)
    val = np.full((nlat, nlon), 255, np.uint8)
    for s in snaps.values():
        m = s['disk']
        la, lo = s['lat'][m], s['lon'][m]
        r = np.clip(((90 - la) / MAP_GRID).astype(int), 0, nlat - 1)
        k = np.clip((((lo + 180) % 360) / MAP_GRID).astype(int), 0, nlon - 1)
        ang = gc_km(0.0, s['lon0'], la, lo) / R_KM
        keep = ang < math.radians(72)
        hv = np.where(s['good'][m], s['ht'][m], 0.0)
        r, k, ang, hv = r[keep], k[keep], ang[keep], hv[keep]
        idx = r * nlon + k
        order = np.lexsort((-hv, idx))
        ids = idx[order]
        first = np.ones(len(order), bool)
        first[1:] = ids[1:] != ids[:-1]
        pick = order[first]
        rr, kk = r[pick], k[pick]
        better = ang[pick] < best[rr, kk]
        best[rr[better], kk[better]] = ang[pick][better]
        val[rr[better], kk[better]] = np.clip(np.round(hv[pick][better] / 100), 0, 200).astype(np.uint8)
    return val


def mtg_hours(cells, t0, hours, token, deadline, mtg_max, cache):
    want = {}
    for c in cells:
        if c.get('sat') == 'MTI1':
            for h, *_ in c['track']:
                want[h] = want.get(h, 0) + 1
    if not want:
        return {}, {'state': 'off', 'files': 0, 'reason': 'no Lightning Imager storm cells'}, 0
    if not token:
        log('atmos: MTG cloud-top heights need METSAT_KEY and METSAT_SECRET; GOES only')
        return {}, {'state': 'off', 'files': 0, 'reason': 'no EUMETSAT key'}, 0
    pick = sorted(sorted(want, key=lambda h: -want[h])[:mtg_max])
    snaps, fetched = {}, 0
    mtg = {'state': 'on', 'files': 0, 'wanted': len(pick)}
    try:
        prods = eum_search(MTG_CTTH, datetime.datetime.fromtimestamp(t0, datetime.timezone.utc), datetime.datetime.fromtimestamp(t0 + hours * 3600, datetime.timezone.utc))
        mtg['found'] = len(prods)
        for h in pick:
            if time.time() > deadline:
                mtg['state'] = 'partial'
                break
            mid = t0 + h * 3600 + 1800
            cand = min(prods, key=lambda p: abs(datetime.datetime.fromisoformat(p['t0'].replace('Z', '+00:00')).timestamp() - mid), default=None)
            if not cand:
                continue
            blob = http_get(cand['nc'] or cand['href'], headers={'Authorization': 'Bearer ' + token}, timeout=300)
            fetched += len(blob)
            s = mtg_snap(blob, cache, 3)
            s['t'] = mid
            mtg['info'] = s.pop('info')
            snaps[h] = s
            mtg['files'] += 1
    except Exception as e:
        warn(f'atmos: MTG cloud-top heights skipped ({e.__class__.__name__}: {e})')
        mtg.update(state='failed', error=f'{e.__class__.__name__}: {e}'[:300])
    log(f"atmos: MTG cloud-top heights {mtg['state']}: {mtg['files']} of {len(pick)} scans, {fetched / 1e6:.0f} MB, {json.dumps(mtg.get('info'))}")
    return snaps, mtg, fetched


def layer_clouds(deadline, token, mtg_max):
    with open(os.path.join(SITE_DATA, 'earth.json'), encoding='utf-8') as f:
        earth = json.load(f)
    meta, cells = earth['meta'], earth['cells']
    t0 = int(meta['t0'])
    hours = int(round((int(meta['t1']) - t0) / 3600))
    t_start = time.time()
    cache = {}
    mtg_snaps, mtg, fetched = mtg_hours(cells, t0, hours, token, deadline - 150, mtg_max, cache)
    files = {}
    with concurrent.futures.ThreadPoolExecutor(2) as ex:
        for sat, got in zip(GOES, ex.map(lambda s: acha_hour_files(s, t0, hours), GOES)):
            files[sat['id']] = got
    stats = {}
    points = {h: [] for h in range(hours)}
    for i, c in enumerate(cells):
        for h, la, lo, n in c['track']:
            if 0 <= h < hours:
                points[h].append((i, la, lo))
    rows = [[] for _ in cells]
    tmp_dir = os.path.join(SITE_DATA, TOPS_DIR + '.tmp')
    shutil.rmtree(tmp_dir, ignore_errors=True)
    os.makedirs(tmp_dir)
    hashes, sizes, sats_used = {}, [0], set()

    def finish(h, snaps):
        if h in mtg_snaps:
            snaps['MTI1'] = mtg_snaps.pop(h)
        if not snaps:
            return
        sats_used.update(snaps)
        for i, la, lo in points.get(h, []):
            r = cell_top(snaps, la, lo)
            if r and r[1] is not None:
                rows[i].append([h, r[1], r[2], r[0]])
        png = png_gray(tops_map(snaps))
        with open(os.path.join(tmp_dir, f'h{h:02d}.png'), 'wb') as f:
            f.write(png)
        hashes[str(h)] = hashlib.sha256(png).hexdigest()[:8]
        sizes[0] += len(png)

    def load(job):
        h, sid, url = job
        if time.time() > deadline:
            return h, sid, None
        return h, sid, http_get(url, timeout=120)

    jobs = sorted((h, sid, u) for sid, fs in files.items() for h, u in fs.items())
    cur_h, cur = None, {}
    with concurrent.futures.ThreadPoolExecutor(8) as ex:
        for h, sid, blob in ex.map(load, jobs):
            if cur_h is not None and h != cur_h:
                finish(cur_h, cur)
                cur = {}
            cur_h = h
            if blob is None:
                continue
            fetched += len(blob)
            try:
                cur[sid] = goes_snap(blob, cache)
                stats[sid] = stats.get(sid, 0) + 1
            except Exception as e:
                warn(f'atmos: clouds {sid} hour {h} unreadable ({e.__class__.__name__}: {e})')
    if cur_h is not None:
        finish(cur_h, cur)
    for h in sorted(mtg_snaps):
        finish(h, {})
    sizes = sizes[0]
    out_cells, tops = [], []
    for c, rs in zip(cells, rows):
        rs.sort()
        top = max(rs, key=lambda x: x[1]) if rs else None
        out_cells.append({'name': c['name'], 'sat': c['sat'], 'topKm': top[1] if top else None, 'topH': top[0] if top else None,
                          'maxKm': top[2] if top else None, 'topSat': top[3] if top else None, 'hours': [[x[0], x[1]] for x in rs]})
        if top:
            tops.append(top[1])
    dst = os.path.join(SITE_DATA, TOPS_DIR)
    shutil.rmtree(dst, ignore_errors=True)
    os.replace(tmp_dir, dst)
    shutil.rmtree(os.path.join(CACHE, TOPS_DIR), ignore_errors=True)
    os.makedirs(CACHE, exist_ok=True)
    shutil.copytree(dst, os.path.join(CACHE, TOPS_DIR))
    snap_h = int((int(meta.get('defaultT', t0)) - t0) // 3600)
    if str(snap_h) not in hashes and hashes:
        snap_h = int(sorted(hashes, key=int)[len(hashes) // 2])
    sats_used = sorted(sats_used)
    src = {g['id']: f"{g['name']} L2 Cloud Top Height (ACHAF), NOAA NODD" for g in GOES if g['id'] in sats_used}
    if 'MTI1' in sats_used:
        src['MTI1'] = 'MTG-I1 FCI Cloud Top Temperature and Height (EO:EUM:DAT:0681), EUMETSAT Data Store'
    expected = sum(len(v) for v in files.values())
    state = 'ok' if stats and sum(stats.values()) >= 0.9 * max(expected, 1) else ('partial' if stats else 'failed')
    if state == 'failed':
        raise RuntimeError('no cloud-top height file could be read')
    out = {
        'v': 1, 'window': meta['window'], 't0': t0, 'how': 'indirect', 'state': state, 'built': iso(now_utc()),
        'src': src,
        'method': f'95th percentile of good and marginal (DQF 0-1) cloud-top heights within {NEAR_KM:.0f} km of the cell centre, one full-disk scan per hour, from the satellite that sees the cell nearest to nadir',
        'cells': out_cells,
        'summary': {'cells': len(out_cells), 'withTop': len(tops), 'medianTopKm': round(float(np.median(tops)), 1) if tops else None, 'maxTopKm': max(tops) if tops else None},
        'snapshot': {'hour': snap_h, 'file': f'{TOPS_DIR}/h{snap_h:02d}.png', 'grid': MAP_GRID,
                     'enc': 'PNG grey, north-up equirectangular from 90N and 180W; value = height in 100 m, 0 = clear, 255 = not seen', 'bytes': None},
        'map': {'dir': TOPS_DIR, 'grid': MAP_GRID, 'name': 'hHH.png', 'hours': hashes, 'bytes': sizes},
        'files': {k: v for k, v in stats.items()}, 'expected': expected, 'mtg': mtg,
        'bytesFetched': fetched, 'seconds': round(time.time() - t_start, 1),
    }
    if str(snap_h) in hashes:
        out['snapshot']['bytes'] = os.path.getsize(os.path.join(dst, f'h{snap_h:02d}.png'))
    n = write_json('atmos-clouds.json', out)
    log(f"atmos: clouds {state}: {out['summary']['withTop']}/{len(out_cells)} cells with a top, median {out['summary']['medianTopKm']} km, "
        f"{len(hashes)} maps ({sizes // 1024} KB), {fetched / 1e6:.0f} MB in {out['seconds']} s; MTG {mtg['state']}; {n} B")
    return state


def tiff_geo(b):
    bo = '<' if b[:2] == b'II' else '>'
    off = struct.unpack(bo + 'I', b[4:8])[0]
    n = struct.unpack(bo + 'H', b[off:off + 2])[0]
    tags = {}
    for i in range(n):
        tag, typ, cnt, val = struct.unpack(bo + 'HHII', b[off + 2 + 12 * i:off + 14 + 12 * i])
        if tag in (256, 257):
            fmt = 'H' if typ == 3 else 'I'
            tags[tag] = struct.unpack(bo + fmt, b[off + 10 + 12 * i:off + 10 + 12 * i + struct.calcsize(fmt)])[0]
        elif tag in (33550, 33922):
            tags[tag] = struct.unpack(bo + 'd' * cnt, b[val:val + 8 * cnt])
    lon0, lat0, dx, dy = tags[33922][3], tags[33922][4], tags[33550][0], tags[33550][1]
    return {'lon0': lon0, 'lat0': lat0, 'dx': dx, 'dy': dy, 'w': tags[256], 'h': tags[257], 'south': lat0 - tags[257] * dy}


def ozone_stats(du, south_of=-40):
    lat_c = np.arange(-89.5, 0, 1.0)
    area = (R_KM ** 2) * np.radians(1.0) * (np.sin(np.radians(lat_c + 0.5)) - np.sin(np.radians(lat_c - 0.5)))
    band = lat_c < south_of
    sub = du[band]
    w = np.repeat(area[band][:, None], 360, axis=1)
    have = np.isfinite(sub)
    hole = have & (sub < HOLE_DU)
    i = int(np.argmin(np.where(have, sub, np.inf)))
    r, k = np.unravel_index(i, sub.shape)
    return {'hole_area_mkm2': round(float(w[hole].sum()) / 1e6, 2), 'covered_fraction': round(float(w[have].sum() / w.sum()), 3),
            'min_du': round(float(sub[r, k]), 1), 'min_at': [float(lat_c[band][r]), float(-179.5 + k)],
            'mean_du_south_of_60': round(float(np.nanmean(du[lat_c < -60])), 1)}


def ozone_tropomi(day, deadline):
    from PIL import Image
    prefix = f'COGT/NRTI/L2__O3____/{day:%Y/%m/%d}/'
    keys = s3_keys(S5P, prefix)
    o3 = sorted(k for k, _ in keys if k.endswith('_ozone_total_vertical_column_4326.tif'))
    if len(o3) < 120:
        raise RuntimeError(f'only {len(o3)} TROPOMI granules for {day:%Y-%m-%d}')
    heads = {}
    with concurrent.futures.ThreadPoolExecutor(8) as ex:
        for k, b in zip(o3, ex.map(lambda k: http_get(S5P + k, rng=(0, 65535)), o3)):
            heads[k] = tiff_geo(b)
    pick = [k for k in o3 if heads[k]['south'] < -40]
    s, c = np.zeros((90, 360)), np.zeros((90, 360))
    nbytes, used = 0, 0

    def fetch(k):
        if time.time() > deadline:
            return k, None, None
        return k, http_get(S5P + k, timeout=180), http_get(S5P + k.replace('_ozone_total_vertical_column_4326.tif', '_qa_value_4326.tif'), timeout=180)

    with concurrent.futures.ThreadPoolExecutor(6) as ex:
        for k, bo, bq in ex.map(fetch, pick):
            if bo is None:
                continue
            nbytes += len(bo) + len(bq)
            g = heads[k]
            o = np.array(Image.open(io.BytesIO(bo)), dtype=np.float64)
            q = np.array(Image.open(io.BytesIO(bq)))
            lat = g['lat0'] - (np.arange(o.shape[0]) + 0.5) * g['dy']
            lon = g['lon0'] + (np.arange(o.shape[1]) + 0.5) * g['dx']
            ok = (o > 0) & (o < 1) & (q >= OZ_QA) & (q <= 100) & (lat < 0)[:, None]
            ii, jj = np.nonzero(ok)
            if not len(ii):
                continue
            r = np.floor(lat[ii] + 90).astype(int)
            kk = np.floor(((lon[jj] + 180) % 360)).astype(int) % 360
            m = r < 90
            np.add.at(s, (r[m], kk[m]), o[ii[m], jj[m]] * DU_PER_MOL_M2)
            np.add.at(c, (r[m], kk[m]), 1)
            used += 1
    if used < 0.8 * len(pick):
        raise RuntimeError(f'only {used} of {len(pick)} south-polar granules read')
    du = np.where(c > 0, s / np.maximum(c, 1), np.nan)
    src = {'id': 'S5P-TROPOMI-NRTI-O3', 'how': 'measured', 'qa_min': OZ_QA / 100, 'granules': used, 'pixels': int(c.sum()),
           'credit': 'Contains modified Copernicus Sentinel data 2026, processed by ESA; TROPOMI total ozone (DLR, BIRA-IASB)',
           'via': 'AWS Open Data, Sentinel-5P Level 2 (MEEO)', 'bytes': nbytes}
    return du, src


def ozone_omps():
    year = now_utc().year
    listing = http_get(f'{OZONE_WATCH}data/omps_n20/Y{year}/').decode('utf-8', 'replace')
    names = sorted(set(re.findall(r'href="(OMPS-N20_NMTO3-L3-DAILY-Ozone-ASCII[^"]+\.txt)"', listing)))
    if not names:
        raise RuntimeError('no OMPS daily file listed')
    name = names[-1]
    text = http_get(f'{OZONE_WATCH}data/omps_n20/Y{year}/{name}').decode('utf-8', 'replace').splitlines()
    rows, cur = [], []
    for ln in text[3:]:
        body = ln.split('lat =')[0].rstrip()
        cur += [int(body[i:i + 3]) for i in range(1, len(body), 3) if body[i:i + 3].strip()]
        if 'lat =' in ln:
            rows.append(cur[:360])
            cur = []
    a = np.array(rows[:90], dtype=float)
    a[a <= 0] = np.nan
    m = re.search(r'_(\d{4})m(\d{2})(\d{2})_', name)
    return a, {'id': 'OMPS-N20-NMTO3-L3', 'how': 'measured', 'header': text[0].strip(), 'credit': 'NASA Ozone Watch, OMPS on NOAA-20'}, f'{m.group(1)}-{m.group(2)}-{m.group(3)}'


def ozone_season(year):
    def table(name):
        t = http_get(f'{OZONE_WATCH}meteorology/figures/ozone/{name}_{year}_toms+omi+omps.txt').decode('utf-8', 'replace')
        out = {}
        for ln in t.splitlines():
            p = ln.split()
            if len(p) == 9 and re.match(r'\d{4}-\d{2}-\d{2}$', p[0]):
                out[p[0]] = [float(x) for x in p[1:]]
        return out

    area, mins = table('to3areas'), table('to3mins')
    days = sorted(d for d in area if d >= f'{year}-08-01')
    last = max((d for d in days if area[d][0] > -9000), default=None)
    r1 = lambda v: None if v <= -9000 else round(v, 2)
    return {
        'src': 'NASA Ozone Watch (OMPS, OMI, TOMS); area under 220 DU south of 40S, daily minimum; climatology 1979 to last year',
        'start': days[0] if days else None, 'last': last,
        'area': [r1(area[d][0]) for d in days], 'min': [r1(mins[d][0]) if d in mins else None for d in days],
        'clim': {'area': {'p10': [area[d][2] for d in days], 'mean': [area[d][4] for d in days], 'p90': [area[d][6] for d in days]},
                 'min': {'p10': [mins[d][2] for d in days if d in mins], 'mean': [mins[d][4] for d in days if d in mins], 'p90': [mins[d][6] for d in days if d in mins]}},
    }


def layer_ozone(deadline):
    day = (now_utc() - datetime.timedelta(days=1)).date()
    try:
        du, src = ozone_tropomi(day, deadline)
        dstr = day.isoformat()
    except Exception as e:
        warn(f'atmos: TROPOMI ozone failed ({e.__class__.__name__}: {e}); trying OMPS from NASA Ozone Watch')
        du, src, dstr = ozone_omps()
    q = np.where(np.isfinite(du[:90 + OZ_EDGE]), np.clip(np.round((du[:90 + OZ_EDGE] - 100) / 2), 0, 254), 255).astype(np.uint8)
    stats = ozone_stats(du)
    series_path = os.path.join(CACHE, 'ozone-series.json')
    series = {}
    if os.path.exists(series_path):
        with open(series_path, encoding='utf-8') as f:
            series = json.load(f)
    series[dstr] = {'src': src['id'], 'area': stats['hole_area_mkm2'], 'min': stats['min_du']}
    os.makedirs(CACHE, exist_ok=True)
    with open(series_path, 'w', encoding='utf-8') as f:
        json.dump(series, f, separators=(',', ':'))
    season = None
    try:
        season = ozone_season(int(dstr[:4]))
    except Exception as e:
        warn(f'atmos: Ozone Watch season series unavailable ({e.__class__.__name__}: {e})')
    year_series = {d: v for d, v in sorted(series.items()) if d[:4] == dstr[:4]}
    out = {
        'v': 1, 'day': dstr, 'src': src, 'unit': 'DU', 'how': 'measured', 'state': 'ok', 'built': iso(now_utc()),
        'grid': {'lat0': -89.5, 'lat1': OZ_EDGE - 0.5, 'dlat': 1, 'lon0': -179.5, 'dlon': 1, 'nlat': 90 + OZ_EDGE, 'nlon': 360,
                 'enc': 'u8 base64, row-major from the pole, DU = 100 + 2 * v, 255 = no data'},
        'hole_threshold_du': HOLE_DU, 'stats': stats, 'du': base64.b64encode(q.tobytes()).decode('ascii'),
        'season': season, 'nightly': [[d, v['area'], v['min'], v['src']] for d, v in year_series.items()],
    }
    n = write_json('atmos-ozone.json', out)
    log(f"atmos: ozone {dstr} from {src['id']}: hole {stats['hole_area_mkm2']} M km2, minimum {stats['min_du']} DU at {stats['min_at']}, "
        f"covered {stats['covered_fraction']}; season {'yes' if season else 'no'}; {n} B")
    return 'ok'


def num(s):
    try:
        return float((s or '').strip())
    except ValueError:
        return None


def sshs(kt):
    if kt is None:
        return None
    for lim, c in ((137, '5'), (113, '4'), (96, '3'), (83, '2'), (64, '1'), (34, 'TS')):
        if kt >= lim:
            return c
    return 'TD'


def avg_minutes(agency):
    a = (agency or '').lower()
    if a in ONE_MIN_AGENCIES or a.startswith('jtwc') or a.startswith('hurdat'):
        return 1
    return AVG_MINUTES.get(a, 10)


def wind_1min(kt, agency):
    if kt is None:
        return None, None, None
    m = avg_minutes(agency)
    if m == 1:
        return round(kt), 'reported', m
    return round(kt * TO_1MIN[m]), 'converted', m


def ibtracs_recent(since):
    import csv
    text = http_get(IBTRACS, timeout=120).decode('utf-8', 'replace').splitlines()
    return ibtracs_rows(list(csv.DictReader(text))[1:], since)


def ibtracs_rows(rows, since):
    storms = {}
    for r in rows:
        t = datetime.datetime.strptime(r['ISO_TIME'], '%Y-%m-%d %H:%M:%S').replace(tzinfo=datetime.timezone.utc)
        if t.minute or t.hour % 6:
            continue
        usa = num(r['USA_WIND'])
        wmo = num(r['WMO_WIND'])
        s = storms.setdefault(r['SID'], {'id': r['SID'], 'name': r['NAME'].title(), 'basin': r['BASIN'], 'agency': r['USA_AGENCY'] or r['WMO_AGENCY'],
                                         'atcf': r['USA_ATCF_ID'], 'track': [], 'wind1min': 0, 'wind10min': 0, 'official': {}})
        if usa is not None:
            kt, agency = usa, (r['USA_AGENCY'] or 'jtwc')
            s['wind1min'] += 1
        elif wmo is not None:
            kt, agency = wmo, (r['WMO_AGENCY'] or '')
            s['wind10min'] += 1
        else:
            kt, agency = None, None
        if wmo is not None and r['WMO_AGENCY']:
            o = s['official']
            if wmo >= o.get('peakKt', -1):
                o.update(agency=r['WMO_AGENCY'], avgMin=avg_minutes(r['WMO_AGENCY']), peakKt=wmo, at=iso(t))
        w1, how, m = wind_1min(kt, agency)
        pres = num(r['USA_PRES']) or num(r['WMO_PRES'])
        s['track'].append([iso(t), round(float(r['LAT']), 1), round(float(r['LON']), 1), kt, pres, r['NATURE'],
                           w1, sshs(w1), agency, m, kt, how])
    out = []
    for s in storms.values():
        last = datetime.datetime.strptime(s['track'][-1][0], '%Y-%m-%dT%H:%MZ').replace(tzinfo=datetime.timezone.utc)
        if last < since:
            continue
        winds = [p[3] for p in s['track'] if p[3] is not None]
        s['peakKt'] = max(winds) if winds else None
        s['last'] = s['track'][-1][0]
        s['windAvg'] = '1-min (US agencies)' if s.pop('wind1min') >= s.pop('wind10min') else '10-min (WMO agency)'
        finish_storm(s)
        if not s['official']:
            s['official'] = None
        out.append(s)
    return out


def finish_storm(s):
    fixes = [p for p in s['track'] if len(p) > 6 and p[6] is not None]
    if not fixes:
        s.update(wind1minPeakKt=None, category=None, windSource=None)
        return
    pk = max(fixes, key=lambda p: p[6])
    hows = {p[11] for p in fixes}
    s['wind1minPeakKt'] = pk[6]
    s['category'] = pk[7]
    s['peakAt'] = pk[0]
    s['windSource'] = {'agency': pk[8], 'avgMin': pk[9], 'kt': pk[10], 'how': pk[11] if len(hows) == 1 else 'mixed'}


def simplify(ring, tol):
    if len(ring) < 4:
        return ring

    def rdp(pts):
        a, z = pts[0], pts[-1]
        dx, dy = z[0] - a[0], z[1] - a[1]
        n = math.hypot(dx, dy) or 1e-12
        best, bi = 0.0, 0
        for i in range(1, len(pts) - 1):
            d = abs(dy * pts[i][0] - dx * pts[i][1] + z[0] * a[1] - z[1] * a[0]) / n
            if d > best:
                best, bi = d, i
        if best > tol:
            return rdp(pts[:bi + 1])[:-1] + rdp(pts[bi:])
        return [a, z]

    far = max(range(len(ring)), key=lambda i: (ring[i][0] - ring[0][0]) ** 2 + (ring[i][1] - ring[0][1]) ** 2)
    return rdp(ring[:far + 1])[:-1] + rdp(ring[far:])


def dbf_rows(b):
    nrec, hlen, rlen = struct.unpack('<IHH', b[4:12])
    fields, o = [], 32
    while b[o] != 0x0D:
        fields.append((b[o:o + 11].split(b'\0')[0].decode(), b[o + 16]))
        o += 32
    rows = []
    for i in range(nrec):
        r, p, d = b[hlen + i * rlen:hlen + (i + 1) * rlen], 1, {}
        for n, w in fields:
            d[n] = r[p:p + w].decode('latin1').strip()
            p += w
        rows.append(d)
    return rows


def shp_rings(b):
    out, o = [], 100
    while o < len(b):
        _, clen = struct.unpack('>II', b[o:o + 8])
        rec = b[o + 8:o + 8 + clen * 2]
        o += 8 + clen * 2
        if struct.unpack('<i', rec[:4])[0] not in (3, 5):
            continue
        nparts, npts = struct.unpack('<ii', rec[36:44])
        parts = list(struct.unpack('<' + 'i' * nparts, rec[44:44 + 4 * nparts])) + [npts]
        xy = struct.unpack('<' + 'd' * 2 * npts, rec[44 + 4 * nparts:44 + 4 * nparts + 16 * npts])
        for a, z in zip(parts[:-1], parts[1:]):
            out.append([(xy[2 * i], xy[2 * i + 1]) for i in range(a, z)])
    return out


def nhc_storm(sid, tol):
    s = sid.lower()
    pts, name = {}, None
    for ln in http_get(f'{NHC_BTK}b{s}.dat').decode('latin1').splitlines():
        p = [x.strip() for x in ln.split(',')]
        if len(p) < 11 or p[4] != 'BEST':
            continue
        t = datetime.datetime.strptime(p[2], '%Y%m%d%H').replace(tzinfo=datetime.timezone.utc)
        lat = float(p[6][:-1]) / 10 * (1 if p[6][-1] == 'N' else -1)
        lon = float(p[7][:-1]) / 10 * (1 if p[7][-1] == 'E' else -1)
        if len(p) > 27 and p[27] and p[27] != 'INVEST' and not p[27].startswith('GENESIS'):
            name = p[27].title()
        kt = num(p[8])
        w1, how, m = wind_1min(kt, 'nhc')
        pts[iso(t)] = [iso(t), lat, lon, kt, num(p[9]), p[10], w1, sshs(w1), 'nhc', m, kt, how]
    track = [pts[k] for k in sorted(pts)]
    out = {'id': s[:8].upper(), 'name': name, 'agency': 'NHC', 'windAvg': '1-min (NHC)', 'track': track,
           'peakKt': max((x[3] for x in track if x[3] is not None), default=None)}
    finish_storm(out)
    z = zipfile.ZipFile(io.BytesIO(http_get(f'{NHC}gis/forecast/archive/{s}_5day_latest.zip')))
    names = z.namelist()
    pgn = next(n for n in names if n.endswith('_pgn.shp'))
    pts_dbf = next(n for n in names if n.endswith('_pts.dbf'))
    ring = max(shp_rings(z.read(pgn)), key=len)
    meta = dbf_rows(z.read(pgn.replace('.shp', '.dbf')))[0]
    fc = [{'tau': int(float(r['TAU'])), 'lat': float(r['LAT']), 'lon': float(r['LON']), 'kt': float(r['MAXWIND']), 'wind1minKt': round(float(r['MAXWIND'])), 'category': sshs(float(r['MAXWIND'])), 'type': r['TCDVLP'], 'valid': r['FLDATELBL']}
          for r in dbf_rows(z.read(pts_dbf))]
    out['forecast'] = {'advisory': meta.get('ADVISNUM'), 'issued': meta.get('ADVDATE'), 'hours': int(float(meta.get('FCSTPRD') or 0)),
                       'cone': [[round(x, 2), round(y, 2)] for x, y in simplify(ring, tol)], 'conePointsRaw': len(ring), 'points': fc}
    return out


def gdacs_events(since, tol):
    feats = get_json(f'{GDACS}events/geteventlist/SEARCH?eventlist=TC&alertlevel=green;orange;red').get('features') or []
    out = []
    for ft in feats:
        p = ft['properties']
        to = datetime.datetime.fromisoformat(p['todate']).replace(tzinfo=datetime.timezone.utc)
        if to < since:
            continue
        e = {'gdacsId': p['eventid'], 'episode': p['episodeid'], 'name': p['eventname'], 'alert': p['alertlevel'], 'current': p.get('iscurrent') == 'true',
             'from': p['fromdate'], 'to': p['todate'], 'source': p.get('source'), 'maxWindKmh': round((p.get('severitydata') or {}).get('severity') or 0),
             'lonlat': ft['geometry']['coordinates'], 'countries': [c['countryname'] for c in p.get('affectedcountries') or []],
             'report': (p.get('url') or {}).get('report')}
        src = (p.get('source') or '').upper()
        kt = e['maxWindKmh'] / 1.852 if e['maxWindKmh'] else None
        if kt is not None:
            w1, how, m = wind_1min(kt, 'jtwc' if src in ('JTWC', 'NHC', 'CPHC') else 'rsmc')
            e.update(peak1minKt=w1, category=sshs(w1), windSource={'agency': p.get('source'), 'avgMin': m, 'kt': round(kt), 'how': how})
        try:
            g = get_json(f"{GDACS}polygons/getgeometry?eventtype=TC&eventid={p['eventid']}&episodeid={p['episodeid']}").get('features') or []
            cones = [x for x in g if x['properties'].get('Class') == 'Poly_Cones']
            if cones:
                e['cone'] = [[round(x, 2), round(y, 2)] for x, y in simplify([tuple(c) for c in cones[0]['geometry']['coordinates'][0]], tol)]
            e['trackSegments'] = [{'t': x['properties'].get('polygondate'), 'cls': x['properties'].get('polygonlabel'), 'forecast': x['properties'].get('forecast'),
                                   'xy': [[round(c[0], 2), round(c[1], 2)] for c in x['geometry']['coordinates']]}
                                  for x in g if x['properties'].get('Class', '').startswith('Line_Line')]
        except Exception as ex:
            warn(f"atmos: GDACS geometry for {p['eventname']} unavailable ({ex.__class__.__name__})")
        out.append(e)
    return out


def layer_cyclones(tol=0.15):
    now = now_utc()
    since = now - datetime.timedelta(days=14)
    feeds = {}
    try:
        nhc_now = get_json(NHC + 'CurrentStorms.json').get('activeStorms') or []
        feeds['nhc'] = 'ok'
    except Exception as e:
        nhc_now, feeds['nhc'] = [], f'failed ({e.__class__.__name__})'
    try:
        rss = http_get(JTWC_RSS).decode('utf-8', 'replace')
        titles = re.findall(r'<item>\s*<title>([^<]*)</title>', rss)
        jtwc_none = any(t.startswith('No Active Tropical Warnings') for t in titles)
        jtwc_n = 0 if jtwc_none else len([t for t in titles if 'Warning' in t])
        feeds['jtwc'] = 'ok'
    except Exception as e:
        jtwc_none, jtwc_n, feeds['jtwc'] = False, None, f'failed ({e.__class__.__name__})'
    try:
        events = gdacs_events(since, tol)
        feeds['gdacs'] = 'ok'
    except Exception as e:
        events, feeds['gdacs'] = [], f'failed ({e.__class__.__name__})'
    try:
        recent = ibtracs_recent(since)
        feeds['ibtracs'] = 'ok'
    except Exception as e:
        recent, feeds['ibtracs'] = [], f'failed ({e.__class__.__name__})'
    example = []
    try:
        ids = [s.get('id') for s in nhc_now if s.get('id')]
        if not ids:
            listing = http_get(NHC + 'gis/forecast/archive/').decode('latin1')
            yr = now.year
            seen = sorted(set(re.findall(rf'href="((?:al|ep|cp)\d\d{yr})_5day_latest\.zip"', listing)))
            ids = sorted(seen, key=lambda x: (x[:2] != 'al', -int(x[2:4])))[:1]
        for sid in ids[:4]:
            st = nhc_storm(sid, tol)
            st['active'] = any((s.get('id') or '').lower() == sid.lower() for s in nhc_now)
            example.append(st)
        feeds['nhcGis'] = 'ok'
    except Exception as e:
        feeds['nhcGis'] = f'failed ({e.__class__.__name__})'
    if all(v != 'ok' for k, v in feeds.items() if k in ('gdacs', 'jtwc', 'nhc')):
        raise RuntimeError('no cyclone feed answered: ' + json.dumps(feeds))
    current = [e for e in events if e['current']]
    quiet = not nhc_now and jtwc_none and not current
    out = {
        'v': 1, 'asOf': iso(now), 'built': iso(now), 'state': 'ok', 'feeds': feeds,
        'active': {'nhc': len(nhc_now), 'jtwc': jtwc_n, 'gdacsCurrent': len(current)},
        'line': 'No tropical cyclone is active anywhere right now.' if quiet else None,
        'recent': recent, 'gdacs': events, 'example': example,
        'how': {'track': 'indirect: agency analyses (best track) from satellite estimates, scatterometers and, in the Atlantic, aircraft',
                'forecast': 'model/forecast: the official forecast; the cone holds the centre about two times in three',
                'wind': 'JTWC and NHC give 1-minute sustained winds; the RSMCs (Meteo-France La Reunion, BoM, Fiji, JMA, IMD) give 10-minute winds, about 7 to 12% lower; GDACS mixes them by source'},
        'live': {'gdacs': f'{GDACS}events/geteventlist/SEARCH?eventlist=TC&alertlevel=green;orange;red', 'jtwc': JTWC_RSS},
        'credit': 'IBTrACS v04r01 ACTIVE (NOAA NCEI; Knapp et al. 2010); GDACS (European Commission JRC, UN OCHA, UNOSAT); NOAA National Hurricane Center; Joint Typhoon Warning Center',
        'windRule': WIND_RULE,
        'trackEnc': '[time, lat, lon, wind kt as reported, pressure hPa, nature, 1-min wind kt, category, agency, averaging minutes, agency kt, reported or converted]',
    }
    n = write_json('atmos-cyclones.json', out)
    log(f"atmos: cyclones: active {out['active']}, {len(recent)} recent tracks, {len(events)} GDACS events, NHC example {[s['name'] for s in example]}; feeds {feeds}; {n} B")
    return out


def ascat_read(blob):
    f = h5_open(blob)
    with f:
        lat, lon = scaled(f['lat']), scaled(f['lon'])
        spd, wdir = scaled(f['wind_speed']), scaled(f['wind_dir'])
        q = f['wvc_quality_flag']
        flags = q[()].astype(np.int64)
        masks = np.asarray(q.attrs.get('flag_masks', [])).ravel()
        meanings = attr_text(q, 'flag_meanings').split()
        t = scaled(f['time'])
        check = {'wind_dir': {k: attr_text(f['wind_dir'], k) for k in ('long_name', 'units', 'comment', 'standard_name') if attr_text(f['wind_dir'], k)},
                 'flag_meanings': meanings, 'time_units': attr_text(f['time'], 'units'), 'variables': sorted(f.keys())[:40]}
    rej = np.zeros(flags.shape, bool)
    for m, n in zip(masks, meanings):
        if n in ASCAT_REJECT:
            rej |= (flags & int(m)) != 0
    ok = np.isfinite(spd) & np.isfinite(wdir) & np.isfinite(lat) & ~rej
    lon = ((lon + 180) % 360) - 180
    conv = (check['wind_dir'].get('standard_name', '') + ' ' + check['wind_dir'].get('long_name', '') + ' ' + check['wind_dir'].get('comment', '')).lower()
    towards = not ('from_direction' in conv or 'meteorological' in conv or 'coming from' in conv)
    rad = np.radians(wdir)
    sign = 1.0 if towards else -1.0
    u, v = sign * spd * np.sin(rad), sign * spd * np.cos(rad)
    check['assumed'] = 'towards (oceanographic)' if towards else 'from (meteorological)'
    check['cells'] = int(np.isfinite(spd).sum())
    check['kept'] = int(ok.sum())
    check['flags_used'] = [n for n in meanings if n in ASCAT_REJECT]
    check['flags_missing'] = [n for n in ASCAT_REJECT if n not in meanings]
    check['rejected'] = int((rej & np.isfinite(spd)).sum())
    return {'lat': lat[ok], 'lon': lon[ok], 'u': u[ok], 'v': v[ok], 'spd': spd[ok], 't': t[ok]}, check


def layer_wind(cyc, deadline, token):
    base = {'v': 1, 'how': 'measured', 'src': 'EUMETSAT OSI SAF ASCAT 25 km winds (OSI-102), Metop-B and Metop-C, produced by KNMI', 'grid': 0.5,
            'enc': '[lat, lon, mean u m/s, mean v m/s, max speed m/s, newest time s since 1990-01-01]', 'inputs': [], 'cells': [],
            'passes': [], 'passEnc': '[lat, lon, u m/s, v m/s, s since pass start] per 25 km cell within 1000 km of a cyclone',
            'summary': {'cells': 0, 'over25': 0, 'max': None}, 'built': iso(now_utc())}
    if not token:
        log('atmos: ASCAT skipped: METSAT_KEY and METSAT_SECRET are not set')
        base.update(state='skipped', reason='no EUMETSAT key in this build')
        write_json('atmos-wind.json', base)
        return 'skipped'
    now = now_utc()
    centres = []
    for e in (cyc or {}).get('gdacs', []):
        if e.get('current'):
            centres.append((e['name'], e['lonlat'][1], e['lonlat'][0]))
    for s in (cyc or {}).get('example', []):
        if s.get('active') and s['track']:
            centres.append((s['name'], s['track'][-1][1], s['track'][-1][2]))
    t1, t0 = now, now - datetime.timedelta(hours=24)
    prods = eum_search(ASCAT, t0, t1)
    log(f'atmos: ASCAT: {len(prods)} products in the last 24 h, {len(centres)} active cyclones')
    check, cells, passes, inputs = None, {}, [], []
    todo = prods if centres else sorted(prods, key=lambda x: x['t0'])[-1:]
    for p in sorted(todo, key=lambda x: x['t0'], reverse=True):
        if time.time() > deadline:
            break
        blob = http_get(p['nc'] or p['href'], headers={'Authorization': 'Bearer ' + token}, timeout=120)
        d, chk = ascat_read(blob)
        check = check or chk
        inputs.append({'id': p['id'], 't0': p['t0'], 'kept': chk['kept']})
        if not centres:
            continue
        near = np.zeros(len(d['lat']), bool)
        for _, la, lo in centres:
            near |= gc_km(la, lo, d['lat'], d['lon']) < ASCAT_RADIUS_KM
        if not near.any():
            continue
        tt = d['t'][near]
        passes.append({'id': p['id'], 'sat': 'Metop-C' if 'metopc' in p['id'] else 'Metop-B' if 'metopb' in p['id'] else None, 't0': p['t0'],
                       'tStart': float(np.nanmin(tt)), 'max': round(float(d['spd'][near].max()), 1),
                       'cells': [[round(float(a), 2), round(float(b), 2), round(float(c), 1), round(float(e), 1), int(g - np.nanmin(tt))]
                                 for a, b, c, e, g in zip(d['lat'][near], d['lon'][near], d['u'][near], d['v'][near], tt)]})
        r = np.floor((d['lat'][near] + 90) / 0.5).astype(int)
        k = np.floor((d['lon'][near] + 180) / 0.5).astype(int)
        for j in range(len(r)):
            c = cells.setdefault((int(r[j]), int(k[j])), [0.0, 0.0, 0.0, 0, 0.0])
            c[0] += float(d['u'][near][j])
            c[1] += float(d['v'][near][j])
            c[2] = max(c[2], float(d['spd'][near][j]))
            c[3] += 1
            c[4] = max(c[4], float(tt[j]))
    rows = [[round(-90 + (r + 0.5) * 0.5, 2), round(-180 + (k + 0.5) * 0.5, 2), round(c[0] / c[3], 1), round(c[1] / c[3], 1), round(c[2], 1), int(c[4])]
            for (r, k), c in sorted(cells.items())]
    spd = np.array([x[4] for x in rows]) if rows else np.zeros(0)
    base.update(inputs=inputs, cells=rows, passes=passes, check=check, centres=[{'name': n, 'lat': la, 'lon': lo} for n, la, lo in centres],
                summary={'cells': len(rows), 'over25': int((spd > 25).sum()), 'max': round(float(spd.max()), 1) if len(spd) else None},
                state='ok' if centres else 'empty', reason=None if centres else 'no active cyclone; one product read as a format check')
    n = write_json('atmos-wind.json', base)
    log(f"atmos: ASCAT {base['state']}: {len(inputs)} products read, {len(passes)} passes near cyclones, {len(rows)} cells; "
        f"wind_dir {json.dumps((check or {}).get('wind_dir'))} assumed {(check or {}).get('assumed')}; flags used {(check or {}).get('flags_used')}, missing {(check or {}).get('flags_missing')}, rejected {(check or {}).get('rejected')}; {n} B")
    return base['state']


def gfs_latest():
    now = now_utc()
    c = now.replace(minute=0, second=0, microsecond=0, hour=now.hour // 6 * 6)
    for _ in range(6):
        key = f"gfs.{c:%Y%m%d}/{c:%H}/atmos/gfs.t{c:%H}z.pgrb2.1p00.f000"
        try:
            idx = http_get(GFS + key + '.idx', tries=1).decode('utf-8')
            return c, key, idx
        except Exception:
            c -= datetime.timedelta(hours=6)
    raise RuntimeError('no GFS cycle found in the last 36 hours')


def layer_flow(every=2):
    c, key, idx = gfs_latest()
    rows = [ln.split(':') for ln in idx.splitlines() if ln]
    levels, nbytes = {}, 0
    for i, r in enumerate(rows):
        name, lev = r[3], r[4]
        if name not in ('UGRD', 'VGRD') or lev not in GFS_LEVELS:
            continue
        end = int(rows[i + 1][1]) - 1 if i + 1 < len(rows) else None
        msg = http_get(GFS + key, rng=(int(r[1]), end))
        nbytes += len(msg)
        vals, g = grib_decode(msg)
        levels.setdefault(lev, {})[name] = (vals[::every, ::every], g)
    out = {'v': 1, 'how': 'model', 'src': 'NOAA GFS 1.0 degree analysis via NOAA Open Data Dissemination (AWS)', 'cycle': f'{c:%Y%m%d%H}', 'fh': 0,
           'state': 'ok', 'built': iso(now_utc()), 'run': iso(c),
           'enc': 'int8 pairs (u, v) base64, row-major from 90N, lon from 0E eastward; m/s = value * the level step', 'levels': {}}
    for lev, (tag, step) in GFS_LEVELS.items():
        d = levels.get(lev)
        if not d or 'UGRD' not in d or 'VGRD' not in d:
            raise RuntimeError(f'GFS {lev} u or v missing')
        (u, g), (v, _) = d['UGRD'], d['VGRD']
        qu = np.clip(np.round(u / step), -127, 127).astype(np.int8)
        qv = np.clip(np.round(v / step), -127, 127).astype(np.int8)
        spd = np.hypot(u, v)
        out['levels'][tag] = {'nlat': u.shape[0], 'nlon': u.shape[1], 'lat0': g['lat0'], 'lon0': g['lon0'], 'dlat': g['dj'] * every, 'step': step,
                              'maxMs': round(float(spd.max()), 1), 'p99Ms': round(float(np.percentile(spd, 99)), 1),
                              'clipped': int((np.abs(np.stack([u, v])) > 127 * step).sum()),
                              'uv': base64.b64encode(np.stack([qu, qv], -1).tobytes()).decode('ascii')}
    n = write_json('atmos-flow.json', out)
    log(f"atmos: flow GFS {out['cycle']} f000: {nbytes // 1024} KB fetched, 10 m max {out['levels']['10_m_above_ground']['maxMs']} m/s, "
        f"250 hPa max {out['levels']['250_mb']['maxMs']} m/s; {n} B")
    return 'ok'


def main():
    ap = argparse.ArgumentParser(description='Nightly atmosphere layers for the Earth floor: storm-top heights, the south polar ozone field, '
                                             'tropical cyclones, ASCAT winds around cyclones and the GFS model flow. Writes site/data/atmos-*.json.')
    ap.add_argument('--minutes', type=float, default=5)
    ap.add_argument('--only', nargs='*', default=None, help='clouds ozone cyclones wind flow')
    ap.add_argument('--mtg-max', type=int, default=8, help='at most this many MTG cloud-height scans (80 MB each)')
    a = ap.parse_args()
    start = time.time()
    deadline = start + a.minutes * 60
    want = set(a.only or ['clouds', 'ozone', 'cyclones', 'wind', 'flow'])
    token, states, cyc = None, {}, None
    if want & {'clouds', 'wind'}:
        try:
            token = eum_token()
        except Exception as e:
            warn(f'atmos: EUMETSAT token unavailable ({e}); MTG cloud heights and ASCAT skipped')
    steps = [
        ('cyclones', 'atmos-cyclones.json', None, lambda: layer_cyclones()),
        ('flow', 'atmos-flow.json', None, lambda: layer_flow()),
        ('ozone', 'atmos-ozone.json', None, lambda: layer_ozone(start + a.minutes * 60 * 0.45)),
        ('clouds', 'atmos-clouds.json', TOPS_DIR, lambda: layer_clouds(deadline - 20, token, a.mtg_max)),
        ('wind', 'atmos-wind.json', None, lambda: layer_wind(cyc, deadline, token)),
    ]
    for name, fname, extra, fn in steps:
        if name not in want:
            continue
        if time.time() > deadline and name != 'wind':
            states[name] = keep_last_good(fname, 'out of time', extra)
            warn(f'atmos: {name} skipped, out of time; kept the {states[name]} file')
            continue
        t = time.time()
        try:
            r = fn()
            if name == 'cyclones':
                cyc = r
                r = 'ok'
            states[name] = r
        except Exception as e:
            states[name] = keep_last_good(fname, f'{e.__class__.__name__}: {e}'[:200], extra)
            warn(f'atmos: {name} failed ({e.__class__.__name__}: {e}); kept the {states[name]} file')
        log(f'atmos: {name} took {time.time() - t:.1f} s')
    log(f'atmos: done in {time.time() - start:.0f} s: {json.dumps(states)}')
    bad = [k for k, v in states.items() if v in ('stale', 'committed')]
    if bad and len(bad) == len(states):
        sys.exit(1)


if __name__ == '__main__':
    main()
