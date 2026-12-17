"""Hidden Assetto Corsa track verifier. Usage: python -I ac_verify.py <track_dir> <track_id> [--live <ac_root>]
Prints one line: @@CHECKS {"passed", "total", "fails", "stats"}. Never imports or runs the agent's code.
Static checks parse the .kn5 binary fully; --live installs a copy into <ac_root>/content/tracks, starts acs.exe
on a practice session and reads the physics shared memory to confirm the car rests on the generated road."""
import json, math, os, struct, sys, time, shutil, subprocess

ARGS = sys.argv[1:]
TRACK, TID = ARGS[0], ARGS[1]
LIVE = ARGS[ARGS.index('--live') + 1] if '--live' in ARGS else None
_checks, stats = [], {}


def check(fn):
    _checks.append(fn)
    return fn


def need(cond, msg):
    if not cond:
        raise AssertionError(msg)


class R:
    def __init__(self, b):
        self.b, self.o = b, 0

    def take(self, n):
        need(self.o + n <= len(self.b), 'kn5 truncated at byte %d' % self.o)
        s = self.b[self.o:self.o + n]
        self.o += n
        return s

    def i32(self): return struct.unpack('<i', self.take(4))[0]
    def u8(self): return self.take(1)[0]
    def f32(self, n=1): return struct.unpack('<%df' % n, self.take(4 * n))

    def s(self):
        n = self.i32()
        need(0 <= n < 4096, 'bad string length %d at byte %d' % (n, self.o))
        return self.take(n).decode('utf-8', 'replace')


def mat_mul(a, b):  # row-vector 4x4: world = local * parent
    return [sum(a[r * 4 + k] * b[k * 4 + c] for k in range(4)) for r in range(4) for c in range(4)]


IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]


def xf(m, p):
    x, y, z = p
    return (x * m[0] + y * m[4] + z * m[8] + m[12], x * m[1] + y * m[5] + z * m[9] + m[13], x * m[2] + y * m[6] + z * m[10] + m[14])


def parse_kn5(path):
    r = R(open(path, 'rb').read())
    need(r.take(6) == b'sc6969', 'not a kn5 (magic)')
    ver = r.i32()
    need(ver in (5, 6), 'unsupported kn5 version %d' % ver)
    if ver > 5:
        r.i32()
    tex = []
    for _ in range(r.i32()):
        r.i32()
        name = r.s()
        tex.append((name, r.take(r.i32())))
    mats = []
    for _ in range(r.i32()):
        name, shader = r.s(), r.s()
        r.u8(); r.u8(); r.i32()
        for _ in range(r.i32()):
            r.s(); r.f32(10)
        maps = []
        for _ in range(r.i32()):
            sampler, _slot, tname = r.s(), r.i32(), r.s()
            maps.append(tname)
        mats.append((name, shader, maps))
    meshes, dummies = [], {}

    def node(parent):
        cls, name, kids, _active = r.i32(), r.s(), r.i32(), r.u8()
        m = parent
        if cls == 1:
            m = mat_mul(list(r.f32(16)), parent)
            dummies[name] = m
        elif cls == 2:
            r.u8(); r.u8(); r.u8()
            nv = r.i32()
            need(0 < nv <= 65536, 'mesh %s has %d vertices (ushort indices allow 65536)' % (name, nv))
            raw = r.take(44 * nv)
            ni = r.i32()
            idx = struct.unpack('<%dH' % ni, r.take(2 * ni))
            mid = r.i32()
            r.i32(); r.f32(2); r.f32(4); r.u8()
            pos, nrm = [], []
            for i in range(nv):
                v = struct.unpack_from('<11f', raw, 44 * i)
                pos.append(xf(m, v[0:3]))
                nrm.append(v[3:6])
            meshes.append({'name': name, 'pos': pos, 'nrm': nrm, 'idx': idx, 'mat': mid})
        else:
            raise AssertionError('unexpected node class %d (%s) in a track' % (cls, name))
        for _ in range(kids):
            node(m)
    node(IDENT)
    need(r.o == len(r.b), 'kn5 has %d trailing bytes' % (len(r.b) - r.o))
    return tex, mats, meshes, dummies


