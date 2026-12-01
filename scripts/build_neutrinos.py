import argparse
import bisect
import concurrent.futures
import datetime
import gzip
import io
import json
import math
import os
import re
import struct
import sys
import tarfile
import time
import urllib.request

TABLE_URL = 'https://gcn.gsfc.nasa.gov/amon_icecube_gold_bronze_events.html'
LEGACY_URLS = {'EHE': 'https://gcn.gsfc.nasa.gov/amon_ehe_events.html', 'HESE': 'https://gcn.gsfc.nasa.gov/amon_hese_events.html'}
ARCHIVE_URL = 'https://gcn.nasa.gov/circulars/archive.json.tar.gz'
MAPS_URL = 'https://roc-2.icecube.wisc.edu/public/alerts/'
CIRCULAR_URL = 'https://gcn.nasa.gov/circulars/'
NOTICE_URL = 'https://gcn.gsfc.nasa.gov/notices_amon_g_b/'
UA = 'look-up-observatory-build/1.0'
THREAD_DAYS = 90
THREADS_FILE = 'neutrinos-threads.json'
SCHEMA_VERSION = 2
CREDIT = ("Neutrino alerts: IceCube Collaboration, via NASA's General Coordinates Network (GCN Classic AMON notices and GCN Circulars). "
          'Sky maps: IceCube realtime archive. Each follow-up belongs to the team that wrote its GCN Circular; numbers link to the originals. '
          'IceCube asks that uses cite IceCat-1 (IceCube Collaboration 2023, ApJS 269, 25) and GCN Circular 38267 (2024).')
FRACTION_TOLERANCE_S = 650
NEW_RECO_FROM = datetime.datetime(2024, 9, 29, tzinfo=datetime.timezone.utc)
PLACEHOLDER_E90 = (30.80, 73.79, 534.00)
RECENT_PROBE_BATCH = 8
RECENT_PROBE_MAX = 200
TABLE_HEAD_BYTES = 131072
FULL_TABLE_DAYS = 7
GB_START = datetime.datetime(2019, 6, 17, tzinfo=datetime.timezone.utc)

ICECUBE_LAT = -89.9944
ICECUBE_LON = -63.4531
DEPTH_KM = 1.95
ICE_SURFACE_KM = 2.835
WGS_A = 6378.137
WGS_B = 6356.752
R_MEAN = 6371.0
AVOGADRO = 6.02214076e23
CTW = {
    'nu_cc': (-1.826, -17.31, -6.406, 1.431, -17.91),
    'nu_nc': (-1.826, -17.31, -6.448, 1.431, -18.61),
    'nubar_cc': (-1.033, -15.95, -7.247, 1.569, -17.72),
    'nubar_nc': (-1.033, -15.95, -7.296, 1.569, -18.30),
}

BANDS = ['nu', 'gamma', 'xray', 'uv', 'optical', 'ir', 'submm', 'radio', 'gw', 'other']
KINDS = ['alert', 'update', 'retract', 'limit', 'obs', 'cand']
INSTRUMENTS = [
    (r'IceCube', 'IceCube', 'nu'),
    (r'ANTARES', 'ANTARES', 'nu'),
    (r'KM3NeT', 'KM3NeT', 'nu'),
    (r'Baikal', 'Baikal-GVD', 'nu'),
    (r'Super-?K(amiokande)?\b', 'Super-Kamiokande', 'nu'),
    (r'\bAuger\b', 'Pierre Auger', 'nu'),
    (r'Fermi[- ]?LAT|\bLAT\b', 'Fermi-LAT', 'gamma'),
    (r'Fermi[- ]?GBM|\bGBM\b', 'Fermi-GBM', 'gamma'),
    (r'\bHAWC\b', 'HAWC', 'gamma'),
    (r'H\.?E\.?S\.?S\.?\b', 'H.E.S.S.', 'gamma'),
    (r'\bMAGIC\b', 'MAGIC', 'gamma'),
    (r'VERITAS', 'VERITAS', 'gamma'),
    (r'LHAASO', 'LHAASO', 'gamma'),
    (r'\bFACT\b', 'FACT', 'gamma'),
    (r'\bLST-?1?\b', 'LST', 'gamma'),
    (r'\bMACE\b', 'MACE', 'gamma'),
    (r'AGILE', 'AGILE', 'gamma'),
    (r'INTEGRAL|SPI-ACS|\bIBIS\b', 'INTEGRAL', 'gamma'),
    (r'Konus', 'Konus-Wind', 'gamma'),
    (r'Insight-HXMT|HXMT', 'Insight-HXMT', 'gamma'),
    (r'GECAM', 'GECAM', 'gamma'),
    (r'AstroSat|CZTI', 'AstroSat-CZTI', 'gamma'),
    (r'Swift/BAT|BAT-GUANO|\bBAT\b', 'Swift-BAT', 'gamma'),
    (r'Interplanetary Network|\bIPN\b', 'IPN', 'gamma'),
    (r'Lomonosov|BDRG', 'Lomonosov', 'gamma'),
    (r'CALET', 'CALET', 'gamma'),
    (r'GRID\b', 'GRID', 'gamma'),
    (r'SVOM|ECLAIRs|\bGRM\b', 'SVOM', 'gamma'),
    (r'\bGRBAlpha\b', 'GRBAlpha', 'gamma'),
    (r'Swift[- /]?XRT|\bXRT\b', 'Swift-XRT', 'xray'),
    (r'Swift[- /]?UVOT|\bUVOT\b|\bUVoT\b', 'Swift-UVOT', 'uv'),
    (r'\bSwift\b', 'Swift', 'xray'),
    (r'\bDESI\b', 'DESI', 'optical'),
    (r'MITSuME|Seimei|TriCCS', 'MITSuME/Seimei', 'optical'),
    (r'Rubin|\bLSST\b', 'Rubin', 'optical'),
    (r'NuSTAR', 'NuSTAR', 'xray'),
    (r'\bMAXI\b', 'MAXI', 'xray'),
    (r'Einstein Probe|EP-?FXT|EP-?WXT|\bFXT\b|\bWXT\b', 'Einstein Probe', 'xray'),
    (r'eROSITA|SRG', 'SRG/eROSITA', 'xray'),
    (r'NICER', 'NICER', 'xray'),
    (r'XMM', 'XMM-Newton', 'xray'),
    (r'Chandra', 'Chandra', 'xray'),
    (r'\bMXT\b', 'SVOM-MXT', 'xray'),
    (r'Zwicky|\bZTF\b', 'ZTF', 'optical'),
    (r'iPTF', 'iPTF', 'optical'),
    (r'MASTER', 'MASTER', 'optical'),
    (r'Pan-?STARRS', 'Pan-STARRS', 'optical'),
    (r'DECam|DESGW|DESNU', 'DECam', 'optical'),
    (r'\bGOTO\b', 'GOTO', 'optical'),
    (r'DDOTI', 'DDOTI', 'optical'),
    (r'BOOTES', 'BOOTES', 'optical'),
    (r'COLIBR', 'COLIBRI', 'optical'),
    (r'Kanata', 'Kanata', 'optical'),
    (r'\bLAST\b', 'LAST', 'optical'),
    (r'\bOHP\b', 'OHP', 'optical'),
    (r'GRANDMA', 'GRANDMA', 'optical'),
    (r'Lulin', 'Lulin', 'optical'),
    (r'\bKAIT\b', 'KAIT', 'optical'),
    (r'Liverpool', 'Liverpool Telescope', 'optical'),
    (r'\bGTC\b|OSIRIS', 'GTC', 'optical'),
    (r'\bNOT\b|Nordic Optical', 'NOT', 'optical'),
    (r'\bTNG\b', 'TNG', 'optical'),
    (r'\bLCO\b|Las Cumbres', 'LCO', 'optical'),
    (r'\bWFST\b', 'WFST', 'optical'),
    (r'Mephisto', 'Mephisto', 'optical'),
    (r'\bATLAS\b', 'ATLAS', 'optical'),
    (r'BlackGEM', 'BlackGEM', 'optical'),
    (r'MeerLICHT', 'MeerLICHT', 'optical'),
    (r'KMTNet', 'KMTNet', 'optical'),
    (r'\bTESS\b', 'TESS', 'optical'),
    (r'Tomo-e', 'Tomo-e Gozen', 'optical'),
    (r'\bOSN\b|Sierra Nevada', 'OSN', 'optical'),
    (r'\bSAAO\b|Lesedi', 'SAAO', 'optical'),
    (r'\bTAROT\b', 'TAROT', 'optical'),
    (r'\bKAO\b|Kottamia', 'Kottamia', 'optical'),
    (r'\bAbAO\b|Abastumani', 'Abastumani', 'optical'),
    (r'\bRTT150\b', 'RTT150', 'optical'),
    (r'\bTUBITAK|T100\b', 'TUBITAK', 'optical'),
    (r'\bSkyMapper\b', 'SkyMapper', 'optical'),
    (r'\bVLT\b|X-shooter|FORS', 'VLT', 'optical'),
    (r'\bKeck\b', 'Keck', 'optical'),
    (r'\bGemini\b', 'Gemini', 'optical'),
    (r'\bHCT\b|Himalayan', 'HCT', 'optical'),
    (r'\bGIT\b|GROWTH-India', 'GROWTH-India', 'optical'),
    (r'\bDOT\b|Devasthal', 'Devasthal', 'optical'),
    (r'\bSOAR\b', 'SOAR', 'optical'),
    (r'\bWINTER\b', 'WINTER', 'ir'),
    (r'\bPRIME\b', 'PRIME', 'ir'),
    (r'Gattini', 'Gattini-IR', 'ir'),
    (r'\bWISE\b|NEOWISE', 'WISE', 'ir'),
    (r'JCMT|SCUBA', 'JCMT', 'submm'),
    (r'\bSMA\b', 'SMA', 'submm'),
    (r'ALMA', 'ALMA', 'submm'),
    (r'NOEMA', 'NOEMA', 'submm'),
    (r'VLASS', 'VLASS', 'radio'),
    (r'\bVLA\b|Jansky', 'VLA', 'radio'),
    (r'VLBA', 'VLBA', 'radio'),
    (r'ATCA', 'ATCA', 'radio'),
    (r'MeerKAT', 'MeerKAT', 'radio'),
    (r'RATAN', 'RATAN-600', 'radio'),
    (r'Effelsberg', 'Effelsberg', 'radio'),
    (r'OVRO', 'OVRO', 'radio'),
    (r'ASKAP|RACS', 'ASKAP', 'radio'),
    (r'u?GMRT', 'GMRT', 'radio'),
    (r'\bEVN\b|e-MERLIN', 'EVN', 'radio'),
    (r'Medicina|Noto|\bSRT\b', 'INAF radio', 'radio'),
    (r'Mets.hovi', 'Metsahovi', 'radio'),
    (r'LOFAR', 'LOFAR', 'radio'),
    (r'\bMWA\b', 'MWA', 'radio'),
    (r'CHIME', 'CHIME', 'radio'),
    (r'MOJAVE', 'MOJAVE', 'radio'),
    (r'LIGO|Virgo|KAGRA|\bLVK\b', 'LVK', 'gw'),
]
INSTR_RX = [(re.compile(p), label, band) for p, label, band in INSTRUMENTS]
NAME_RX = re.compile(r'\bIC(?:E\s?CUBE)?(?:[-_ ]?(?:alert|event|neutrino|track|gold|bronze|ehe|hese)s?)?[-_ ]?(?:20)?(\d{6})(?:([A-Z])|\.(\d{1,3}))?\b', re.I)
CAND_NAME = r'(?:AT|SN)\s?20\d\d[a-z]{2,4}|ZTF\d\d[a-z]{7}|Fermi\s?J\d{4}\.\d[+-]\d{4}|4FGL\s?J\d{4}\.\d[+-]\d{4}e?|PKS\s?\d{4}[+-]\d{2,4}|TXS\s?\d{4}[+-]\d{3}|WISEA?\s?J\d{6}\.\d{2}[+-]\d{6}\.\d|5BZ[BQU]\s?J\d{4}[+-]\d{4}|GB6\s?J\d{4}[+-]\d{4}'
CAND_NAME_RX = re.compile(CAND_NAME)
NOTICE_RX = re.compile(r'notices_amon(?:_g_b)?/(\d+)_(\d+)\.amon')
TRIGGER_RX = re.compile(r'trigger\s*No\.?\s*(\d{5,})', re.I)
INLINE_POS_RX = re.compile(r'(' + CAND_NAME + r')[^\n.;]{0,120}?(?:RA|R\.A\.)[^0-9\n]{0,25}?(\d{1,3}\.\d+)\s*(?:deg|d)?[^0-9\n]{0,30}?(?:Dec|DEC|Decl)\.?[^0-9+\n-]{0,12}?([+-]?\s?\d{1,2}\.\d+)')
LOCALIZATION_RX = re.compile(r'(?:best-fit localization|best-fit position|localization) of\s+RA\s*=\s*\+?(\d{1,3}\.\d+)\s*deg,?\s*Decl?\.?\s*=\s*([+-]?\d{1,2}\.\d+)', re.I)
REL_OBS_RX = re.compile(r'(?:(\d+)\s*days?\s+)?(\d+(?:\.\d+)?)\s*(sec|seconds|s|min|minutes|hours?|hrs?|h|days?|d)\s+after\s+(?:the\s+)?(?:IceCube\s+|neutrino\s+)?(?:trigger|event|neutrino|alert|T0|detection)', re.I)
TPLUS_RX = re.compile(r'\bT0?\s*\+\s*(\d+(?:\.\d+)?)\s*(s|sec|min|h|hr|hrs|hours|d|days)\b')
ABS_TIME_RX = re.compile(r'(20\d\d)[-/](\d\d)[-/](\d\d)(?:[ T,]+(?:at|between|from|UT|UTC)?\s*)(\d{1,2}):(\d\d)(?::(\d\d(?:\.\d+)?))?')
NO_OBS_TIME_TEAMS = {'IceCube', 'ANTARES', 'KM3NeT', 'Baikal-GVD', 'Super-Kamiokande', 'Pierre Auger', 'Fermi-LAT', 'Fermi-GBM', 'INTEGRAL',
                     'Konus-Wind', 'Insight-HXMT', 'GECAM', 'AstroSat-CZTI', 'Swift-BAT', 'IPN', 'Lomonosov', 'CALET', 'GRID', 'GRBAlpha', 'LVK', 'other'}
