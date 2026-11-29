import struct

import numpy as np

TYPES = {1: 'i1', 2: 'S1', 3: 'i2', 4: 'i4', 5: 'f4', 6: 'f8', 7: 'u1', 8: 'u2', 9: 'u4', 10: 'i8', 11: 'u8'}
DIMENSION, VARIABLE, ATTRIBUTE = 10, 11, 12


class Unsupported(ValueError):
    pass


def is_classic(blob):
    return blob[:3] == b'CDF' and blob[3:4] in (b'\x01', b'\x02', b'\x05')


class Reader:
    def __init__(self, blob, version):
        self.b, self.pos = blob, 4
        self.big = version == 5
        self.offset64 = version in (2, 5)

    def take(self, n):
        out = self.b[self.pos:self.pos + n]
        if len(out) < n:
            raise Unsupported('truncated netCDF header')
        self.pos += n
        return out

    def count(self):
        return struct.unpack('>q' if self.big else '>i', self.take(8 if self.big else 4))[0]

    def int32(self):
        return struct.unpack('>i', self.take(4))[0]

    def offset(self):
        return struct.unpack('>q' if self.offset64 else '>i', self.take(8 if self.offset64 else 4))[0]

    def name(self):
        n = self.count()
        raw = self.take(n)
        self.take(-n % 4)
        return raw.decode('utf-8', 'replace')

    def tagged(self, tag):
        kind, n = self.int32(), self.count()
        if kind == 0 and n == 0:
            return 0
        if kind != tag:
            raise Unsupported(f'netCDF header: expected tag {tag}, found {kind}')
        return n

    def values(self, nc_type, n):
        dt = np.dtype('>' + TYPES[nc_type]) if nc_type != 2 else np.dtype('S1')
        raw = self.take(n * dt.itemsize)
        self.take(-(n * dt.itemsize) % 4)
        if nc_type == 2:
            return raw.rstrip(b'\x00')
        return np.frombuffer(raw, dt).copy()

    def attrs(self):
        out = {}
        for _ in range(self.tagged(ATTRIBUTE)):
            key = self.name()
            nc_type = self.int32()
            if nc_type not in TYPES:
                raise Unsupported(f'netCDF attribute type {nc_type}')
            out[key] = self.values(nc_type, self.count())
        return out


class Variable:
    def __init__(self, file, name, dims, attrs, nc_type, begin, record):
        self.file, self.name, self.dims, self.attrs = file, name, dims, attrs
        self.dtype = np.dtype('>' + TYPES[nc_type]) if nc_type != 2 else np.dtype('S1')
        self.begin, self.record = begin, record

    @property
    def shape(self):
        return tuple(self.file.numrecs if (i == 0 and self.record) else self.file.dims[d][1] for i, d in enumerate(self.dims))

    def read(self):
        shape = self.shape
        if not self.record:
            n = int(np.prod(shape)) if shape else 1
            a = np.frombuffer(self.file.blob, self.dtype, count=n, offset=self.begin)
            return a.reshape(shape)
        per = int(np.prod(shape[1:])) if len(shape) > 1 else 1
        rows = [np.frombuffer(self.file.blob, self.dtype, count=per, offset=self.begin + r * self.file.recsize) for r in range(shape[0])]
        return (np.concatenate(rows) if rows else np.zeros(0, self.dtype)).reshape(shape)

    def __getitem__(self, idx):
        a = self.read()
        return a if idx == () else a[idx]


class File:
    def __init__(self, blob):
        if not is_classic(blob):
            raise Unsupported('not a netCDF classic file')
        self.blob = blob
        r = Reader(blob, blob[3])
        self.numrecs = r.count()
        self.dims = [(r.name(), r.count()) for _ in range(r.tagged(DIMENSION))]
        self.attrs = r.attrs()
        self.vars = {}
        rec_sizes = []
        for _ in range(r.tagged(VARIABLE)):
            name = r.name()
            dims = [r.count() for _ in range(r.count())]
            attrs = r.attrs()
            nc_type = r.int32()
            if nc_type not in TYPES:
                raise Unsupported(f'netCDF variable type {nc_type}')
            vsize = r.count()
            begin = r.offset()
            record = bool(dims) and self.dims[dims[0]][1] == 0
            self.vars[name] = Variable(self, name, dims, attrs, nc_type, begin, record)
            if record:
                rec_sizes.append((vsize, self.vars[name]))
        if len(rec_sizes) == 1:
            v = rec_sizes[0][1]
            self.recsize = int(np.prod(v.shape[1:])) * v.dtype.itemsize if len(v.shape) > 1 else v.dtype.itemsize
        else:
            self.recsize = sum(s for s, _ in rec_sizes)

    def keys(self):
        return self.vars.keys()

    def __getitem__(self, name):
        return self.vars[name]

    def __contains__(self, name):
        return name in self.vars

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False