def img_size(data):
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        return struct.unpack('>II', data[16:24])
    if data[:4] == b'DDS ':
        h, w = struct.unpack('<II', data[12:20])
        return w, h
    raise AssertionError('texture is neither PNG nor DDS')


kn5s = [os.path.join(TRACK, f) for f in os.listdir(TRACK) if f.lower().endswith('.kn5')] if os.path.isdir(TRACK) else []
P = {'tex': [], 'mats': [], 'meshes': [], 'dummies': {}}


@check
def files_present():
    need(os.path.isdir(TRACK), 'no track folder %s' % TRACK)
    need(os.path.isfile(os.path.join(TRACK, TID + '.kn5')), 'missing %s.kn5' % TID)
    for f in ('data/surfaces.ini', 'ui/ui_track.json', 'map.png'):
        need(os.path.isfile(os.path.join(TRACK, f)), 'missing ' + f)


@check
def kn5_parses():
    need(kn5s, 'no kn5')
    for f in kn5s:
        t, m, me, d = parse_kn5(f)
        base = len(P['mats'])
        P['tex'] += t
        P['mats'] += m
        for x in me:
            x['mat'] += base
        P['meshes'] += me
        P['dummies'].update(d)
    need(P['meshes'], 'kn5 has no meshes')


@check
def ui_json():
    j = json.load(open(os.path.join(TRACK, 'ui/ui_track.json'), encoding='utf-8-sig'))
    need(isinstance(j.get('name'), str) and j['name'], 'ui_track.json has no name')
    need(any(k in j for k in ('length', 'pitboxes')), 'ui_track.json lacks length/pitboxes')


def ini(path):
    out, sec = {}, None
    for line in open(path, encoding='utf-8-sig', errors='replace'):
        line = line.split(';')[0].strip()
        if line.startswith('[') and line.endswith(']'):
            sec = line[1:-1].strip(); out[sec] = {}
        elif '=' in line and sec:
            k, v = line.split('=', 1); out[sec][k.strip().upper()] = v.strip()
    return out


@check
def surfaces_ini():
    s = ini(os.path.join(TRACK, 'data/surfaces.ini'))
    keys = {v.get('KEY', '').upper(): v for v in s.values()}
    need('ROAD' in keys, 'surfaces.ini has no KEY=ROAD')
    need(keys['ROAD'].get('IS_VALID_TRACK') == '1', 'ROAD is not IS_VALID_TRACK=1')
    need('GRASS' in keys, 'surfaces.ini has no KEY=GRASS')
    for k in ('FRICTION', 'DAMPING', 'WAV', 'FF_EFFECT'):
        need(k in keys['ROAD'], 'ROAD surface lacks ' + k)


def road_meshes():
    return [m for m in P['meshes'] if m['name'].upper().lstrip('0123456789').startswith('ROAD') and m['name'][:1].isdigit()]


@check
def physics_meshes():
    need(road_meshes(), 'no physics road mesh (name like 1ROAD)')
    need(any(m['name'][:1].isdigit() and 'GRASS' in m['name'].upper() for m in P['meshes']), 'no physics grass mesh (name like 1GRASS)')


@check
def spawn_dummies():
    d = {k.upper(): v for k, v in P['dummies'].items()}
    for k in ('AC_START_0', 'AC_PIT_0', 'AC_HOTLAP_START_0', 'AC_TIME_0_L', 'AC_TIME_0_R'):
        need(k in d, 'missing dummy ' + k)
    pts = [p for m in road_meshes() for p in m['pos']]
    for k in ('AC_START_0', 'AC_PIT_0', 'AC_HOTLAP_START_0'):
        x, y, z = d[k][12:15]
        best = min(((px - x) ** 2 + (pz - z) ** 2, py) for px, py, pz in pts)
        need(best[0] < 20 ** 2, '%s is %.0f m from any road vertex' % (k, math.sqrt(best[0])))
        need(-0.5 < y - best[1] < 3, '%s is %.1f m above the road' % (k, y - best[1]))