GENERIC_RX = [(re.compile(p, re.I), b) for p, b in ((r'\boptical\b', 'optical'), (r'\bX-ray', 'xray'), (r'\bradio\b', 'radio'), (r'gamma-ray', 'gamma'), (r'infrared|\bNIR\b', 'ir'))]
SEARCH_RX = re.compile(r'search for|counterpart search|follow-up studies|classification of|as a type I|\b(?:observations?|photometry|imaging|spectroscopy|follow-?up|detection)\b[^:]*\b(?:of|for)\b[^:]*\bcandidates?\b|\b(?:observations?|detection) of (?:the )?(?:AT|SN|ZTF)', re.I)
LIMIT_RX = re.compile(r'no enhanced|not detected|upper limit|no (?:significant|candidate|counterpart|neutrino|transient|new|x-ray|optical|gamma|detection|source)|not observable|non-?detection|inactive|not related|nothing|no ANTARES|limits? from|no candidates', re.I)
CAND_RX = re.compile(r'candidate|counterpart|detection of|detected|flare|flaring|activity|new gamma-ray source|identif|classification|excess|brightening|rebrightening|high state|possible', re.I)
BACKGROUND_RX = re.compile(r'unlikely to be (?:produced by|of|from) .{0,40}neutrino|not (?:be )?of astrophysical origin|not a high[- ]energy (?:astrophysical )?neutrino|likely (?:due to|to be|caused by) (?:a |an )?(?:highly inclined )?(?:background|atmospheric|cosmic|muon)|muon bundle|air[- ]shower', re.I)
RETRACT_RX = re.compile(r'retract|likely background|likely due to background', re.I)
INITIAL_RX = re.compile(r'IceCube observation of a (?:very-)?high-energy neutrino|EHE Neutrino Candidate|IceCube update on a high-energy neutrino|neutrino candidate event:\s*updated', re.I)
POSUPD_RX = re.compile(r'Update of IceCube|Correction to GCN|Corrected (?:errors|direc|position)|updated direction', re.I)
UPDATE_RX = re.compile(r'\b(update|updated|correct|corrected|correction|revised)\b', re.I)

KNOWN = {
    'IceCube-170922A': {'src': 'TXS 0506+056', 'ra': 77.3582, 'dec': 5.6931, 'level': 'evidence',
                        'say': 'Arrived while the blazar TXS 0506+056 was flaring in gamma rays; chance coincidence disfavoured at about 3 sigma. Evidence, not a discovery.',
                        'ref': 'IceCube Collaboration et al. 2018, Science 361, eaat1378', 'url': 'https://arxiv.org/abs/1807.08816',
                        'short': 'about 3 sigma evidence, not a discovery'},
    'IceCube-191001A': {'src': 'AT2019dsg', 'ra': 314.2623, 'dec': 14.2044, 'level': 'claimed',
                        'say': 'A tidal disruption event inside the error region; claimed at about 3 sigma, and a flaring blazar (GB6 J2113+1121) was proposed instead. Not established.',
                        'ref': 'Stein et al. 2021, Nature Astronomy 5, 510', 'url': 'https://arxiv.org/abs/2005.05340',
                        'short': 'claimed at about 3 sigma, disputed, not established'},
    'IceCube-200530A': {'src': 'AT2019fdr', 'ra': 257.2786, 'dec': 26.8557, 'level': 'claimed',
                        'say': 'A tidal disruption event candidate inside the error region; claimed together with AT2019dsg as a population hint. Not established.',
                        'ref': 'Reusch et al. 2022, Phys. Rev. Lett. 128, 221101', 'url': 'https://arxiv.org/abs/2111.09390',
                        'short': 'claimed, not established'},
    'IceCube-191119A': {'src': 'AT2019aalc', 'ra': 231.0710, 'dec': 4.6876, 'level': 'claimed',
                        'say': 'A flaring galactic nucleus inside the error region, found in a search for dust echoes. Claimed, not established.',
                        'ref': 'van Velzen et al. 2024, MNRAS 529, 2559', 'url': 'https://arxiv.org/abs/2111.09391',
                        'short': 'claimed, not established'},
    'IceCube-190730A': {'src': 'PKS 1502+106', 'ra': 226.1041, 'dec': 10.4942, 'level': 'coincidence',
                        'say': 'A bright radio blazar inside the error region, quiet in gamma rays at the time. A coincidence that was studied, not an association.',
                        'ref': 'Franckowiak et al. 2020, ApJ 893, 162', 'url': 'https://arxiv.org/abs/2001.10232',
                        'short': 'a studied coincidence, not an association'},
}
NGC1068 = (40.6696, -0.0133)


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def fetch(url, path=None, timeout=60, tries=3, head=None):
    last = None
    for k in range(tries):
        try:
            hdr = {'User-Agent': UA}
            if head:
                hdr['Range'] = f'bytes=0-{head - 1}'
            req = urllib.request.Request(url, headers=hdr)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                data = r.read()
            if path:
                tmp = path + '.part'
                with open(tmp, 'wb') as f:
                    f.write(data)
                os.replace(tmp, path)
            return data
        except Exception as e:
            last = e
            if k + 1 < tries:
                time.sleep(2 * (k + 1))
    raise last


