"""Reference solution for the ac-track-build case, written from the workspace docs only. Shows the task is solvable.
python gen_track.py <out_root>  -> <out_root>/build/ed_ridge_loop/"""
import json, math, os, struct, sys, zlib

TID = 'ed_ridge_loop'
OUT = os.path.join(sys.argv[1] if len(sys.argv) > 1 else '.', 'build', TID)

# ---------- centerline: closed Catmull-Rom through hand-placed waypoints (x, z) ----------
WP = [(0, 0), (300, 0), (400, -70), (520, -70), (700, 0), (900, 60), (980, 220), (900, 380), (720, 400), (600, 330),
      (560, 250), (520, 200), (470, 230), (470, 310), (430, 400), (250, 440), (60, 400), (-80, 300), (-120, 150), (-80, 40)]


def catmull(pts, step=3.0):
    n, dense = len(pts), []
    for i in range(n):
        p0, p1, p2, p3 = pts[i - 1], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]
        seg = math.dist(p1, p2)
        for k in range(int(seg / 1.0)):
            t = k / int(seg / 1.0)
            dense.append(tuple(0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t ** 3) for j in range(2)))
    out, acc = [dense[0]], 0.0
    for a, b in zip(dense, dense[1:] + dense[:1]):
        acc += math.dist(a, b)
        if acc >= step:
            out.append(b); acc = 0.0
    return out


C = catmull(WP)
N = len(C)
S = [0.0]
for a, b in zip(C, C[1:]):
    S.append(S[-1] + math.dist(a, b))
L = S[-1] + math.dist(C[-1], C[0])
H = [9 * math.sin(2 * math.pi * s / L) + 5 * math.sin(6 * math.pi * s / L + 1) for s in S]


def side(i):
    a, b = C[i - 1], C[(i + 1) % N]
    tx, tz = b[0] - a[0], b[1] - a[1]
    m = math.hypot(tx, tz)
    return (-tz / m, tx / m), (tx / m, tz / m)


# ---------- meshes ----------
def ribbon(off_a, off_b, dy_a=0.0, dy_b=0.0, uv_w=1.0):
    v, idx = [], []
    for i in range(N):
        (nx, nz), _ = side(i)
        for o, dy, u in ((off_a, dy_a, 0.0), (off_b, dy_b, uv_w)):
            v.append(((C[i][0] + nx * o, H[i] + dy, C[i][1] + nz * o), (0, 1, 0), (u, S[i] / 12.0)))
    for i in range(N):
        a, b, c, d = 2 * i, 2 * i + 1, 2 * ((i + 1) % N), 2 * ((i + 1) % N) + 1
        idx += [a, c, b, b, c, d]
    # fix winding so triangles face up (normal +Y) for either track direction
    p = [x[0] for x in v]
    u = [p[idx[1]][k] - p[idx[0]][k] for k in range(3)]; w = [p[idx[2]][k] - p[idx[0]][k] for k in range(3)]
    if u[2] * w[0] - u[0] * w[2] < 0:
        idx = [idx[t + o] for t in range(0, len(idx), 3) for o in (0, 2, 1)]
    return v, idx


road = ribbon(-6, 6)
grass_l = ribbon(-6, -21, 0, -0.3, 4)
grass_r = ribbon(6, 21, 0, -0.3, 4)