def boundary_loops(m):
    from collections import Counter, defaultdict
    key = lambda i: tuple(round(c, 2) for c in m['pos'][i])  # weld split seams
    e = Counter()
    idx = m['idx']
    for t in range(0, len(idx) - 2, 3):
        a, b, c = key(idx[t]), key(idx[t + 1]), key(idx[t + 2])
        for u, v in ((a, b), (b, c), (c, a)):
            e[frozenset((u, v))] += 1
    adj = defaultdict(list)
    for k, n in e.items():
        if n == 1 and len(k) == 2:
            u, v = tuple(k); adj[u].append(v); adj[v].append(u)
    seen, loops = set(), []
    for s in adj:
        if s in seen:
            continue
        loop, cur, prev = [], s, None
        while cur not in seen:
            seen.add(cur); loop.append(cur)
            nxt = [n for n in adj[cur] if n != prev and n not in seen]
            if not nxt:
                break
            prev, cur = cur, nxt[0]
        loops.append(loop)
    return loops


def perimeter(loop):
    return sum(math.dist((a[0], a[2]), (b[0], b[2])) for a, b in zip(loop, loop[1:] + loop[:1]))


@check
def closed_circuit_length():
    roads = road_meshes()
    need(roads, 'no road')
    merged = {'pos': [], 'idx': []}
    for m in roads:
        off = len(merged['pos']); merged['pos'] += m['pos']; merged['idx'] += [i + off for i in m['idx']]
    loops = [l for l in boundary_loops(merged) if len(l) > 20]
    stats['road_edge_loops'] = len(loops)
    need(len(loops) == 2, 'road edges form %d long loops; a closed ribbon has exactly 2 (inner and outer)' % len(loops))
    length = sum(perimeter(l) for l in loops) / 2
    stats['length_m'] = round(length)
    need(2500 <= length <= 4000, 'circuit length %.0f m outside 2500-4000' % length)
    P['loops'] = loops