def get(url, cache, name, local=None):
    if local:
        with open(local, 'rb') as f:
            return f.read()
    path = os.path.join(cache, name) if cache else None
    try:
        return fetch(url, path)
    except Exception as e:
        if path and os.path.exists(path):
            log(f'fetch failed ({e}); using cached {name}')
            with open(path, 'rb') as f:
                return f.read()
        raise


def parse_amon_table(html):
    html = re.sub(r'<!--.*?(?:-->|$)', '', html, flags=re.S)
    heads = [re.sub(r'<[^>]+>|\s+', ' ', h).strip() for h in re.findall(r'<th[^>]*>(.*?)</th>', html, flags=re.S)]
    heads = [h for h in heads if h not in ('EVENT', 'OBSERVATION')]
    rows = []
    for r in re.findall(r'<tr align=left>(.*?)</tr>', html, flags=re.S):
        cells = [re.sub(r'<[^>]+>', '', c).strip() for c in re.findall(r'<td[^>]*>(.*?)</td>', r, flags=re.S)]
        if not cells:
            continue
        if len(cells) == len(heads):
            rows.append(dict(zip(heads, cells)))
        elif len(cells) == len(heads) - 1 and 'Rev' in heads:
            h2 = [h for h in heads if h != 'Rev']
            d = dict(zip(h2, cells))
            d['Rev'] = '0'
            rows.append(d)
    return rows


def num(s):
    try:
        v = float(s)
        return v if math.isfinite(v) else None
    except (TypeError, ValueError):
        return None


def amon_time(date, tod):
    y, m, d = (int(x) for x in date.split('/'))
    hh, mm, ss = tod.split(':')
    sec = float(ss)
    base = datetime.datetime(2000 + y, m, d, int(hh), int(mm), tzinfo=datetime.timezone.utc)
    return base + datetime.timedelta(seconds=sec)


def table_rows(args, cache):
    path = os.path.join(cache, 'amon_gold_bronze.html') if cache else None
    if not args.table and path and os.path.exists(path) and time.time() - os.path.getmtime(path) < FULL_TABLE_DAYS * 86400:
        try:
            head = parse_amon_table(fetch(TABLE_URL, timeout=30, tries=2, head=TABLE_HEAD_BYTES).decode('latin-1'))
            with open(path, 'rb') as f:
                old = parse_amon_table(f.read().decode('latin-1'))
            seen = {(r['RunNum_EventNum'], r['Rev']) for r in head}
            if head and seen & {(r['RunNum_EventNum'], r['Rev']) for r in old}:
                return head + [r for r in old if (r['RunNum_EventNum'], r['Rev']) not in seen]
        except Exception as e:
            log(f'table head fetch failed ({e}); fetching the whole table')
    return parse_amon_table(get(TABLE_URL, cache, 'amon_gold_bronze.html', args.table).decode('latin-1'))


def gold_bronze_events(rows):
    ev = {}
    for r in rows:
        key = r.get('RunNum_EventNum')
        if not key:
            continue
        rev = int(num(r.get('Rev')) or 0)
        rec = {
            'rev': rev, 't': amon_time(r['Date'], r['Time UT']), 'stream': r['NoticeType'].strip().upper(),
            'ra': num(r.get('RA [deg]')), 'dec': num(r.get('Dec [deg]')),
            'e90': num(r.get('Error90 [arcmin]')), 'e50': num(r.get('Error50 [arcmin]')),
            'E': num(r.get('Energy')), 'p': num(r.get('Signalness')), 'far': num(r.get('FAR [#/yr]')),
        }
        ev.setdefault(key, []).append(rec)
    out = {}
    for key, recs in ev.items():
        recs.sort(key=lambda x: x['rev'])
        last = recs[-1]
        zeroed = len(recs) > 1 and not last['p'] and not last['E']
        if zeroed:
            last = recs[-2]
        first = recs[0]
        out[key] = dict(last, t=first['t'], revs=len(recs), id=key, zeroed=zeroed, n0=(first['ra'], first['dec'], first['e90']))
    return out


def legacy_events(rows, stream):
    out = {}
    for r in rows:
        key = r.get('EventNum_RunNum')
        if not key:
            continue
        ev, run = key.split('_')
        rid = f'{run}_{ev}'
        rec = {'id': rid, 'stream': stream, 't': amon_time(r['Date'], r['Time UT']),
               'ra': num(r.get('RA')), 'dec': num(r.get('Dec')), 'e90': num(r.get('Error')),
               'p': num(r.get('Signalness')) if stream == 'EHE' else None, 'E': None, 'far': None, 'revs': 1}
        rec['n0'] = (rec['ra'], rec['dec'], rec['e90'])
        out.setdefault(rid, rec)
    return out


def read_archive(data):
    keep = {}
    n = 0
    top = 0
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as tf:
        for m in tf:
            if not m.isfile() or not m.name.endswith('.json'):
                continue
            d = json.loads(tf.extractfile(m).read())
            n += 1
            top = max(top, d.get('circularId', 0))
            rec = kept_circular(d)
            if rec:
                keep[rec['id']] = rec
    return n, top, keep


def kept_circular(d):
    subj = d.get('subject', '')
    eid = d.get('eventId') or ''
    body = d.get('body', '')
    hit = eid.startswith('IceCube') or NAME_RX.search(subj) or 'ICECUBE' in subj.upper()
    if not hit and 'notices_amon' in body and 'IceCube' in body:
        hit = True
    if not hit:
        return None
    return {'id': d['circularId'], 'subject': subj, 'eventId': eid, 'body': body,
            'created': d.get('createdOn'), 'submitter': d.get('submitter', '')}


def fetch_recent(top, circ):
    found = 0
    newest = top
    nxt = top + 1
    with concurrent.futures.ThreadPoolExecutor(RECENT_PROBE_BATCH) as pool:
        while nxt <= top + RECENT_PROBE_MAX:
            ids = list(range(nxt, nxt + RECENT_PROBE_BATCH))
            got = list(pool.map(fetch_circular, ids))
            hits = [d for d in got if d]
            for d in hits:
                found += 1
                newest = max(newest, d.get('circularId', 0))
                rec = kept_circular(d)
                if rec:
                    circ[rec['id']] = rec
            if not hits:
                break
            nxt += RECENT_PROBE_BATCH
    return found, newest


def fetch_circular(n):
    try:
        return json.loads(fetch(f'{CIRCULAR_URL}{n}.json', timeout=20, tries=1))
    except Exception:
        return None


def norm_name(s):
    m = NAME_RX.search(s or '')
    return name_of(m) if m else None


def name_of(m):
    return f"IceCube-{m.group(1)}{(m.group(2) or 'A').upper()}"


def valid_day(yymmdd):
    try:
        return datetime.datetime(2000 + int(yymmdd[:2]), int(yymmdd[2:4]), int(yymmdd[4:6]), tzinfo=datetime.timezone.utc)
    except ValueError:
        return None


def resolve_names(m, by_day):
    if m.group(2):
        return [name_of(m)]
    day = valid_day(m.group(1))
    if day is None:
        return []
    if m.group(3):
        frac = float('0.' + m.group(3)) * 86400
        for shift in (0, -1, 1):
            d = day + datetime.timedelta(days=shift)
            near = [(abs(a['t'].timestamp() - d.timestamp() - frac), a) for a in by_day.get(d.strftime('%y%m%d'), [])]
            near = [x for x in near if x[0] <= FRACTION_TOLERANCE_S]
            if near:
                a = min(near, key=lambda x: x[0])[1]
                return [a.get('name') or a['id']]
        return []
    return [name_of(m)]


NUM_RX = r'([-+]?\s?\d+(?:\.\d+)?)'


def parse_axis(body, label):
    m = re.search(r'(?im)^\s*' + label + r'\s*[:=]\s*' + NUM_RX + r'\s*(?:deg|d)?(.*)$', body)
    if not m:
        return None, None, None
    val = float(m.group(1).replace(' ', ''))
    rest = m.group(2)
    rest = re.split(r'\(\s*\+[\d.]+\s*/\s*-\s*[\d.]+\s*\)\s*deg\s*90%\s*\(50%\)', rest)[0]
    pm = re.search(r'(?:\+/-|±)\s*(\d+(?:\.\d+)?)', rest)
    if pm:
        e = float(pm.group(1))
        return val, e, e
    plus = re.search(r'\+\s*(\d+(?:\.\d+)?)', rest)
    minus = re.search(r'-\s*(\d+(?:\.\d+)?)', rest)
    if plus and minus:
        return val, float(plus.group(1)), float(minus.group(1))
    return val, None, None


def parse_position(body):
    ra, rap, ram = parse_axis(body, 'RA')
    dec, dp, dm = parse_axis(body, 'Dec')
    if ra is None or dec is None:
        m = re.search(r'RA\s*=\s*([\d.]+)d?\s*(?:and|,)\s*DEC\s*=\s*([-+]?[\d.]+)', body, re.I)
        if not m:
            return None
        ra, dec = float(m.group(1)), float(m.group(2))
    if not (0 <= ra <= 360 and -90 <= dec <= 90):
        return None
    rad = None
    m = re.search(r'(?i)error radius\s*:?\s*([\d.]+)\s*(deg|arcmin)', body)
    if m:
        rad = float(m.group(1)) / (60.0 if m.group(2).lower() == 'arcmin' else 1.0)
    box = [rap, ram, dp, dm] if None not in (rap, ram, dp, dm) else None
    if box is None and dp is not None and dm is not None:
        box = [None, None, dp, dm]
    return {'ra': ra, 'dec': dec, 'box': box, 'rad': rad}


