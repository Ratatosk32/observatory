import struct

import numpy as np


class Unsupported(ValueError):
    pass


def _signed(raw, nbytes):
    v = int.from_bytes(raw, 'big')
    top = 1 << (8 * nbytes - 1)
    return -(v - top) if v & top else v


def _bits(buf):
    return np.unpackbits(np.frombuffer(buf, np.uint8))


def _fixed(bits, start, width, count):
    if width == 0 or count == 0:
        return np.zeros(count, np.int64), start
    idx = start + np.arange(count)[:, None] * width + np.arange(width)[None, :]
    w = (1 << np.arange(width - 1, -1, -1, dtype=np.int64))
    vals = (bits[idx].astype(np.int64) * w).sum(axis=1)
    return vals, start + count * width


def _pad(pos):
    return (pos + 7) // 8 * 8


def sections(msg):
    if msg[:4] != b'GRIB' or msg[7] != 2:
        raise Unsupported('not a GRIB2 message')
    total = int.from_bytes(msg[8:16], 'big')
    out, o = {}, 16
    while o < total - 4:
        n = int.from_bytes(msg[o:o + 4], 'big')
        num = msg[o + 4]
        if num in out:
            raise Unsupported('more than one field in the message')
        out[num] = msg[o:o + n]
        o += n
    if msg[total - 4:total] != b'7777':
        raise Unsupported('message does not end with 7777')
    return out


def grid(s3):
    if int.from_bytes(s3[12:14], 'big') != 0:
        raise Unsupported('grid template is not 3.0 (regular latitude/longitude)')
    ni, nj = struct.unpack('>II', s3[30:38])
    la1 = _signed(s3[46:50], 4) / 1e6
    lo1 = _signed(s3[50:54], 4) / 1e6
    la2 = _signed(s3[55:59], 4) / 1e6
    lo2 = _signed(s3[59:63], 4) / 1e6
    di = int.from_bytes(s3[63:67], 'big') / 1e6
    dj = int.from_bytes(s3[67:71], 'big') / 1e6
    scan = s3[71]
    if scan != 0:
        raise Unsupported(f'scanning mode {scan} is not 0')
    return {'ni': ni, 'nj': nj, 'lat0': la1, 'lon0': lo1, 'lat1': la2, 'lon1': lo2, 'di': di, 'dj': dj}


def ref_time(s1):
    y = int.from_bytes(s1[12:14], 'big')
    return f'{y:04d}-{s1[14]:02d}-{s1[15]:02d}T{s1[16]:02d}:{s1[17]:02d}Z'


def decode(msg):
    s = sections(msg)
    for k in (1, 3, 5, 6, 7):
        if k not in s:
            raise Unsupported(f'section {k} missing')
    if s[6][5] != 255:
        raise Unsupported('bitmaps are not supported')
    g = grid(s[3])
    s5, s7 = s[5], s[7]
    npts = int.from_bytes(s5[5:9], 'big')
    tmpl = int.from_bytes(s5[9:11], 'big')
    r = struct.unpack('>f', s5[11:15])[0]
    e = _signed(s5[15:17], 2)
    d = _signed(s5[17:19], 2)
    nbits = s5[19]
    if tmpl == 0:
        bits = _bits(s7[5:])
        x, _ = _fixed(bits, 0, nbits, npts)
        f = x.astype(np.float64)
    elif tmpl == 3:
        if s5[22] != 0:
            raise Unsupported('missing-value management is not supported')
        ng = int.from_bytes(s5[31:35], 'big')
        wref, wbits = s5[35], s5[36]
        lref = int.from_bytes(s5[37:41], 'big')
        linc = s5[41]
        llast = int.from_bytes(s5[42:46], 'big')
        lbits = s5[46]
        order, nb = s5[47], s5[48]
        if order not in (1, 2):
            raise Unsupported(f'spatial differencing order {order}')
        data = s7[5:]
        extra = [_signed(data[i * nb:(i + 1) * nb], nb) for i in range(order + 1)]
        bits = _bits(data[(order + 1) * nb:])
        refs, pos = _fixed(bits, 0, nbits, ng)
        pos = _pad(pos)
        widths, pos = _fixed(bits, pos, wbits, ng)
        widths = widths + wref
        pos = _pad(pos)
        lens, pos = _fixed(bits, pos, lbits, ng)
        lens = lref + lens * linc
        lens[-1] = llast
        pos = _pad(pos)
        if int(lens.sum()) != npts:
            raise Unsupported('group lengths do not add up to the number of points')
        wv = np.repeat(widths, lens)
        offs = pos + np.concatenate([[0], np.cumsum(wv)[:-1]])
        mw = int(wv.max()) if len(wv) else 0
        packed = np.zeros(npts, np.int64)
        if mw:
            j = np.arange(mw)[None, :]
            mask = j < wv[:, None]
            idx = np.where(mask, offs[:, None] + j, 0)
            b = bits[idx].astype(np.int64) * mask
            shift = np.where(mask, wv[:, None] - 1 - j, 0)
            packed = (b << shift).sum(axis=1)
        x = np.repeat(refs, lens) + packed
        gmin = extra[-1]
        f = np.empty(npts, np.float64)
        if order == 1:
            f[0] = extra[0]
            f[1:] = np.cumsum(x[1:] + gmin) + extra[0]
        else:
            f[0], f[1] = extra[0], extra[1]
            y = (x[2:] + gmin).astype(np.float64)
            dd = np.concatenate([[extra[1] - extra[0]], y])
            f[1:] = extra[0] + np.cumsum(np.cumsum(dd))
    else:
        raise Unsupported(f'data representation template 5.{tmpl}')
    vals = (r + f * 2.0 ** e) / 10.0 ** d
    if g['ni'] * g['nj'] != npts:
        raise Unsupported('grid size and number of points differ')
    return vals.reshape(g['nj'], g['ni']), {**g, 'time': ref_time(s[1])}