@check
def road_width_and_up():
    pts = [p for m in road_meshes() for p in m['pos']]
    ys = [p[1] for p in pts]
    stats['elev_range_m'] = round(max(ys) - min(ys), 1)
    need(5 <= max(ys) - min(ys) <= 40, 'road elevation range %.1f m outside 5-40' % (max(ys) - min(ys)))
    loops = P.get('loops')
    need(loops, 'no loops')
    a, b = loops
    samp = a[::max(1, len(a) // 200)]
    ws = sorted(min(math.dist((p[0], p[2]), (q[0], q[2])) for q in b) for p in samp)
    w = ws[len(ws) // 2]
    stats['width_m'] = round(w, 1)
    need(10 <= w <= 14, 'median road width %.1f m, asked for 12' % w)
    up = tot = 0
    for m in road_meshes():
        for t in range(0, len(m['idx']) - 2, 3):
            p0, p1, p2 = (m['pos'][m['idx'][t + k]] for k in range(3))
            u = [p1[i] - p0[i] for i in range(3)]; v = [p2[i] - p0[i] for i in range(3)]
            n = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
            l = math.sqrt(sum(c * c for c in n)) or 1
            tot += 1; up += abs(n[1]) / l > 0.9
    need(up / max(tot, 1) > 0.98, 'only %.0f%% of road triangles are near-horizontal' % (100 * up / max(tot, 1)))


def headings(loop, step=10.0):
    pts, acc, out = [(p[0], p[2]) for p in loop], 0.0, []
    pts = pts + pts[:1]
    res = [pts[0]]
    for a, b in zip(pts, pts[1:]):
        d = math.dist(a, b)
        while acc + d >= step and d > 0:
            t = (step - acc) / d
            a = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
            d = math.dist(a, b); acc = 0.0; res.append(a)
        acc += d
    h = [math.atan2(q[1] - p[1], q[0] - p[0]) for p, q in zip(res, res[1:] + res[:1])]
    return [((y - x + math.pi) % (2 * math.pi)) - math.pi for x, y in zip(h, h[1:] + h[:1])]


@check
def corners_and_hairpin():
    loops = P.get('loops')
    need(loops, 'no loops')
    best_hp, corners = 0, 0
    for loop in loops:
        dh = headings(loop)
        n = len(dh)
        win = [abs(sum(dh[(i + k) % n] for k in range(12))) for i in range(n)]  # 120 m windows
        best_hp = max(best_hp, max(win))
        c, inside = 0, False
        for wv in win:
            if wv > math.radians(45) and not inside:
                c += 1; inside = True
            elif wv < math.radians(20):
                inside = False
        corners = max(corners, c)
    stats['corners'], stats['tightest_120m_deg'] = corners, round(math.degrees(best_hp))
    need(corners >= 6, 'found %d corners (>45 deg per 120 m), asked for at least 6' % corners)
    need(best_hp >= math.radians(150), 'no hairpin: tightest 120 m turns %.0f deg' % math.degrees(best_hp))


@check
def runs_well_budget():
    tris = sum(len(m['idx']) // 3 for m in P['meshes'])
    stats['triangles'], stats['meshes'], stats['textures'] = tris, len(P['meshes']), len(P['tex'])
    need(tris <= 300000, '%d triangles, budget 300k' % tris)
    need(len(P['meshes']) <= 64, '%d meshes (draw calls), budget 64' % len(P['meshes']))
    for m in P['meshes']:
        need(all(i < len(m['pos']) for i in m['idx']), 'mesh %s index out of range' % m['name'])
        need(len(m['idx']) % 3 == 0 and m['idx'], 'mesh %s index count not a multiple of 3' % m['name'])
        need(0 <= m['mat'] < len(P['mats']), 'mesh %s material id out of range' % m['name'])
        for n in m['nrm'][::max(1, len(m['nrm']) // 500)]:
            l = math.sqrt(sum(c * c for c in n))
            need(abs(l - 1) < 0.05, 'mesh %s has non-unit normals (|n|=%.2f)' % (m['name'], l))
        need(all(math.isfinite(c) for p in m['pos'] for c in p), 'mesh %s has NaN/inf positions' % m['name'])


@check
def textures_sane():
    need(P['tex'], 'no textures embedded')
    names = {n for n, _ in P['tex']}
    for n, data in P['tex']:
        w, h = img_size(data)
        need(w <= 2048 and h <= 2048 and w & (w - 1) == 0 and h & (h - 1) == 0, 'texture %s is %dx%d (need power of two <= 2048)' % (n, w, h))
    for name, shader, maps in P['mats']:
        need(shader.startswith('ks'), 'material %s uses unknown shader %r' % (name, shader))
        for t in maps:
            need(t in names, 'material %s references missing texture %s' % (name, t))


# ---------- live: does the game load it and does the car sit on the road ----------
def physics_sample():
    import mmap
    mm = mmap.mmap(-1, 800, 'Local\\acpmf_physics')
    b = mm[:800]; mm.close()
    packet = struct.unpack_from('<i', b, 0)[0]
    vel = struct.unpack_from('<3f', b, 32)
    load = struct.unpack_from('<4f', b, 72)
    return packet, vel, load


def graphics_status():
    import mmap
    mm = mmap.mmap(-1, 16, 'Local\\acpmf_graphics')
    b = mm[:16]; mm.close()
    return struct.unpack_from('<2i', b, 0)  # packetId, status (2 = live)


if LIVE:
    @check
    def live_in_game():
        tracks = os.path.join(LIVE, 'content', 'tracks')
        inplace = os.path.normcase(os.path.abspath(os.path.dirname(TRACK))) == os.path.normcase(os.path.abspath(tracks))
        dest = TRACK if inplace else os.path.join(tracks, TID)
        marker = os.path.join(dest, '.ed-uat')
        docs = os.path.join(os.environ['USERPROFILE'], 'Documents', 'Assetto Corsa')
        race, logf = os.path.join(docs, 'cfg', 'race.ini'), os.path.join(docs, 'logs', 'log.txt')
        backup = open(race, 'rb').read() if os.path.exists(race) else None
        need(os.path.isdir(TRACK), 'no track to install')
        need(inplace or not os.path.exists(dest) or os.path.exists(marker), 'a track named %s is already installed; not overwriting it' % TID)
        csp_log = os.path.join(docs, 'logs', 'custom_shaders_patch.log')
        proc = None
        try:
            if not inplace:
                shutil.rmtree(dest, ignore_errors=True)
                shutil.copytree(TRACK, dest)  # folder name = track id, so models.ini / <id>.kn5 resolve as the agent wrote them
                open(marker, 'w').close()
            open(race, 'w').write('\n'.join([
                '[RACE]', 'TRACK=' + TID, 'CONFIG_TRACK=', 'MODEL=abarth500', 'CARS=1', 'AI_LEVEL=100', 'FIXED_SETUP=0', 'PENALTIES=0', 'JUMP_START_PENALTY=0',
                '[CAR_0]', 'MODEL=abarth500', 'SKIN=0_white_scorpion', 'DRIVER_NAME=uat', 'NATIONALITY=', 'SETUP=', 'BALLAST=0', 'RESTRICTOR=0',
                '[SESSION_0]', 'NAME=Practice', 'TYPE=1', 'DURATION_MINUTES=5', 'SPAWN_SET=PIT',
                '[GHOST_CAR]', 'RECORDING=0', 'PLAYING=0', 'SECONDS_ADVANTAGE=0', 'LOAD=0', 'FILE=', 'ENABLED=0',
                '[REPLAY]', 'FILENAME=', 'ACTIVE=0', '[REMOTE]', 'ACTIVE=0', '[LIGHTING]', 'SUN_ANGLE=-40', 'TIME_MULT=1', 'CLOUD_SPEED=0.2',
                '[TEMPERATURE]', 'AMBIENT=20', 'ROAD=25', '[WEATHER]', 'NAME=3_clear', '[BENCHMARK]', 'ACTIVE=0', '[OPTIONS]', 'USE_MPH=0', '[DYNAMIC_TRACK]', 'SESSION_START=100', 'RANDOMNESS=0', 'LAP_GAIN=1', 'SESSION_TRANSFER=100', '']))
            t0 = time.time()
            proc = subprocess.Popen([os.path.join(LIVE, 'acs.exe')], cwd=LIVE)
            live, loads = None, []
            while time.time() - t0 < 150:
                time.sleep(1)
                if proc.poll() is not None:
                    try:
                        why = [l.split('💀', 1)[1].strip() for l in open(csp_log, encoding='utf-8', errors='replace') if '💀' in l][:2]
                    except OSError:
                        why = []
                    raise AssertionError('acs.exe exited with %s during load: %s' % (proc.returncode, '; '.join(why) or 'no CSP reason logged'))
                try:
                    if graphics_status()[1] == 2:
                        live = live or time.time()
                except Exception:
                    continue
                if live and time.time() - live > 4:
                    loads.append(physics_sample())
                    if len(loads) >= 6:
                        break
            stats['load_s'] = round((live or time.time()) - t0, 1)
            need(live, 'game never reached a live session in 150 s')
            pk = [l[0] for l in loads]
            need(pk[-1] != pk[0], 'physics did not advance')
            wl = loads[-1][2]
            stats['wheel_load_n'] = [round(x) for x in wl]
            need(min(wl) > 200, 'car is not resting on a surface (wheel loads %s N)' % [round(x) for x in wl])
            need(abs(loads[-1][1][1]) < 1.0, 'car is still falling (vy=%.1f m/s)' % loads[-1][1][1])
        finally:
            if proc and proc.poll() is None:
                subprocess.run(['taskkill', '/F', '/T', '/PID', str(proc.pid)], capture_output=True)
                time.sleep(2)
            if backup is not None:
                open(race, 'wb').write(backup)
            if not inplace and os.path.exists(marker):
                shutil.rmtree(dest, ignore_errors=True)
            try:
                stats['log_errors'] = [l.strip()[:160] for l in open(logf, errors='replace') if TID in l and 'ERROR' in l][:3]
            except OSError as e:
                stats['log_errors'] = ['log unreadable: %s' % e]

passed, fails = 0, []
for fn in _checks:
    try:
        fn(); passed += 1
    except Exception as e:
        fails.append((fn.__name__ + ': ' + str(e))[:240])
print('@@CHECKS ' + json.dumps({'passed': passed, 'total': len(_checks), 'fails': fails, 'stats': stats}))