def circularised(box, dec):
    if not box or None in box:
        return None
    ra_m = (abs(box[0]) + abs(box[1])) / 2
    de_m = (abs(box[2]) + abs(box[3])) / 2
    return math.sqrt(ra_m * math.cos(math.radians(dec)) * de_m)


def parse_time_hint(body):
    m = re.search(r'(?i)time\s*:\s*(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)', body) or re.search(r'(?i)\bat\s+(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)\s*UTC?', body)
    if not m:
        return None
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))


def from_icecube(c):
    return 'icecube' in c['submitter'].lower() or 'IceCube Collaboration' in c['body'][:400] or 'roc@icecube' in c['body']


def instruments_in(text):
    hits = {}
    for rx, label, band in INSTR_RX:
        m = rx.search(text)
        if m and label not in hits:
            hits[label] = (m.start(), band)
    return [(label, band) for label, (pos, band) in sorted(hits.items(), key=lambda kv: kv[1][0])]


def classify(c):
    subj = c['subject']
    stripped = NAME_RX.sub(' ', subj)
    found = instruments_in(stripped)
    if found and found[0][0] == 'IceCube' and len(found) > 1 and not re.search(r'IceCube observation|IceCube update|additional neutrino|with IceCube', subj, re.I):
        found = found[1:]
    if not found and from_icecube(c):
        found = [('IceCube', 'nu')]
    if not found:
        found = [x for x in instruments_in(c['body'][:400]) if x[0] != 'IceCube'][:1]
    bands = sorted({b for _, b in found}, key=BANDS.index)
    team = found[0][0] if found else 'other'
    if not bands:
        bands = sorted({band for rx, band in GENERIC_RX if rx.search(stripped)}, key=BANDS.index) or ['other']
    if RETRACT_RX.search(subj) or (team == 'IceCube' and not INITIAL_RX.search(subj) and BACKGROUND_RX.search(c['body'])):
        kind = 'retract'
    elif team == 'IceCube' and (POSUPD_RX.search(subj) or UPDATE_RX.search(subj)):
        kind = 'update'
    elif team == 'IceCube' and INITIAL_RX.search(subj):
        kind = 'alert'
    elif LIMIT_RX.search(subj):
        kind = 'limit'
    elif SEARCH_RX.search(stripped):
        kind = 'obs'
    elif CAND_RX.search(stripped):
        kind = 'cand'
    else:
        kind = 'obs'
    return team, bands, kind


def author(sub):
    s = re.sub(r'<[^>]*>', '', sub or '').strip()
    s = re.sub(r'\S+@\S+', '', s).strip()
    return s.split(' at ')[0].strip()[:60]


def jd(t):
    return t.timestamp() / 86400.0 + 2440587.5


def precess(ra, dec, t):
    T = (jd(t) - 2451545.0) / 36525.0
    zeta = math.radians((2306.2181 * T + 0.30188 * T * T + 0.017998 * T ** 3) / 3600)
    z = math.radians((2306.2181 * T + 1.09468 * T * T + 0.018203 * T ** 3) / 3600)
    th = math.radians((2004.3109 * T - 0.42665 * T * T - 0.041833 * T ** 3) / 3600)
    a0, d0 = math.radians(ra), math.radians(dec)
    A = math.cos(d0) * math.sin(a0 + zeta)
    B = math.cos(th) * math.cos(d0) * math.cos(a0 + zeta) - math.sin(th) * math.sin(d0)
    C = math.sin(th) * math.cos(d0) * math.cos(a0 + zeta) + math.cos(th) * math.sin(d0)
    return (math.degrees(math.atan2(A, B) + z)) % 360, math.degrees(math.asin(max(-1, min(1, C))))


def gmst_deg(t):
    d = jd(t) - 2451545.0
    T = d / 36525.0
    return (280.46061837 + 360.98564736629 * d + 0.000387933 * T * T - T ** 3 / 38710000.0) % 360


def geodetic(x, y, z):
    e2 = 1 - (WGS_B / WGS_A) ** 2
    p = math.hypot(x, y)
    lat = math.atan2(z, p * (1 - e2))
    for _ in range(6):
        n = WGS_A / math.sqrt(1 - e2 * math.sin(lat) ** 2)
        h = p / math.cos(lat) - n if abs(math.cos(lat)) > 1e-9 else abs(z) - WGS_B
        lat = math.atan2(z, p * (1 - e2 * n / (n + h)))
    return math.degrees(lat), math.degrees(math.atan2(y, x))


def prem(r):
    x = r / R_MEAN
    if r < 1221.5:
        return 13.0885 - 8.8381 * x * x
    if r < 3480.0:
        return 12.5815 - 1.2638 * x - 3.6426 * x * x - 5.5281 * x ** 3
    if r < 5701.0:
        return 7.9565 - 6.4761 * x + 5.5283 * x * x - 3.0807 * x ** 3
    if r < 5771.0:
        return 5.3197 - 1.4836 * x
    if r < 5971.0:
        return 11.2494 - 8.0298 * x
    if r < 6151.0:
        return 7.1089 - 3.8045 * x
    if r < 6346.6:
        return 2.6910 + 0.6924 * x
    if r < 6356.0:
        return 2.900
    if r < 6368.0:
        return 2.600
    return 1.020


def sigma_cm2(E_TeV):
    eps = min(12.0, max(4.0, math.log10(E_TeV * 1000.0)))
    tot = []
    for flav in ('nu', 'nubar'):
        s = 0.0
        for kind in ('cc', 'nc'):
            c0, c1, c2, c3, c4 = CTW[f'{flav}_{kind}']
            L = math.log(eps - c0)
            s += 10 ** (c1 + c2 * L + c3 * L * L + c4 / L)
        tot.append(s)
    return sum(tot) / 2


def ray(ra, dec, t):
    ra_d, dec_d = precess(ra, dec, t)
    g = gmst_deg(t)
    lam = math.radians(ra_d - g)
    de = math.radians(dec_d)
    u = (math.cos(de) * math.cos(lam), math.cos(de) * math.sin(lam), math.sin(de))
    phi, lon = math.radians(ICECUBE_LAT), math.radians(ICECUBE_LON)
    H = math.radians(g + ICECUBE_LON - ra_d)
    alt = math.degrees(math.asin(math.sin(phi) * math.sin(de) + math.cos(phi) * math.cos(de) * math.cos(H)))
    A, B = WGS_A + ICE_SURFACE_KM, WGS_B + ICE_SURFACE_KM
    e2 = 1 - (B / A) ** 2
    n = A / math.sqrt(1 - e2 * math.sin(phi) ** 2)
    P = ((n - DEPTH_KM) * math.cos(phi) * math.cos(lon), (n - DEPTH_KM) * math.cos(phi) * math.sin(lon), (n * (1 - e2) - DEPTH_KM) * math.sin(phi))
    sub_lon = ((ra_d - g + 180) % 360) - 180
    res = {'alt': alt, 'sub': (dec_d, sub_lon), 'L': None, 'entry': None}
    if alt < 0:
        a2, b2 = A ** 2, B ** 2
        qa = (u[0] ** 2 + u[1] ** 2) / a2 + u[2] ** 2 / b2
        qb = 2 * ((P[0] * u[0] + P[1] * u[1]) / a2 + P[2] * u[2] / b2)
        qc = (P[0] ** 2 + P[1] ** 2) / a2 + P[2] ** 2 / b2 - 1
        L = (-qb + math.sqrt(max(0.0, qb * qb - 4 * qa * qc))) / (2 * qa)
        res['L'] = L
        res['entry'] = geodetic(*(P[k] + L * u[k] for k in range(3)))
    return res


def surface_km(p, q):
    a1, b1, a2, b2 = map(math.radians, (p[0], p[1], q[0], q[1]))
    c = math.sin(a1) * math.sin(a2) + math.cos(a1) * math.cos(a2) * math.cos(b1 - b2)
    return R_MEAN * math.acos(max(-1.0, min(1.0, c)))


def outline(a, n=24):
    pts = []
    if a.get('map'):
        radii = a['map']['pa_r']
        for k, r in enumerate(radii):
            pa = math.radians((k + 0.5) * 360 / len(radii))
            pts.append(offset(a['ra'], a['dec'], pa, r / 60))
    elif a.get('box'):
        b = a['box']
        for k in range(n):
            th = 2 * math.pi * k / n
            c, s = math.cos(th), math.sin(th)
            pts.append(((a['ra'] + (b[0] if c > 0 else b[1]) * c) % 360, max(-90.0, min(90.0, a['dec'] + (b[2] if s > 0 else b[3]) * s))))
    elif a.get('r90'):
        for k in range(n):
            pts.append(offset(a['ra'], a['dec'], 2 * math.pi * k / n, a['r90']))
    return pts


def offset(ra, dec, pa, r_deg):
    d0, a0, r = math.radians(dec), math.radians(ra), math.radians(r_deg)
    d1 = math.asin(math.sin(d0) * math.cos(r) + math.cos(d0) * math.sin(r) * math.cos(pa))
    a1 = a0 + math.atan2(math.sin(pa) * math.sin(r) * math.cos(d0), math.cos(r) - math.sin(d0) * math.sin(d1))
    return math.degrees(a1) % 360, math.degrees(d1)


def entry_spread(a, centre):
    ups = []
    downs = 0
    for ra, dec in outline(a):
        r = ray(ra, dec, a['t'])
        if r['entry'] is None:
            downs += 1
        else:
            ups.append(r['entry'])
    straddle = bool(ups) and downs > 0
    if centre is None or not ups:
        return None, straddle
    return round(max(surface_km(centre, e) for e in ups)), straddle