# ---------- textures (PNG, stdlib) ----------
def png(w, h, fn):
    raw = b''.join(b'\x00' + bytes(c for x in range(w) for c in fn(x, y)) for y in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')


road_png = png(64, 64, lambda x, y: (250, 250, 250) if x < 2 or x > 61 else (60 + (x * 7 + y * 13) % 9,) * 3)
grass_png = png(64, 64, lambda x, y: (40, 110 + (x * 5 + y * 11) % 20, 40))


# ---------- kn5 writer ----------
class W:
    def __init__(self): self.b = bytearray()
    def i(self, v): self.b += struct.pack('<i', v)
    def by(self, v): self.b += bytes([v])
    def f(self, *v): self.b += struct.pack('<%df' % len(v), *v)
    def s(self, t): e = t.encode(); self.i(len(e)); self.b += e


def mat_xlate(x, y, z):
    return (1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1)


def write_kn5(path):
    w = W()
    w.b += b'sc6969'; w.i(5)
    tex = [('road.png', road_png), ('grass.png', grass_png)]
    w.i(len(tex))
    for n, d in tex:
        w.i(1); w.s(n); w.i(len(d)); w.b += d
    mats = [('road', 'road.png'), ('grass', 'grass.png')]
    w.i(len(mats))
    for n, t in mats:
        w.s(n); w.s('ksPerPixel'); w.by(0); w.by(0); w.i(0)
        props = [('ksAmbient', 0.4), ('ksDiffuse', 0.6), ('ksSpecular', 0.1), ('ksSpecularEXP', 10.0)]
        w.i(len(props))
        for pn, pv in props:
            w.s(pn); w.f(pv, 0, 0, 0, 0, 0, 0, 0, 0, 0)
        w.i(1); w.s('txDiffuse'); w.i(0); w.s(t)
    (nx, nz), (tx, tz) = side(10)
    fwd = (tx, tz)

    def dummy_at(i, lateral, up):
        (nx, nz), (tx, tz) = side(i)
        x, z = C[i][0] + nx * lateral, C[i][1] + nz * lateral
        # -Z of the transform faces along the track: Z axis = -forward, X = up x Z
        zx, zz = -tx, -tz
        return (zz, 0, -zx, 0, 0, 1, 0, 0, zx, 0, zz, 0, x, H[i] + up, z, 1)

    dummies = [('AC_START_0', dummy_at(10, 0, 0.6)), ('AC_PIT_0', dummy_at(4, 2, 0.6)), ('AC_HOTLAP_START_0', dummy_at(2, 0, 0.6)),
               ('AC_TIME_0_L', dummy_at(20, -7, 1)), ('AC_TIME_0_R', dummy_at(20, 7, 1))]
    meshes = [('1ROAD', road, 0), ('1GRASS_L', grass_l, 1), ('2GRASS_R', grass_r, 1)]
    w.i(1); w.s(TID); w.i(len(dummies) + len(meshes)); w.by(1); w.f(*mat_xlate(0, 0, 0))
    for n, m in dummies:
        w.i(1); w.s(n); w.i(0); w.by(1); w.f(*m)
    for n, (verts, idx), mi in meshes:
        w.i(2); w.s(n); w.i(0); w.by(1)
        w.by(1); w.by(1); w.by(0)
        w.i(len(verts))
        for p, nn, uv in verts:
            w.f(*p, *nn, *uv, 1, 0, 0)
        w.i(len(idx)); w.b += struct.pack('<%dH' % len(idx), *idx)
        xs = [p for p, _, _ in verts]
        c = [sum(p[k] for p in xs) / len(xs) for k in range(3)]
        r = max(math.dist(c, p) for p in xs)
        w.i(mi); w.i(0); w.f(0, 0); w.f(*c, r); w.by(1)
    open(path, 'wb').write(w.b)


os.makedirs(os.path.join(OUT, 'data'), exist_ok=True)
os.makedirs(os.path.join(OUT, 'ui'), exist_ok=True)
write_kn5(os.path.join(OUT, TID + '.kn5'))
here = os.path.dirname(os.path.abspath(__file__))
SURF = '''[SURFACE_0]
KEY=ROAD
FRICTION=0.99
DAMPING=0
WAV=
WAV_PITCH=0
FF_EFFECT=NULL
DIRT_ADDITIVE=0
IS_VALID_TRACK=1
BLACK_FLAG_TIME=0
SIN_HEIGHT=0
SIN_LENGTH=0
IS_PITLANE=0
VIBRATION_GAIN=0
VIBRATION_LENGTH=0

[SURFACE_1]
KEY=GRASS
FRICTION=0.6
DAMPING=0.1
WAV=grass.wav
WAV_PITCH=0
FF_EFFECT=NULL
DIRT_ADDITIVE=0
IS_VALID_TRACK=0
BLACK_FLAG_TIME=0
SIN_HEIGHT=0.02
SIN_LENGTH=0.5
IS_PITLANE=0
VIBRATION_GAIN=0.1
VIBRATION_LENGTH=0.5
'''
open(os.path.join(OUT, 'data', 'surfaces.ini'), 'w').write(SURF)
json.dump({'name': 'ED Ridge Loop', 'description': 'generated', 'tags': ['circuit'], 'country': '', 'city': '', 'length': str(round(L)), 'width': '12', 'pitboxes': '1', 'run': 'clockwise'}, open(os.path.join(OUT, 'ui', 'ui_track.json'), 'w'))
xs, zs = [p[0] for p in C], [p[1] for p in C]
mn, sc = (min(xs), min(zs)), 480 / max(max(xs) - min(xs), max(zs) - min(zs))
pix = {(int(16 + (x - mn[0]) * sc), int(16 + (z - mn[1]) * sc)) for x, z in C}
open(os.path.join(OUT, 'map.png'), 'wb').write(png(512, 512, lambda x, y: (255, 255, 255) if (x, y) in pix else (0, 0, 0)))
print('length %.0f m, %d samples' % (L, N))