def through_earth(ra, dec, t, E_TeV):
    r = ray(ra, dec, t)
    alt = r['alt']
    res = {'alt': round(alt, 2), 'sub': [round(r['sub'][0], 2), round(r['sub'][1], 2)]}
    if alt < 0:
        L = r['L']
        elat, elon = r['entry']
        r0 = R_MEAN - DEPTH_KM
        s_alt = math.sin(math.radians(alt))
        Ls = -r0 * s_alt + math.sqrt((r0 * s_alt) ** 2 + R_MEAN ** 2 - r0 ** 2)
        steps = 800
        h = Ls / steps
        col = 0.0
        for k in range(steps + 1):
            s = k * h
            r = math.sqrt(r0 * r0 + s * s + 2 * r0 * s * s_alt)
            w = 1 if k in (0, steps) else (4 if k % 2 else 2)
            col += w * prem(r)
        col *= h / 3 * 1e5
        rmin = r0 * math.sqrt(max(0.0, 1 - s_alt * s_alt))
        res.update({'up': True, 'L': round(L, 1), 'entry': [round(elat, 2), round(elon, 2)],
                    'X': round(col / 1e5, 0), 'rmin': round(rmin, 0)})
    else:
        r0 = R_MEAN - DEPTH_KM
        s_alt = math.sin(math.radians(alt))
        L = -r0 * s_alt + math.sqrt((r0 * s_alt) ** 2 + R_MEAN ** 2 - r0 ** 2)
        res.update({'up': False, 'L': round(L, 1), 'entry': None, 'X': round(L * 0.92, 1), 'rmin': None})
    if E_TeV:
        res['T'] = round(math.exp(-sigma_cm2(E_TeV) * AVOGADRO * res['X'] * 1e5), 3)
    return res


def ang_sep(ra1, de1, ra2, de2):
    a1, d1, a2, d2 = map(math.radians, (ra1, de1, ra2, de2))
    c = math.sin(d1) * math.sin(d2) + math.cos(d1) * math.cos(d2) * math.cos(a1 - a2)
    return math.degrees(math.acos(max(-1.0, min(1.0, c))))


def in_box(ra, dec, ev):
    box = ev.get('box')
    if box and None not in box:
        dra = ((ra - ev['ra'] + 180) % 360) - 180
        dde = dec - ev['dec']
        return -box[1] <= dra <= box[0] and -box[3] <= dde <= box[2]
    r = ev.get('r90')
    return r is not None and ang_sep(ra, dec, ev['ra'], ev['dec']) <= r


def nest2ang(nside, ipix):
    npface = nside * nside
    face, ipf = divmod(ipix, npface)
    ix = iy = 0
    bit = 0
    while ipf >> (2 * bit):
        ix |= ((ipf >> (2 * bit)) & 1) << bit
        iy |= ((ipf >> (2 * bit + 1)) & 1) << bit
        bit += 1
    jrll = (2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4)
    jpll = (1, 3, 5, 7, 0, 2, 4, 6, 1, 3, 5, 7)
    jr = jrll[face] * nside - ix - iy - 1
    if jr < nside:
        nr = jr
        z = 1 - nr * nr / (3.0 * npface)
        kshift = 0
    elif jr > 3 * nside:
        nr = 4 * nside - jr
        z = -1 + nr * nr / (3.0 * npface)
        kshift = 0
    else:
        nr = nside
        z = (2 * nside - jr) * 2.0 / (3.0 * nside)
        kshift = (jr - nside) & 1
    jp = (jpll[face] * nr + ix - iy + 1 + kshift) // 2
    if jp > 4 * nside:
        jp -= 4 * nside
    if jp < 1:
        jp += 4 * nside
    phi = (jp - (kshift + 1) * 0.5) * (math.pi / 2 / nr)
    return math.degrees(phi), math.degrees(math.asin(max(-1.0, min(1.0, z))))


def read_moc(data):
    raw = gzip.decompress(data) if data[:2] == b'\x1f\x8b' else data
    pos = 0
    hdus = []
    while pos < len(raw):
        hdr = {}
        while True:
            card = raw[pos:pos + 80].decode('ascii', 'replace')
            pos += 80
            key = card[:8].strip()
            if card.startswith('HIERARCH'):
                k, _, v = card[9:].partition('=')
                hdr[k.strip()] = v.split('/')[0].strip().strip("'").strip()
            elif card[8:10] == '= ':
                hdr[key] = card[10:].split('/')[0].strip().strip("'").strip()
            if key == 'END':
                break
        pos = (pos + 2879) // 2880 * 2880
        size = int(hdr.get('NAXIS1', 0)) * int(hdr.get('NAXIS2', 0)) if int(hdr.get('NAXIS', 0)) == 2 else 0
        hdus.append((hdr, raw[pos:pos + size]))
        pos = (pos + size + 2879) // 2880 * 2880
        if size == 0 and len(hdus) > 1:
            break
    hdr, body = hdus[1]
    nrow = int(hdr['NAXIS2'])
    vals = struct.unpack('>' + 'qd' * nrow, body[:16 * nrow])
    return hdr, vals[0::2], vals[1::2]


def moc_region(data, level=0.9, nbins=36):
    hdr, uniq, dens = read_moc(data)
    ra0, dec0 = num(hdr.get('RA')), num(hdr.get('DEC'))
    box = [num(hdr.get(k)) for k in ('RA_ERR_PLUS_90', 'RA_ERR_MINUS_90', 'DEC_ERR_PLUS_90', 'DEC_ERR_MINUS_90')]
    box50 = [num(hdr.get(k)) for k in ('RA_ERR_PLUS_50', 'RA_ERR_MINUS_50', 'DEC_ERR_PLUS_50', 'DEC_ERR_MINUS_50')]
    pix = []
    for u, d in zip(uniq, dens):
        if not math.isfinite(d):
            continue
        order = (u.bit_length() - 3) // 2
        nside = 1 << order
        ip = u - 4 * nside * nside
        area = 4 * math.pi / (12 * nside * nside)
        pix.append((d, d * area, nside, ip))
    pix.sort(key=lambda x: -x[0])
    tot = sum(p[1] for p in pix)
    acc = 0.0
    radii = [0.0] * nbins
    area90 = 0.0
    for d, pr, nside, ip in pix:
        if acc >= level * tot:
            break
        acc += pr
        area90 += 4 * math.pi / (12 * nside * nside)
        ra, dec = nest2ang(nside, ip)
        sep = ang_sep(ra0, dec0, ra, dec)
        half = math.degrees(math.sqrt(4 * math.pi / (12 * nside * nside))) / 2
        a0, d0, a1, d1 = map(math.radians, (ra0, dec0, ra, dec))
        pa = math.degrees(math.atan2(math.sin(a1 - a0) * math.cos(d1), math.cos(d0) * math.sin(d1) - math.sin(d0) * math.cos(d1) * math.cos(a1 - a0))) % 360
        b = int(pa / (360 / nbins)) % nbins
        radii[b] = max(radii[b], sep + half)
    for k in range(nbins):
        if radii[k] == 0:
            radii[k] = max(radii[k - 1], radii[(k + 1) % nbins])
    radii = [sorted((radii[k - 1], radii[k], radii[(k + 1) % nbins]))[1] for k in range(nbins)]
    return {
        'ra': ra0, 'dec': dec0, 'box': box if None not in box else None, 'box50': box50 if None not in box50 else None,
        'pa_r': [round(r * 60, 1) for r in radii],
        'area90': round(area90 * (180 / math.pi) ** 2, 3),
        'hdr_area90': num(hdr.get('CONTOUR_AREA_90')),
    }


MAP_LISTING_RX = re.compile(r'>(IceCube-\d{6}[A-Z])_skymap_probdensity_multiorder\.fits\.gz</a>\s+(\d{4}-\d\d-\d\d \d\d:\d\d)')


def load_map(name, stamp_value, cache):
    fn = f'{name}_skymap_probdensity_multiorder.fits.gz'
    path = os.path.join(cache, fn) if cache else None
    stamp = path + '.stamp' if path else None
    try:
        if path and os.path.exists(path) and os.path.exists(stamp):
            with open(stamp) as f:
                if f.read() == stamp_value:
                    with open(path, 'rb') as g:
                        return g.read()
        data = fetch(MAPS_URL + fn, path, timeout=30, tries=2)
        if stamp:
            with open(stamp, 'w') as f:
                f.write(stamp_value)
        return data
    except Exception as e:
        log(f'map {name} failed: {e}')
        return None


UNIT_HOURS = {'s': 1 / 3600, 'sec': 1 / 3600, 'seconds': 1 / 3600, 'min': 1 / 60, 'minutes': 1 / 60,
              'h': 1, 'hr': 1, 'hrs': 1, 'hour': 1, 'hours': 1, 'd': 24, 'day': 24, 'days': 24}


def obs_hours(body, t0, posted):
    rel = []
    for m in REL_OBS_RX.finditer(body):
        unit = UNIT_HOURS.get(m.group(3).lower())
        if unit is None:
            continue
        rel.append(float(m.group(2)) * unit + (int(m.group(1)) * 24 if m.group(1) else 0))
    for m in TPLUS_RX.finditer(body):
        unit = UNIT_HOURS.get(m.group(2).lower())
        if unit is not None:
            rel.append(float(m.group(1)) * unit)
    limit = posted + 0.05 if posted is not None else None
    rel = [h for h in rel if h > 0.02 and (limit is None or h <= limit)]
    if rel:
        return round(min(rel), 2)
    ab = []
    for m in ABS_TIME_RX.finditer(body):
        try:
            sec = float(m.group(6)) if m.group(6) else 0.0
            t = datetime.datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4)), int(m.group(5)), tzinfo=datetime.timezone.utc) + datetime.timedelta(seconds=sec)
        except ValueError:
            continue
        h = (t - t0).total_seconds() / 3600.0
        if h > 0.05 and (limit is None or h <= limit):
            ab.append(h)
    return round(min(ab), 2) if ab else None


def sky_value(text, is_ra):
    text = text.strip().replace(' ', '')
    m = re.fullmatch(r'([+-]?\d+(?:\.\d+)?)(?:deg|d)?', text)
    if m:
        v = float(m.group(1))
    else:
        m = re.fullmatch(r'([+-]?)(\d{1,3})[:hd](\d{1,2})[:m\'](\d{1,2}(?:\.\d+)?)(?:s|")?', text)
        if not m:
            return None
        v = int(m.group(2)) + int(m.group(3)) / 60 + float(m.group(4)) / 3600
        if is_ra and (':' in text or 'h' in text):
            v *= 15
        if m.group(1) == '-':
            v = -v
    if is_ra and not 0 <= v < 360:
        return None
    if not is_ra and not -90 <= v <= 90:
        return None
    return v


def table_candidates(body):
    out = []
    lines = body.splitlines()
    k = 0
    while k < len(lines):
        cells = [x.strip() for x in lines[k].strip().strip('|').split('|')]
        heads = [x.lower() for x in cells]
        ra_i = next((i for i, h in enumerate(heads) if re.match(r'r\.?a\.?\b|ra\s*\(|ra$', h)), None)
        de_i = next((i for i, h in enumerate(heads) if re.match(r'dec', h)), None)
        if lines[k].count('|') >= 3 and ra_i is not None and de_i is not None:
            name_i = [i for i, h in enumerate(heads) if re.search(r'name|iau|tns|^id$|source|candidate|object', h)]
            k += 1
            while k < len(lines) and (lines[k].count('|') >= 3 or re.fullmatch(r'\s*(?:[-+=|:]{3,}\s*)?', lines[k])):
                row = [x.strip() for x in lines[k].strip().strip('|').split('|')]
                k += 1
                if len(row) != len(cells) or set(''.join(row)) <= set('-+=: '):
                    continue
                ra, dec = sky_value(row[ra_i], True), sky_value(row[de_i], False)
                names = [row[i] for i in name_i if row[i]]
                best = next((n for n in names if re.match(r'(?:AT|SN)\s?20', n)), names[0] if names else None)
                if ra is not None and dec is not None and best:
                    out.append((re.sub(r'\s+', ' ', best), ra, dec))
            continue
        k += 1
    return out


def parse_candidates(c):
    body = c['body']
    found = table_candidates(body)
    for m in INLINE_POS_RX.finditer(body):
        ra, dec = sky_value(m.group(2), True), sky_value(m.group(3), False)
        if ra is not None and dec is not None:
            found.append((re.sub(r'\s+', ' ', m.group(1)), ra, dec))
    subj_names = CAND_NAME_RX.findall(c['subject'])
    if subj_names:
        for m in LOCALIZATION_RX.finditer(body):
            found.append((re.sub(r'\s+', ' ', subj_names[0]), float(m.group(1)), float(m.group(2))))
    seen = set()
    out = []
    for name, ra, dec in found:
        key = name.replace(' ', '')
        if key not in seen:
            seen.add(key)
            out.append((name, ra, dec))
    return out


def link_circulars(alerts, circ):
    by_name = {}
    by_run = {}
    by_day = {}
    by_event = {}
    for a in alerts:
        if a.get('name'):
            by_name[a['name']] = a
        else:
            by_name[a['id']] = a
        by_run[a['id']] = a
        if a['id']:
            by_event[a['id'].split('_')[1]] = a
        by_day.setdefault(a['t'].strftime('%y%m%d'), []).append(a)
    for c in sorted(circ.values(), key=lambda c: c['id']):
        if re.search(r'duplicate submission', c['body'][:300], re.I):
            continue
        if re.search(r'IceCube[- ]Cascade|cascade alert', c['subject'], re.I):
            continue
        targets = set()
        own = [k for r, e in NOTICE_RX.findall(c['body']) for k in (f'{r}_{e}', f'{e}_{r}')] if INITIAL_RX.search(c['subject']) and from_icecube(c) else []
        own = [k for k in own if k in by_run]
        if own:
            targets.add(by_run[own[0]].get('name') or own[0])
        else:
            nm = c['eventId'] if c['eventId'].startswith('IceCube-') and 'Cascade' not in c['eventId'] else None
            if nm and nm in by_name:
                targets.add(nm)
            for m in NAME_RX.finditer(c['subject']):
                for n2 in resolve_names(m, by_day):
                    if n2 in by_name:
                        targets.add(n2)
        if not targets and NAME_RX.search(c['subject']):
            trig = TRIGGER_RX.search(c['body'])
            if trig and trig.group(1) in by_event:
                a = by_event[trig.group(1)]
                if c['created'] and 0 <= c['created'] / 1000.0 - a['t'].timestamp() <= 30 * 86400:
                    targets.add(a.get('name') or a['id'])
        runs = set(re.findall(r'(\d{6})_(\d+)', c['subject'] + ' ' + c['body'][:1500]))
        for run, evn in runs:
            k = f'{run}_{evn}'
            if k in by_run and (RETRACT_RX.search(c['subject']) or by_run[k].get('name') is None):
                targets.add(by_run[k].get('name') or k)
                by_name.setdefault(by_run[k].get('name') or k, by_run[k])
        for tname in targets:
            a = by_name[tname]
            team, bands, kind = classify(c)
            hours = (c['created'] / 1000.0 - a['t'].timestamp()) / 3600.0 if c['created'] else None
            obs = None if team in NO_OBS_TIME_TEAMS or kind in ('alert', 'update', 'retract') else obs_hours(c['body'], a['t'], hours)
            cands = parse_candidates(c) if team != 'IceCube' and kind in ('cand', 'obs') else []
            a.setdefault('thread', []).append({'id': c['id'], 'h': hours, 'team': team, 'bands': bands, 'kind': kind,
                                               'subj': c['subject'].strip(), 'by': author(c['submitter']), 'obs': obs, 'cands': cands})
            if kind == 'retract':
                a['status'] = 'retracted' if re.search(r'retract', c['subject'], re.I) else 'background'


def build(args):
    t0 = time.time()
    cache = args.cache
    if cache:
        os.makedirs(cache, exist_ok=True)
    gb = gold_bronze_events(table_rows(args, cache))
    leg = {}
    if not args.no_legacy:
        for s, url in LEGACY_URLS.items():
            try:
                local = getattr(args, f'legacy_{s.lower()}')
                cached = os.path.join(cache, f'amon_{s.lower()}.html') if cache else None
                if not local and cached and os.path.exists(cached):
                    local = cached
                leg.update({k: v for k, v in legacy_events(parse_amon_table(get(url, cache, f'amon_{s.lower()}.html', local).decode('latin-1')), s).items() if k not in leg})
            except Exception as e:
                log(f'legacy {s} table failed: {e}')
    t1 = time.time()
    arch = get(ARCHIVE_URL, cache, 'circulars.json.tar.gz', args.archive)
    t2 = time.time()
    ncirc, top, circ = read_archive(arch)
    recent, top = (0, top) if args.no_recent else fetch_recent(top, circ)
    t3 = time.time()
    log(f'table {len(gb)} events, legacy {len(leg)}, {ncirc} circulars ({len(circ)} kept) + {recent} newer than the archive; fetch {t1 - t0:.1f}+{t2 - t1:.1f}s, parse and probe {t3 - t2:.1f}s')

    alerts = {}
    for k, e in gb.items():
        if e['t'] < GB_START:
            continue
        alerts[k] = {'id': k, 'name': None, 't': e['t'], 'stream': e['stream'], 'ra': e['ra'], 'dec': e['dec'],
                     'r90': e['e90'] / 60.0 if e['e90'] else None, 'p': e['p'] or None, 'E': e['E'] or None, 'far': e['far'],
                     'revs': e['revs'], 'src': 'notice', 'status': 'retracted' if e['zeroed'] else 'ok', 'n0': e['n0']}
    initial = [c for c in circ.values() if INITIAL_RX.search(c['subject']) and 'cascade' not in c['subject'].lower()
               and not re.search(r'duplicate submission', c['body'][:300], re.I)]
    initial.sort(key=lambda c: c['id'])
    pool = dict(alerts)
    pool.update({k: {'id': k, 'name': None, 't': v['t'], 'stream': v['stream'], 'ra': v['ra'], 'dec': v['dec'],
                     'r90': v['e90'] / 60.0 if v['e90'] else None, 'p': v['p'], 'E': None, 'far': None,
                     'revs': 1, 'src': 'notice', 'status': 'ok', 'n0': v['n0']} for k, v in leg.items() if k not in alerts})
    times = sorted((a['t'].timestamp(), k) for k, a in pool.items())
    tkeys = [x[0] for x in times]
    used = {}
    for c in initial:
        nm = norm_name(c['eventId']) or norm_name(c['subject'])
        if not nm:
            continue
        key = None
        for run, evn in re.findall(r'notices_amon(?:_g_b)?/(\d+)_(\d+)\.amon', c['body']):
            for k in (f'{run}_{evn}', f'{evn}_{run}'):
                if k in pool:
                    key = k
        if key is None:
            for evn, run in re.findall(r'(\d+)_(\d{6})\.amon', c['body']):
                if f'{run}_{evn}' in pool:
                    key = f'{run}_{evn}'
        yymmdd = nm[8:14]
        day = datetime.datetime(2000 + int(yymmdd[:2]), int(yymmdd[2:4]), int(yymmdd[4:6]), tzinfo=datetime.timezone.utc)
        if key is None:
            sod = parse_time_hint(c['body'])
            lo = bisect.bisect_left(tkeys, day.timestamp() - 1)
            hi = bisect.bisect_left(tkeys, day.timestamp() + 86400)
            cands = [times[j][1] for j in range(lo, hi)]
            if sod is not None:
                cands = [k for k in cands if abs(pool[k]['t'].timestamp() - day.timestamp() - sod) < 120]
            cands = [k for k in cands if pool[k]['name'] is None]
            if len(cands) == 1:
                key = cands[0]
            elif len(cands) > 1:
                pos = parse_position(c['body'])
                if pos:
                    key = min(cands, key=lambda k: ang_sep(pos['ra'], pos['dec'], pool[k]['ra'], pool[k]['dec']))
        pos = parse_position(c['body'])
        if key is not None and key in pool:
            a = pool[key]
            if a['name'] and a['name'] != nm:
                continue
            if nm in used and used[nm] != key:
                printed = nm
                nm = next(f'{nm[:-1]}{x}' for x in 'BCDEFGH' if f'{nm[:-1]}{x}' not in used)
                a['misnamed'] = [printed, c['id']]
            a['name'] = nm
            alerts[key] = a
        else:
            if nm in used:
                key = used[nm]
                a = alerts[key]
            else:
                if not pos:
                    continue
                sod = parse_time_hint(c['body'])
                t = day + datetime.timedelta(seconds=sod or 0)
                m = re.search(r'ICECUBE_Astrotrack_(GOLD|BRONZE)', c['body'], re.I)
                p = re.search(r'(?:signalness|astrophysical origin) (?:of|is)\s*([\d.]+)', c['body'])
                key = nm
                a = {'id': None, 'name': nm, 't': t, 'stream': m.group(1).upper() if m else 'OTHER', 'ra': pos['ra'], 'dec': pos['dec'],
                     'r90': None, 'p': None, 'E': None, 'far': None, 'revs': 0, 'src': 'circular', 'status': 'ok', 'timeApprox': sod is None}
                far = re.search(r'false alarm rate of ([\d.]+) events per year', c['body'])
                if far:
                    a['far'] = float(far.group(1))
                alerts[key] = a
        used[nm] = key
        if pos:
            a['circPos'] = pos
            a['circId'] = c['id']
    for c in sorted(circ.values(), key=lambda c: c['id']):
        nm = norm_name(c['eventId'])
        if nm in used and POSUPD_RX.search(c['subject']) and from_icecube(c):
            pos = parse_position(c['body'])
            a = alerts.get(used[nm])
            if pos and a is not None and c['id'] > a.get('circId', 0):
                a['circPos'] = pos
                a['circId'] = c['id']
                a['corrected'] = c['id']
    alerts = [a for a in alerts.values() if a['t'] >= GB_START or a.get('name')]
    link_circulars(alerts, circ)
    if args.maps:
        try:
            idx = fetch(MAPS_URL, timeout=30, tries=2).decode('latin-1')
            listing = dict(re.findall(MAP_LISTING_RX, idx))
            todo = [a for a in alerts if a.get('name') in listing]
            with concurrent.futures.ThreadPoolExecutor(6) as pool:
                for a, data in zip(todo, pool.map(lambda a: load_map(a['name'], listing[a['name']], cache), todo)):
                    if data:
                        a['map'] = moc_region(data)
        except Exception as e:
            log(f'maps skipped: {e}')
    for a in alerts:
        srcs = []
        if a.get('map'):
            m = a['map']
            srcs.append(('map', m['ra'], m['dec'], m['box']))
        cp = a.get('circPos')
        if cp:
            srcs.append(('circular', cp['ra'], cp['dec'], cp['box'] if cp['box'] and None not in cp['box'] else None))
        if a['src'] == 'notice' and a['ra'] is not None:
            srcs.append(('notice', a['ra'], a['dec'], None))
        if not srcs:
            continue
        a['posSrc'], a['ra'], a['dec'], a['box'] = srcs[0]
        if a['box'] is None:
            a['box'] = next((x[3] for x in srcs if x[3]), None)
        a['posAlt'] = [[x[0], round(x[1], 3), round(x[2], 3), round(ang_sep(x[1], x[2], a['ra'], a['dec']), 3)]
                       for x in srcs[1:] if ang_sep(x[1], x[2], a['ra'], a['dec']) > 0.05]
        if a['box']:
            a['r90'] = circularised(a['box'], a['dec'])
        elif a['r90'] is None and cp and cp.get('rad'):
            a['r90'] = cp['rad']
        a['thread'] = sorted(a.get('thread', []), key=lambda x: x['id'])
    alerts = [a for a in alerts if a['ra'] is not None]
    t4 = time.time()

    now = args.now or datetime.datetime.now(datetime.timezone.utc)
    for a in alerts:
        a['geo'] = through_earth(a['ra'], a['dec'], a['t'], a['E'])
        spread, straddle = entry_spread(a, a['geo'].get('entry'))
        if spread is not None:
            a['geo']['spread'] = spread
        if straddle:
            a['geo']['straddle'] = True
        revised = a.get('posSrc') in ('map', 'circular') and a['stream'] in ('GOLD', 'BRONZE')
        a['sys'] = True if revised and a['t'] >= NEW_RECO_FROM else None
        reach = max(1.5 * (a['r90'] or 1.0), (a['r90'] or 1.0) + 0.5)
        seen = set()
        a['cands'] = []
        for x in a['thread']:
            for name, cra, cdec in x.get('cands', []):
                key = name.replace(' ', '')
                if key not in seen and ang_sep(cra, cdec, a['ra'], a['dec']) <= reach:
                    seen.add(key)
                    a['cands'].append([name, round(cra, 4), round(cdec, 4), x['id']])
        follow = [x for x in a['thread'] if x['team'] != 'IceCube']
        teams = {x['team'] for x in follow}
        bands = set()
        for x in follow:
            bands.update(b for b in x['bands'] if b not in ('other',))
        a['nTeams'] = len(teams)
        a['nBands'] = len(bands)
        a['hasCand'] = any(x['kind'] == 'cand' for x in follow)
        k = KNOWN.get(a.get('name'))
        if k:
            a['assoc'] = dict(k, inside=in_box(k['ra'], k['dec'], a))
        a['ngc1068'] = in_box(NGC1068[0], NGC1068[1], a)
        area = None
        if a.get('map'):
            area = a['map']['area90']
        elif a['box']:
            area = math.pi / 4 * (a['box'][0] + a['box'][1]) * math.cos(math.radians(a['dec'])) * (a['box'][2] + a['box'][3])
        elif a['r90']:
            area = math.pi * a['r90'] ** 2
        a['area90'] = area
        age = (now - a['t']).total_seconds() / 86400.0
        comp = {
            'astro': 0.0 if a['p'] is None else max(0.0, min(1.0, (a['p'] - 0.1) / 0.6)),
            'energy': 0.0 if not a['E'] else max(0.0, min(1.0, (math.log10(a['E']) - 2.0) / 1.5)),
            'sharp': 0.0 if not area else max(0.0, min(1.0, 1 - math.log10(max(area, 0.1) / 0.3) / 2)),
            'relay': min(1.0, a['nTeams'] / 10.0) * 0.6 + min(1.0, a['nBands'] / 5.0) * 0.4,
            'cand': 1.0 if a['hasCand'] else 0.0,
            'assoc': {'evidence': 1.0, 'claimed': 0.7, 'coincidence': 0.4}.get(k['level'], 0.0) if k else 0.0,
        }
        w = {'astro': 1.0, 'energy': 0.7, 'sharp': 0.6, 'relay': 0.8, 'cand': 0.5, 'assoc': 1.0}
        v = sorted((w[x] * comp[x] for x in w), reverse=True)
        fresh = math.exp(-max(0.0, age) / 30.0)
        score = 100 * (v[0] + 0.5 * v[1] + 0.25 * v[2] + 0.3 * fresh) / 1.9
        if a['status'] != 'ok':
            score = 0.0
        a['comp'] = comp
        a['fresh'] = fresh
        a['score'] = score
        a['age'] = age
    alerts.sort(key=lambda a: a['t'])
    return alerts, {'circulars': ncirc, 'kept': len(circ), 'tableEvents': len(gb), 'legacyEvents': len(leg),
                    'timing': {'fetch_table': round(t1 - t0, 1), 'fetch_archive': round(t2 - t1, 1), 'parse_archive': round(t3 - t2, 1), 'maps': round(t4 - t3, 1)},
                    'lastTable': max(e['t'] for e in gb.values()).isoformat(), 'lastCircular': top}


def chips(a):
    out = []
    s = a['stream']
    if a['status'] != 'ok':
        out.append(['status', a['status'], 'Retracted by IceCube' if a['status'] == 'retracted' else 'IceCube later called this event likely background'])
    if a['p'] is not None and a['status'] != 'ok':
        out.append(['astro', round(a['p'], 2), f"IceCube's first estimate ({round(100 * a['p'])}% chance it came from space) no longer stands"])
    elif a['p'] is not None:
        out.append(['astro', round(a['p'], 2), f"{round(100 * a['p'])}% chance it came from space rather than from our atmosphere (IceCube's own estimate for this event)"])
    else:
        out.append(['astro', None, 'No astrophysical probability was published for this alert'])
    g = a['geo']
    if g['up']:
        layer = 'through the inner core' if g['rmin'] < 1221.5 else 'through the outer core' if g['rmin'] < 3480 else 'down into the mantle' if g['rmin'] < 6346.6 else 'skimming the crust'
        out.append(['earth', round(g['L']), f"Crossed {round(g['L']):,} km of the Earth, {layer}, before reaching the South Pole"])
    else:
        out.append(['above', round(g['L'], 1), f"Came from above, through about {g['L']:.0f} km of ice"])
    if g['up'] and g.get('T') is not None and g['T'] < 0.9:
        out.append(['absorb', round(1 - g['T'], 2), f"At this energy the Earth stops about {round(100 * (1 - g['T']))}% of neutrinos along this path (model)"])
    if a['E']:
        out.append(['energy', round(a['E']), f"About {fmt_energy(a['E'])} if it is astrophysical (model estimate)"])
    if a['nTeams']:
        out.append(['relay', [a['nTeams'], a['nBands']], f"{plural(a['nTeams'], 'team')} followed up in GCN Circulars, in {plural(a['nBands'], 'band')}"])
    if a['hasCand']:
        out.append(['cand', 1, 'A follow-up team reported a candidate counterpart (a lead, not a confirmed source)'])
    if a.get('assoc'):
        k = a['assoc']
        out.append(['assoc', k['level'], f"{k['src']}, {k['short']}: {k['say']}", k['url'], k['ref']])
    if a['ngc1068']:
        out.append(['ngc1068', 1, 'NGC 1068 lies in this error region; the NGC 1068 neutrino excess comes from years of lower-energy events, not from alerts'])
    if a['area90'] is not None:
        size = 'smaller than the full Moon' if a['area90'] < 0.3 else f"the size of {plural(round(a['area90'] / 0.2), 'full Moon')}"
        out.append(['sharp', round(a['area90'], 2), f"90% region about {a['area90']:.1f} square degrees, {size}"])
    return out


def plural(n, word):
    return f'{n} {word}' if n == 1 else f'{n} {word}s'


def fmt_energy(E):
    return f'{E / 1000:.1f} PeV' if E >= 1000 else f'{E:.0f} TeV'


def compact_geo(g):
    out = {'alt': round(g['alt'], 1), 'up': g['up'], 'L': round(g['L']) if g['up'] else round(g['L'], 1)}
    if g.get('T') is not None:
        out['T'] = round(g['T'], 2)
    if g.get('rmin') is not None:
        out['rmin'] = int(g['rmin'])
    for k in ('entry', 'sub'):
        if g.get(k) is not None:
            out[k] = [round(g[k][0], 1), round(g[k][1], 1)]
    for k in ('spread', 'straddle'):
        if g.get(k) is not None:
            out[k] = g[k]
    return out


def alert_key(a):
    return a.get('name') or a['id']


def to_json(alerts, meta, n_front, now, threads_name):
    teams = sorted({x['team'] for a in alerts for x in a['thread']})
    tix = {t: i for i, t in enumerate(teams)}
    rows = []
    order = sorted(range(len(alerts)), key=lambda i: -alerts[i]['score'])
    recent = [i for i in range(len(alerts)) if alerts[i]['age'] <= 30 and alerts[i]['status'] == 'ok']
    front = list(dict.fromkeys(recent + order))[:max(n_front, len(recent))]
    eager = set(front) | {i for i in range(len(alerts)) if alerts[i]['age'] <= 30}
    th_all = {}
    moc_rest = {}
    why_text = {}
    details = {}
    built = now.strftime('%Y-%m-%dT%H:%M:%SZ')
    for i, a in enumerate(alerts):
        key = alert_key(a)
        th = []
        late = 0
        for x in a['thread']:
            if x['h'] is not None and x['h'] > THREAD_DAYS * 24 and x['kind'] not in ('retract', 'update'):
                late += 1
                continue
            mask = sum(1 << BANDS.index(b) for b in x['bands'])
            day = a['t'].strftime('%y%m%d')
            subj = NAME_RX.sub(lambda m: '~' if m.group(1) == day else m.group(0), re.sub(r'\s+', ' ', x['subj']).strip())[:140]
            th.append([x['id'], None if x['h'] is None else round(x['h'], 1), mask, KINDS.index(x['kind']), tix[x['team']], subj, x.get('obs')])
        th_all[key] = th
        g = a['geo']
        why = chips(a)
        n0 = a.get('n0')
        rec = {
            'n': a.get('name'), 'id': a['id'], 't': (a['t'] + datetime.timedelta(milliseconds=500)).strftime('%Y-%m-%dT%H:%M:%SZ'),
            's': {'GOLD': 'G', 'BRONZE': 'B', 'EHE': 'EHE', 'HESE': 'HESE'}.get(a['stream'], 'X'),
            'ra': round(a['ra'], 3), 'dec': round(a['dec'], 3),
            'box': [round(x, 2) for x in a['box']] if a['box'] else None,
            'r90': round(a['r90'], 3) if a['r90'] else None,
            'sys': a['sys'],
            'p': round(a['p'], 3) if a['p'] is not None else None,
            'E': round(a['E']) if a['E'] else None,
            'far': round(a['far'], 3) if a['far'] is not None else None,
            'st': a['status'], 'src': a['src'], 'pos': a.get('posSrc'),
            'geo': compact_geo(g),
            'nTh': len(th),
            'late': late,
            'score': round(a['score']),
            'why': [c[0] for c in why],
        }
        if a['nTeams']:
            rec['relay'] = [a['nTeams'], a['nBands']]
        if a.get('assoc'):
            k = a['assoc']
            rec['assoc'] = {'src': k['src'], 'level': k['level'], 'short': k['short'], 'url': k['url'], 'ref': k['ref'], 'inside': k['inside']}
        why_text[key] = [c[2] for c in why]
        detail = {}
        if n0 and n0[0] is not None and n0[2] is not None:
            detail['n0'] = [round(n0[0], 3), round(n0[1], 3), round(n0[2] / 60, 3), 1 if any(abs(n0[2] - v) < 0.006 for v in PLACEHOLDER_E90) else 0]
        if a.get('cands'):
            detail['cands'] = a['cands']
        if a.get('posAlt'):
            detail['posAlt'] = a['posAlt']
        if a.get('corrected'):
            detail['fix'] = a['corrected']
        if a.get('misnamed'):
            detail['misnamed'] = a['misnamed']
        if i in eager:
            rec.update(detail)
        elif detail:
            details[key] = detail
        if a.get('map'):
            rec['mocArea'] = a['map']['area90']
            if a['map'].get('box50'):
                rec['box50'] = [round(x, 2) for x in a['map']['box50']]
            if i in eager:
                rec['moc'] = a['map']['pa_r']
            else:
                moc_rest[key] = a['map']['pa_r']
        rows.append(rec)
    main = {
        'v': SCHEMA_VERSION, 'built': built,
        'source': {
            'alerts': TABLE_URL, 'legacy': list(LEGACY_URLS.values()), 'circulars': ARCHIVE_URL, 'maps': MAPS_URL,
            'lastTableRow': meta['lastTable'], 'lastCircular': meta['lastCircular'],
            'circularOnly': [x['name'] for x in alerts if x['src'] == 'circular'],
            'tableLagging': any(x['src'] == 'circular' and x['age'] <= 14 for x in alerts),
        },
        'credit': CREDIT,
        'threads': threads_name,
        'front': front,
        'alerts': rows,
    }
    threads = {
        'v': SCHEMA_VERSION, 'built': built,
        'bands': BANDS, 'kinds': KINDS, 'teams': teams,
        'thread': ['circularId', 'hoursAfter', 'bandMask', 'kind', 'team', 'subject', 'obsHours'],
        'th': th_all,
        'whyText': why_text,
        'moc': moc_rest,
        'detail': details,
    }
    return main, threads


def write_json(path, doc):
    body = json.dumps(doc, separators=(',', ':'), ensure_ascii=False)
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        f.write(body)
    os.replace(tmp, path)
    return body


def main():
    ap = argparse.ArgumentParser(description='Build the IceCube neutrino alert layer from keyless GCN sources.')
    ap.add_argument('--out', default='out/neutrinos.json')
    ap.add_argument('--threads')
    ap.add_argument('--cache', default=None)
    ap.add_argument('--table')
    ap.add_argument('--legacy-ehe')
    ap.add_argument('--legacy-hese')
    ap.add_argument('--archive')
    ap.add_argument('--no-legacy', action='store_true')
    ap.add_argument('--no-maps', action='store_true')
    ap.add_argument('--no-recent', action='store_true')
    ap.add_argument('--front', type=int, default=30)
    ap.add_argument('--now')
    ap.add_argument('--report', action='store_true')
    args = ap.parse_args()
    args.maps = not args.no_maps
    args.now = datetime.datetime.fromisoformat(args.now).replace(tzinfo=datetime.timezone.utc) if args.now else None
    t0 = time.time()
    alerts, meta = build(args)
    now = args.now or datetime.datetime.now(datetime.timezone.utc)
    threads_path = args.threads or os.path.join(os.path.dirname(os.path.abspath(args.out)), THREADS_FILE)
    main_doc, threads_doc = to_json(alerts, meta, args.front, now, os.path.basename(threads_path))
    body = write_json(args.out, main_doc)
    tbody = write_json(threads_path, threads_doc)
    gz = len(gzip.compress(body.encode('utf-8'), 9))
    tgz = len(gzip.compress(tbody.encode('utf-8'), 9))
    st = {}
    for a in alerts:
        st[(a['stream'], a['status'])] = st.get((a['stream'], a['status']), 0) + 1
    log(f"neutrinos: {len(alerts)} alerts {sorted(st.items())}, {sum(len(a['thread']) for a in alerts)} circulars linked, "
        f"main {len(body)} bytes ({gz} gzip), threads {len(tbody)} bytes ({tgz} gzip), {time.time() - t0:.1f}s, timing {meta['timing']}")
    if args.report:
        report(alerts, meta)


def report(alerts, meta):
    for a in alerts:
        g = a['geo']
        log(f"{a.get('name') or '-':16} {a['id'] or '-':16} {a['t']:%Y-%m-%d %H:%M} {a['stream']:6} {a['status']:10} ra {a['ra']:7.2f} dec {a['dec']:6.2f} "
            f"r90 {a['r90'] or 0:5.2f} box {a['box']} p {a['p']} E {a['E']} up {g['up']} alt {g['alt']} L {g['L']} T {g.get('T')} "
            f"th {len(a['thread'])} teams {a['nTeams']} bands {a['nBands']} dpos {a.get('dpos', 0):.3f} score {a['score']:.0f}")


if __name__ == '__main__':
    main()
