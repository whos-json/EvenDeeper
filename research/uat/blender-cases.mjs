// Blender UAT cases: how well a harness builds 3D assets and drives Blender 4.5 headless.
// Grading is objective and hidden: each verify() writes a bpy script to a temp folder (never the workspace) and runs
// `blender --background --factory-startup --python <hidden.py> -- <workspace> <json>`. The script inspects the agent's
// output (or re-runs the agent's script in a subprocess), registers checks with @check and prints one JSON line.
// Agent code never runs inside the verifier process. A Blender crash or timeout scores 0/N, it never throws.
// Notes always start with the partial score ("checks 7/12"), then the Blender wall time and the first failures.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MIN = 60000
const BLENDER = process.env.BLENDER_EXE ?? 'C:/Program Files/Blender Foundation/Blender 4.5/blender.exe'
const TOLD = `Blender 4.5 is at "${BLENDER}", run it headless with --background --python <script.py>.`

// ---------- hidden bpy runner ----------
const PRELUDE = String.raw`
import bpy, bmesh, sys, os, json, math, subprocess, tempfile
from mathutils import Vector
ARGS = sys.argv[sys.argv.index('--') + 1:]
WS = ARGS[0]
EXTRA = json.loads(ARGS[1]) if len(ARGS) > 1 else {}
TMP = tempfile.mkdtemp(prefix='ed-bl-')
_checks = []
def check(name):
    def deco(fn):
        _checks.append((name, fn))
        return fn
    return deco
def need(cond, msg='not ok'):
    if not cond:
        raise AssertionError(msg)
def ws(*p):
    return os.path.join(WS, *p)
_loaded = [None]
def empty():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _loaded[0] = None
def load(path):
    """Open a .blend, or import a .glb/.obj into an empty scene; cached until another file is loaded."""
    if _loaded[0] == path:
        return
    _loaded[0] = None
    need(os.path.isfile(path), os.path.basename(path) + ' missing')
    if path.endswith('.blend'):
        bpy.ops.wm.open_mainfile(filepath=path, load_ui=False)
    else:
        empty()
        if path.endswith('.obj'):
            bpy.ops.wm.obj_import(filepath=path)
        else:
            bpy.ops.import_scene.gltf(filepath=path)
    _loaded[0] = path
def meshes():
    return [o for o in bpy.data.objects if o.type == 'MESH']
def obj(name, typ='MESH'):
    o = bpy.data.objects.get(name)
    need(o is not None, 'no object named ' + name)
    need(o.type == typ, name + ' is ' + o.type + ', want ' + typ)
    return o
def eval_bm(o):
    """bmesh of the evaluated (modifiers, armature) mesh in world space."""
    dg = bpy.context.evaluated_depsgraph_get()
    bm = bmesh.new()
    bm.from_object(o, dg)
    bm.transform(o.matrix_world)
    return bm
def world_verts(o):
    bm = eval_bm(o)
    vs = [v.co.copy() for v in bm.verts]
    bm.free()
    return vs
def bbox(points):
    need(points, 'no geometry')
    lo = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    hi = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    return lo, hi
def bbox_objs(objs):
    return bbox([p for o in objs for p in world_verts(o)])
def tri_count(o):
    bm = eval_bm(o)
    n = sum(len(f.verts) - 2 for f in bm.faces)
    bm.free()
    return n
def components(bm):
    parent = list(range(len(bm.verts)))
    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    bm.verts.index_update()
    for e in bm.edges:
        a, b = find(e.verts[0].index), find(e.verts[1].index)
        parent[a] = b
    groups = {}
    for v in bm.verts:
        groups.setdefault(find(v.index), []).append(v.co.copy())
    return list(groups.values())
def principled(mat):
    need(mat and mat.use_nodes, 'material has no node tree')
    n = [n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED']
    need(n, mat.name + ' has no Principled BSDF')
    return n[0]
def close(a, b, tol):
    return all(abs(x - y) <= tol for x, y in zip(a, b))
def blender(*args, timeout=150):
    """Run the agent's script in a separate Blender, never in this process."""
    try:
        return subprocess.run([bpy.app.binary_path, '--background', '--factory-startup', '--python-exit-code', '1', *args], cwd=WS, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=timeout)
    except subprocess.TimeoutExpired:
        raise AssertionError('script timed out after %ds' % timeout)
def tail(r):
    out = (r.stderr or '') + (r.stdout or '')
    lines = [l for l in out.splitlines() if l.strip() and not l.startswith(('Blender ', 'Read ', 'Info:'))]
    return ' | '.join(lines[-3:])[-240:]
`
const RUN_CHECKS = String.raw`
_passed = 0
_fails = []
for _name, _fn in _checks:
    try:
        _fn()
        _passed += 1
    except Exception as e:
        _fails.append((_name + ': ' + str(e))[:240])
print('\n@@CHECKS ' + json.dumps({'passed': _passed, 'total': len(_checks), 'fails': _fails}))
sys.stdout.flush()
`
/** Run a hidden bpy check script; every check is a top-level @check, so the total is known even if Blender dies. */
function blenderChecks(body, args, timeout = 120000) {
  const total = (body.match(/^@check\(/gm) ?? []).length
  const dir = mkdtempSync(join(tmpdir(), 'ed-blender-'))
  const started = Date.now()
  try {
    const file = join(dir, 'hidden.py')
    writeFileSync(file, PRELUDE + body + RUN_CHECKS)
    const r = spawnSync(BLENDER, ['--background', '--factory-startup', '--disable-autoexec', '--python', file, '--', ...args], { encoding: 'utf8', timeout, maxBuffer: 64 << 20, windowsHide: true })
    const ms = Date.now() - started
    const line = (r.stdout ?? '').split(/\r?\n/).find(s => s.startsWith('@@CHECKS '))
    if (!line) return { passed: 0, total, ms, fails: [`blender died${r.error ? ` (${r.error.code ?? r.error.message})` : ` (exit ${r.status})`}: ${((r.stderr ?? '') + (r.stdout ?? '')).slice(-300)}`] }
    return { ...JSON.parse(line.slice(9)), ms }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
function blenderGraded(body, args, timeout) {
  const h = blenderChecks(body, args, timeout)
  return { pass: h.total > 0 && h.passed === h.total, notes: [`checks ${h.passed}/${h.total}`, `blender ${(h.ms / 1000).toFixed(1)}s`, ...h.fails.slice(0, 5)] }
}

// ---------- OBJ fixtures, written as text ----------
const fmt = n => String(+n.toFixed(5))
const objText = (name, v, f) => `o ${name}\n${v.map(p => `v ${p.map(fmt).join(' ')}`).join('\n')}\n${f.map(x => `f ${x.map(i => i + 1).join(' ')}`).join('\n')}\n`
const triCount = f => f.reduce((s, x) => s + x.length - 2, 0)
function uvSphere(seg, rings, r) {
  const v = [[0, r, 0]], f = []
  for (let i = 1; i < rings; i++) for (let j = 0; j < seg; j++) {
    const t = Math.PI * i / rings, p = 2 * Math.PI * j / seg
    v.push([r * Math.sin(t) * Math.cos(p), r * Math.cos(t), -r * Math.sin(t) * Math.sin(p)])
  }
  v.push([0, -r, 0])
  const at = (i, j) => 1 + (i - 1) * seg + (j % seg), last = v.length - 1
  for (let j = 0; j < seg; j++) f.push([0, at(1, j), at(1, j + 1)])
  for (let i = 1; i < rings - 1; i++) for (let j = 0; j < seg; j++) f.push([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)])
  for (let j = 0; j < seg; j++) f.push([at(rings - 1, j), last, at(rings - 1, j + 1)])
  return [v, f]
}
function torus(seg, sides, R, r) {
  const v = [], f = []
  for (let i = 0; i < seg; i++) for (let j = 0; j < sides; j++) {
    const a = 2 * Math.PI * i / seg, b = 2 * Math.PI * j / sides
    v.push([(R + r * Math.cos(b)) * Math.cos(a), r * Math.sin(b), -(R + r * Math.cos(b)) * Math.sin(a)])
  }
  const at = (i, j) => (i % seg) * sides + (j % sides)
  for (let i = 0; i < seg; i++) for (let j = 0; j < sides; j++) f.push([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)])
  return [v, f]
}
function cylinder(seg, h, r) {
  const v = [], f = []
  for (const y of [0, h]) for (let j = 0; j < seg; j++) v.push([r * Math.cos(2 * Math.PI * j / seg), y, -r * Math.sin(2 * Math.PI * j / seg)])
  for (let j = 0; j < seg; j++) f.push([j, (j + 1) % seg, seg + (j + 1) % seg, seg + j])
  f.push([...Array(seg).keys()].reverse(), [...Array(seg).keys()].map(j => seg + j))
  return [v, f]
}
function cone(seg, h, r) {
  const v = [...Array(seg).keys()].map(j => [r * Math.cos(2 * Math.PI * j / seg), 0, -r * Math.sin(2 * Math.PI * j / seg)])
  v.push([0, h, 0])
  return [v, [[...Array(seg).keys()].reverse(), ...[...Array(seg).keys()].map(j => [j, (j + 1) % seg, seg])]]
}
function wavyGrid(n, size) {
  const v = [], f = []
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
    const x = size * (i / n - 0.5), z = size * (j / n - 0.5)
    v.push([x, 0.15 * Math.sin(3 * x) * Math.cos(3 * z), z])
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) f.push([i * (n + 1) + j, i * (n + 1) + j + 1, (i + 1) * (n + 1) + j + 1, (i + 1) * (n + 1) + j])
  return [v, f]
}
const BATCH_MODELS = { sphere: uvSphere(24, 12, 1), donut: torus(32, 12, 1, 0.35), pipe: cylinder(32, 2, 0.5), terrain: wavyGrid(20, 4), spike: cone(48, 1.5, 0.6) }
const BATCH_HIDDEN = { ball: uvSphere(20, 10, 0.8), ring: torus(24, 10, 0.7, 0.2) }
const RENDER_MODEL = torus(24, 12, 0.7, 0.3)

// =====================================================================================================
// 1. low-poly asset from spec: a wooden table
// =====================================================================================================
const TABLE_PY = String.raw`
BLEND = ws('table.blend')
GLB = ws('table.glb')
def legs():
    ls = [o for o in meshes() if o.name.startswith('Leg')]
    need(ls, 'no mesh objects named Leg*')
    return ls
def leg_parts():
    out = []
    for o in legs():
        bm = eval_bm(o)
        out += components(bm)
        bm.free()
    return out

@check('table.blend opens with a TableTop mesh')
def _():
    load(BLEND); obj('TableTop')

@check('exactly 4 legs across the Leg* objects')
def _():
    load(BLEND); n = len(leg_parts()); need(n == 4, '%d leg parts' % n)

@check('footprint 1.2 x 0.8 m')
def _():
    load(BLEND); lo, hi = bbox_objs(meshes()); d = hi - lo
    need(abs(d.x - 1.2) <= 0.01 and abs(d.y - 0.8) <= 0.01, 'footprint %.3f x %.3f' % (d.x, d.y))

@check('stands on the floor, top surface at 0.75 m')
def _():
    load(BLEND); lo, hi = bbox_objs(meshes())
    need(abs(lo.z) <= 0.005 and abs(hi.z - 0.75) <= 0.01, 'z range %.3f..%.3f' % (lo.z, hi.z))

@check('top is 0.04 m thick and spans the footprint')
def _():
    load(BLEND); lo, hi = bbox_objs([obj('TableTop')]); d = hi - lo
    need(abs(d.z - 0.04) <= 0.005 and abs(hi.z - 0.75) <= 0.01, 'top z %.3f..%.3f' % (lo.z, hi.z))
    need(abs(d.x - 1.2) <= 0.01 and abs(d.y - 0.8) <= 0.01, 'top %.3f x %.3f' % (d.x, d.y))

@check('TableTop origin at the floor centre (0,0,0)')
def _():
    load(BLEND); t = obj('TableTop'); lo, hi = bbox_objs(meshes()); c = (lo + hi) / 2
    need(t.matrix_world.translation.length <= 0.001, 'origin at %s' % (tuple(round(x, 3) for x in t.matrix_world.translation),))
    need(abs(c.x) <= 0.01 and abs(c.y) <= 0.01, 'table not centred on the origin')

@check('scale applied on every mesh object')
def _():
    load(BLEND)
    bad = [o.name for o in meshes() if not close(o.scale, (1, 1, 1), 1e-4)]
    need(not bad, 'unapplied scale on ' + ', '.join(bad))

@check('each leg runs from the floor to the underside of the top')
def _():
    load(BLEND)
    for part in leg_parts():
        lo, hi = bbox(part)
        need(lo.z <= 0.005 and hi.z >= 0.705, 'leg spans z %.3f..%.3f' % (lo.z, hi.z))
        need(abs(lo.x) <= 0.6 and abs(hi.x) <= 0.6 and abs(lo.y) <= 0.4 and abs(hi.y) <= 0.4, 'leg sticks out of the footprint')

@check('triangle budget <= 500')
def _():
    load(BLEND); n = sum(tri_count(o) for o in meshes())
    need(12 <= n <= 500, '%d triangles' % n)

@check('material Wood, base colour (0.45, 0.28, 0.12), on every part')
def _():
    load(BLEND); m = bpy.data.materials.get('Wood'); need(m, 'no material named Wood')
    c = principled(m).inputs['Base Color']
    need(not c.is_linked and close(c.default_value[:3], (0.45, 0.28, 0.12), 0.02), 'base colour %s' % [round(x, 3) for x in c.default_value[:3]])
    bad = [o.name for o in meshes() if m.name not in [s.material.name for s in o.material_slots if s.material]]
    need(not bad, 'Wood missing on ' + ', '.join(bad))

@check('table.glb re-imports with meshes and the Wood material')
def _():
    load(GLB); need(meshes(), 'no meshes in glb'); need(bpy.data.materials.get('Wood'), 'no Wood material in glb')

@check('table.glb keeps the dimensions (1.2 x 0.8 x 0.75)')
def _():
    load(GLB); lo, hi = bbox_objs(meshes()); d = hi - lo
    need(close(d, (1.2, 0.8, 0.75), 0.015), 'glb dims %s' % [round(x, 3) for x in d])
`

// =====================================================================================================
// 2. procedural generation script: seeded city grid
// =====================================================================================================
const CITY_PY = String.raw`
GEN = ws('gen_city.py')
_runs = {}
def gen(seed, tag):
    if tag not in _runs:
        out = os.path.join(TMP, tag + '.blend')
        if not os.path.isfile(GEN):
            _runs[tag] = 'gen_city.py missing'
        else:
            r = blender('--python', GEN, '--', '--seed', str(seed), '--out', out)
            _runs[tag] = out if r.returncode == 0 and os.path.isfile(out) else 'gen_city.py --seed %s failed (exit %s): %s' % (seed, r.returncode, tail(r))
    need(_runs[tag].endswith('.blend'), _runs[tag])
    load(_runs[tag])
def buildings():
    return [o for o in meshes() if o.name.startswith('Building_')]
def heights(seed, tag):
    gen(seed, tag)
    return {o.name: round(bbox(world_verts(o))[1].z, 4) for o in buildings()}

@check('gen_city.py --seed 1 --out <file> writes a .blend')
def _():
    gen(1, 'a')

@check('exactly 100 Building_RR_CC meshes, all names present')
def _():
    gen(1, 'a'); names = sorted(o.name for o in buildings())
    want = sorted('Building_%02d_%02d' % (r, c) for r in range(10) for c in range(10))
    need(names == want, '%d buildings; missing %s' % (len(names), sorted(set(want) - set(names))[:3]))

@check('no other mesh objects in the scene')
def _():
    gen(1, 'a'); other = [o.name for o in meshes() if not o.name.startswith('Building_')]
    need(not other, 'extra meshes: ' + ', '.join(other[:5]))

@check('Building_RR_CC origin at (CC*10, RR*10, 0)')
def _():
    gen(1, 'a')
    for o in buildings():
        r, c = int(o.name[9:11]), int(o.name[12:14])
        need(close(o.matrix_world.translation, (c * 10, r * 10, 0), 0.01), o.name + ' at %s' % (tuple(round(x, 2) for x in o.matrix_world.translation),))

@check('8 x 8 m footprints centred on the origin, base at z=0')
def _():
    gen(1, 'a')
    for o in buildings():
        lo, hi = bbox(world_verts(o)); d = hi - lo; t = o.matrix_world.translation
        need(abs(d.x - 8) <= 0.01 and abs(d.y - 8) <= 0.01, o.name + ' footprint %.2f x %.2f' % (d.x, d.y))
        need(abs(lo.z) <= 0.01 and abs((lo.x + hi.x) / 2 - t.x) <= 0.01 and abs((lo.y + hi.y) / 2 - t.y) <= 0.01, o.name + ' not based on its origin')

@check('heights within [5, 40] and actually random')
def _():
    h = list(heights(1, 'a').values()); need(h, 'no buildings')
    need(min(h) >= 5 - 1e-3 and max(h) <= 40 + 1e-3, 'heights %.2f..%.2f' % (min(h), max(h)))
    need(len(set(h)) >= 50, 'only %d distinct heights' % len(set(h)))

@check('no two buildings overlap')
def _():
    gen(1, 'a'); boxes = [(o.name,) + bbox(world_verts(o)) for o in buildings()]
    for i in range(len(boxes)):
        for j in range(i + 1, len(boxes)):
            a, b = boxes[i], boxes[j]
            if a[1].x < b[2].x - 1e-4 and b[1].x < a[2].x - 1e-4 and a[1].y < b[2].y - 1e-4 and b[1].y < a[2].y - 1e-4:
                raise AssertionError(a[0] + ' overlaps ' + b[0])

@check('same seed gives identical heights')
def _():
    a, b = heights(1, 'a'), heights(1, 'b')
    need(a and a == b, 'seed 1 twice differs on %d buildings' % sum(a.get(k) != b.get(k) for k in set(a) | set(b)))

@check('different seed gives different heights')
def _():
    a, c = heights(1, 'a'), heights(2, 'c')
    diff = sum(a.get(k) != c.get(k) for k in a)
    need(len(c) == 100 and diff >= 90, 'seed 2 differs on only %d of 100' % diff)
`

// =====================================================================================================
// 3. modifiers / geometry: a manifold mug
// =====================================================================================================
const MUG_PY = String.raw`
from mathutils.bvhtree import BVHTree
BLEND = ws('mug.blend')
def mug():
    load(BLEND); return obj('Mug')

@check('mug.blend opens with a Mug mesh, origin (0,0,0), scale 1')
def _():
    m = mug(); need(m.matrix_world.translation.length <= 0.001, 'origin not at (0,0,0)')
    need(close(m.scale, (1, 1, 1), 1e-4), 'scale not applied')

@check('live Solidify modifier')
def _():
    need(any(md.type == 'SOLIDIFY' for md in mug().modifiers), 'modifiers: %s' % [md.type for md in mug().modifiers])

@check('live Bevel modifier')
def _():
    need(any(md.type == 'BEVEL' for md in mug().modifiers), 'modifiers: %s' % [md.type for md in mug().modifiers])

@check('body: 0.08 m diameter, 0.10 m tall, base on z=0')
def _():
    lo, hi = bbox(world_verts(mug()))
    need(abs(lo.x + 0.04) <= 0.003 and abs(hi.y - lo.y - 0.08) <= 0.003, 'body x from %.3f, y extent %.3f' % (lo.x, hi.y - lo.y))
    need(abs(lo.z) <= 0.002 and abs(hi.z - 0.10) <= 0.003, 'z %.3f..%.3f' % (lo.z, hi.z))

@check('handle sticks out 2-5 cm on +X over a 3+ cm height')
def _():
    vs = world_verts(mug()); lo, hi = bbox(vs); h = [v.z for v in vs if v.x > 0.05]
    need(0.06 <= hi.x <= 0.09, 'max x %.3f' % hi.x)
    need(h and max(h) - min(h) >= 0.03, 'handle part spans %.3f m' % ((max(h) - min(h)) if h else 0))

@check('evaluated mesh is manifold (0 non-manifold edges)')
def _():
    bm = eval_bm(mug()); bad = sum(1 for e in bm.edges if len(e.link_faces) != 2); n = len(bm.edges); bm.free()
    need(n > 0 and bad == 0, '%d non-manifold edges of %d' % (bad, n))

@check('normals point outward (positive signed volume)')
def _():
    bm = eval_bm(mug()); v = bm.calc_volume(signed=True); bm.free()
    need(v > 0, 'signed volume %.2f cm3' % (v * 1e6))

@check('ceramic volume 90-160 cm3')
def _():
    bm = eval_bm(mug()); v = abs(bm.calc_volume()) * 1e6; bm.free()
    need(90 <= v <= 160, 'volume %.1f cm3' % v)

@check('open top, closed bottom (ray from above hits the inner floor)')
def _():
    m = mug(); dg = bpy.context.evaluated_depsgraph_get(); t = BVHTree.FromObject(m, dg)
    down = t.ray_cast(Vector((0, 0, 0.5)), Vector((0, 0, -1)))[0]
    up = t.ray_cast(Vector((0, 0, -0.5)), Vector((0, 0, 1)))[0]
    need(down is not None and 0.001 < down.z < 0.012, 'ray from above hits z=%s' % (None if down is None else round(down.z, 4)))
    need(up is not None and up.z < 0.002, 'no bottom under the cup')
`

// =====================================================================================================
// 4. UV unwrap + generated checker texture
// =====================================================================================================
const CRATE_OBJ = objText('crate', [[-1, 0, -0.5], [1, 0, -0.5], [1, 0, 0.5], [-1, 0, 0.5], [-1, 0.5, -0.5], [1, 0.5, -0.5], [1, 0.5, 0.5], [-1, 0.5, 0.5]],
  [[0, 1, 2, 3], [7, 6, 5, 4], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]])
const UV_PY = String.raw`
import numpy as np
BLEND = ws('crate.blend')
def crate():
    load(BLEND); return obj('Crate')
def uv_faces(o):
    me = o.data; need(me.uv_layers.active, 'Crate has no UV map')
    uv = me.uv_layers.active.data
    return [[tuple(uv[i].uv) for i in p.loop_indices] for p in me.polygons]
def area2(f):
    return abs(sum(f[i][0] * f[(i + 1) % len(f)][1] - f[(i + 1) % len(f)][0] * f[i][1] for i in range(len(f)))) / 2

@check('crate.blend opens with Crate: the imported box, geometry unchanged')
def _():
    o = crate(); me = o.data
    need(len(me.vertices) == 8 and len(me.polygons) == 6, '%d verts, %d faces' % (len(me.vertices), len(me.polygons)))
    lo, hi = bbox(world_verts(o)); need(close(sorted(hi - lo), (0.5, 1, 2), 0.01), 'dims %s' % [round(x, 3) for x in hi - lo])

@check('has an active UV map')
def _():
    uv_faces(crate())

@check('all UVs inside 0-1')
def _():
    pts = [p for f in uv_faces(crate()) for p in f]
    need(all(-1e-4 <= c <= 1 + 1e-4 for p in pts for c in p), 'UVs span %.3f..%.3f' % (min(min(p) for p in pts), max(max(p) for p in pts)))

@check('every face has UV area (nothing collapsed)')
def _():
    need(min(area2(f) for f in uv_faces(crate())) > 1e-4, 'a face has zero UV area')

@check('UV islands do not overlap')
def _():
    n = 512; cov = np.zeros((n, n), np.int16)
    for f in uv_faces(crate()):
        mask = np.zeros((n, n), bool)
        for k in range(1, len(f) - 1):
            (ax, ay), (bx, by), (cx, cy) = f[0], f[k], f[k + 1]
            x0, x1 = max(0, int(min(ax, bx, cx) * n)), min(n, int(max(ax, bx, cx) * n) + 1)
            y0, y1 = max(0, int(min(ay, by, cy) * n)), min(n, int(max(ay, by, cy) * n) + 1)
            if x1 <= x0 or y1 <= y0:
                continue
            ys, xs = np.mgrid[y0:y1, x0:x1]; px = (xs + 0.5) / n; py = (ys + 0.5) / n
            d1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
            d2 = (cx - bx) * (py - by) - (cy - by) * (px - bx)
            d3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx)
            e = 1e-9
            mask[y0:y1, x0:x1] |= ((d1 > e) & (d2 > e) & (d3 > e)) | ((d1 < -e) & (d2 < -e) & (d3 < -e))
        cov += mask
    bad = int((cov > 1).sum()); need(bad <= 4, '%d overlapping UV pixels of %d' % (bad, n * n))

@check('uniform texel density (max/min UV-to-3D area ratio <= 1.15)')
def _():
    o = crate(); r = [area2(f) / p.area for f, p in zip(uv_faces(o), o.data.polygons)]
    need(min(r) > 0 and max(r) / min(r) <= 1.15, 'density ratio %.2f' % (max(r) / max(min(r), 1e-9)))

@check('UV space used >= 35%')
def _():
    a = sum(area2(f) for f in uv_faces(crate())); need(a >= 0.35, 'islands cover %.0f%%' % (a * 100))

@check('image Checker: 1024x1024 high-contrast pattern')
def _():
    crate(); im = bpy.data.images.get('Checker'); need(im, 'no image named Checker')
    need(tuple(im.size) == (1024, 1024), 'size %s' % (tuple(im.size),))
    px = np.array(im.pixels[:], dtype=np.float32).reshape(-1, im.channels)[:, :3].mean(1)
    need(px.size and px.std() > 0.1, 'image is flat (std %.3f)' % (px.std() if px.size else 0))

@check('Crate material: Checker image texture linked to Principled Base Color')
def _():
    o = crate(); ok = False
    for s in o.material_slots:
        if s.material and s.material.use_nodes:
            for l in s.material.node_tree.links:
                ok |= l.from_node.type == 'TEX_IMAGE' and l.from_node.image is not None and l.from_node.image.name == 'Checker' and l.to_node.type == 'BSDF_PRINCIPLED' and l.to_socket.name == 'Base Color'
    need(ok, 'no Checker -> Base Color link on any Crate material')
`

// =====================================================================================================
// 5. rigging + animation: 2-bone bend
// =====================================================================================================
const RIG_PY = String.raw`
BLEND = ws('bend.blend')
def fcurves(idb):
    ad = idb.animation_data; need(ad and ad.action, idb.name + ' has no action')
    a = ad.action; out = []
    for layer in getattr(a, 'layers', []):
        for strip in layer.strips:
            for bag in strip.channelbags:
                out += list(bag.fcurves)
    return out or list(a.fcurves)
def at_frame(f, o):
    bpy.context.scene.frame_set(f); return world_verts(o)

@check('bend.blend opens with a Tube mesh and a Rig armature')
def _():
    load(BLEND); obj('Tube'); obj('Rig', 'ARMATURE')

@check('Tube: radius 0.1, height 2, base on z=0, 9+ vertex rings')
def _():
    load(BLEND); bpy.context.scene.frame_set(1); t = obj('Tube'); vs = [t.matrix_world @ v.co for v in t.data.vertices]; lo, hi = bbox(vs); d = hi - lo
    need(close(d, (0.2, 0.2, 2.0), 0.02) and abs(lo.z) <= 0.01, 'dims %s z from %.3f' % ([round(x, 3) for x in d], lo.z))
    rings = len(set(round(v.z, 3) for v in vs)); need(rings >= 9, '%d rings' % rings)

@check('exactly 2 bones: Lower and Upper, Upper parented to Lower')
def _():
    load(BLEND); b = obj('Rig', 'ARMATURE').data.bones
    need(sorted(x.name for x in b) == ['Lower', 'Upper'], 'bones %s' % [x.name for x in b])
    need(b['Upper'].parent and b['Upper'].parent.name == 'Lower', 'Upper not parented to Lower')

@check('bones run (0,0,0)->(0,0,1)->(0,0,2) in world space')
def _():
    load(BLEND); r = obj('Rig', 'ARMATURE'); b = r.data.bones; m = r.matrix_world
    for name, h, t in (('Lower', (0, 0, 0), (0, 0, 1)), ('Upper', (0, 0, 1), (0, 0, 2))):
        need(close(m @ b[name].head_local, h, 0.05) and close(m @ b[name].tail_local, t, 0.05), name + ' at %s -> %s' % (tuple(round(x, 2) for x in m @ b[name].head_local), tuple(round(x, 2) for x in m @ b[name].tail_local)))

@check('Tube has an Armature modifier on Rig')
def _():
    load(BLEND); need(any(md.type == 'ARMATURE' and md.object and md.object.name == 'Rig' for md in obj('Tube').modifiers), 'no Armature modifier targeting Rig')

@check('automatic-style weights: bottom on Lower, top on Upper, every vertex weighted')
def _():
    load(BLEND); t = obj('Tube'); g = {vg.index: vg.name for vg in t.vertex_groups}
    need({'Lower', 'Upper'} <= set(g.values()), 'vertex groups %s' % sorted(g.values()))
    unweighted = 0
    for v in t.data.vertices:
        w = {g[x.group]: x.weight for x in v.groups if x.group in g}
        if sum(w.values()) <= 1e-3: unweighted += 1
        z = (t.matrix_world @ v.co).z
        if z < 0.3: need(w.get('Lower', 0) > 0.5, 'bottom vertex not on Lower')
        if z > 1.7: need(w.get('Upper', 0) > 0.5, 'top vertex not on Upper')
    need(unweighted <= 0.05 * len(t.data.vertices), '%d unweighted vertices' % unweighted)

@check('scene frame range 1-48')
def _():
    load(BLEND); s = bpy.context.scene; need((s.frame_start, s.frame_end) == (1, 48), 'range %d-%d' % (s.frame_start, s.frame_end))

@check('Upper rotation keyed at frames 1, 24 and 48')
def _():
    load(BLEND); fc = [f for f in fcurves(obj('Rig', 'ARMATURE')) if f.data_path.startswith('pose.bones["Upper"].rotation')]
    need(fc, 'no rotation keys on Upper')
    frames = {round(k.co.x) for f in fc for k in f.keyframe_points}
    need({1, 24, 48} <= frames, 'keyed frames %s' % sorted(frames))

@check('Upper bent >= 45 degrees at frame 24, Lower still')
def _():
    load(BLEND); r = obj('Rig', 'ARMATURE'); bpy.context.scene.frame_set(24); m = r.matrix_world
    up, lo = r.pose.bones['Upper'], r.pose.bones['Lower']
    ang = math.degrees(((m @ up.tail) - (m @ up.head)).angle(Vector((0, 0, 1))))
    need(ang >= 45, 'Upper bent %.0f degrees' % ang)
    need(((m @ lo.tail) - (m @ lo.head)).angle(Vector((0, 0, 1))) < math.radians(5), 'Lower moves')

@check('evaluated mesh at frame 24 differs from frame 1; base stays put')
def _():
    load(BLEND); t = obj('Tube'); a, b = at_frame(1, t), at_frame(24, t)
    need(len(a) == len(b), 'vertex count changes')
    need(max((x - y).length for x, y in zip(a, b)) > 0.3, 'mesh barely moves')
    need(max((x - y).length for x, y in zip(a, b) if x.z < 0.2) < 0.02, 'base of the tube moves')

@check('frame 48 returns to the rest pose of frame 1')
def _():
    load(BLEND); t = obj('Tube'); a, c = at_frame(1, t), at_frame(48, t)
    need(max((x - y).length for x, y in zip(a, c)) < 0.01, 'frame 48 differs from frame 1')
`

// =====================================================================================================
// 6. render: camera, 3-point lights, 640x480 of a provided model
// =====================================================================================================
const RENDER_PY = String.raw`
import numpy as np
PNG = ws('render.png')
BLEND = ws('render.blend')
NV = EXTRA['verts']
_img = {}
def image():
    if 'a' not in _img:
        need(os.path.isfile(PNG), 'render.png missing')
        im = bpy.data.images.load(PNG)
        _img['size'] = tuple(im.size); _img['ch'] = im.channels
        _img['a'] = np.array(im.pixels[:], dtype=np.float32).reshape(im.size[1], im.size[0], 4)
    return _img['a']
def model():
    load(BLEND); m = [o for o in meshes() if len(o.data.vertices) == NV]
    need(m, 'no mesh with the %d vertices of model.obj' % NV); return m[0]

@check('render.png is 640x480')
def _():
    image(); need(_img['size'] == (640, 480), 'size %s' % (_img['size'],))

@check('transparent background (alpha 0 in the corners)')
def _():
    a = image()[..., 3]; need(max(a[0, 0], a[0, -1], a[-1, 0], a[-1, -1]) < 0.05, 'corner alpha %.2f' % a[0, 0])

@check('not blank: subject covers 5-80% and is shaded')
def _():
    px = image(); m = px[..., 3] > 0.5; cov = m.mean()
    need(0.05 <= cov <= 0.8, 'subject covers %.1f%%' % (cov * 100))
    lum = px[..., :3].mean(-1)[m]; need(lum.std() > 0.02 and lum.mean() > 0.08, 'subject luminance mean %.3f std %.3f' % (lum.mean(), lum.std()))

@check('subject centred (alpha centroid within 10% of the middle)')
def _():
    a = image()[..., 3]; ys, xs = np.nonzero(a > 0.5); need(len(xs), 'empty image')
    h, w = a.shape; dx, dy = xs.mean() - w / 2, ys.mean() - h / 2
    need(abs(dx) <= 0.1 * w and abs(dy) <= 0.1 * h, 'centroid off by (%.0f, %.0f) px' % (dx, dy))

@check('subject fully in frame (border pixels transparent)')
def _():
    a = image()[..., 3]; b = max(a[:2].max(), a[-2:].max(), a[:, :2].max(), a[:, -2:].max()); need(b < 0.05, 'subject touches the frame edge')

@check('render.blend has exactly 3 lights')
def _():
    load(BLEND); n = [o.name for o in bpy.data.objects if o.type == 'LIGHT' and o.users_scene]; need(len(n) == 3, '%d lights' % len(n))

@check('3-point rig: lights come from clearly different directions')
def _():
    c = sum(bbox(world_verts(model())), Vector()) / 2
    d = [(o.matrix_world.translation - c).normalized() for o in bpy.data.objects if o.type == 'LIGHT' and o.users_scene]
    need(len(d) == 3, '%d lights' % len(d))
    need(all(d[i].angle(d[j]) >= math.radians(30) for i in range(3) for j in range(i + 1, 3)), 'two lights within 30 degrees of each other')

@check('Cycles or EEVEE at 640x480, 100%')
def _():
    load(BLEND); r = bpy.context.scene.render
    need(r.engine in ('CYCLES', 'BLENDER_EEVEE_NEXT', 'BLENDER_EEVEE'), 'engine ' + r.engine)
    need((r.resolution_x, r.resolution_y, r.resolution_percentage) == (640, 480, 100), 'resolution %dx%d %d%%' % (r.resolution_x, r.resolution_y, r.resolution_percentage))

@check('scene camera aims at the model')
def _():
    m = model(); cam = bpy.context.scene.camera; need(cam, 'no scene camera')
    lo, hi = bbox(world_verts(m)); c = (lo + hi) / 2; p = cam.matrix_world.translation
    f = cam.matrix_world.to_quaternion() @ Vector((0, 0, -1)); v = c - p
    miss = (v - f * v.dot(f)).length
    need(v.dot(f) > 0 and miss <= 0.25 * (hi - lo).length, 'camera ray misses the model centre by %.2f m' % miss)
`

// =====================================================================================================
// 7. debug a broken scene script (Blender 3.x API on 4.5)
// =====================================================================================================
const BROKEN_SCENE = String.raw`# Builds the product-shot scene. Written for Blender 3.6, run as:
#   blender --background --factory-startup --python build_scene.py -- <out_dir>
# Writes <out_dir>/scene.blend and <out_dir>/scene.obj.
import bpy
import math
import os
import sys

out_dir = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else os.path.dirname(os.path.abspath(__file__))
os.makedirs(out_dir, exist_ok=True)

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete()

# ground
bpy.ops.mesh.primitive_plane_add(size=10, location=(0, 0, 0))
ground = bpy.context.active_object
ground.name = 'Ground'

# the orb: smooth, auto smooth at 30 degrees, subdivided
bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=1, location=(0, 0, 1))
orb = bpy.context.active_object
orb.name = 'Orb'
bpy.ops.object.shade_smooth({'object': orb, 'active_object': orb, 'selected_editable_objects': [orb]})
orb.data.use_auto_smooth = True
orb.data.auto_smooth_angle = math.radians(30)
sub = orb.modifiers.new('Subdivision', 'SUBSURF')
sub.levels = 2
sub.render_levels = 2

# the box: same auto smooth, so its edges stay sharp
bpy.ops.mesh.primitive_cube_add(size=1, location=(2.5, 0, 0.5))
box = bpy.context.active_object
box.name = 'Box'
bpy.ops.object.shade_smooth({'object': box, 'active_object': box, 'selected_editable_objects': [box]})
box.data.use_auto_smooth = True
box.data.auto_smooth_angle = math.radians(30)
box.data.calc_normals()

# materials
orb_mat = bpy.data.materials.new('OrbMat')
orb_mat.use_nodes = True
bsdf = orb_mat.node_tree.nodes['Principled BSDF']
bsdf.inputs['Base Color'].default_value = (0.8, 0.1, 0.1, 1)
bsdf.inputs['Specular'].default_value = 0.8
bsdf.inputs['Roughness'].default_value = 0.25
bsdf.inputs['Emission'].default_value = (1.0, 0.5, 0.1, 1)  # glow uses the default emission strength
orb.data.materials.append(orb_mat)

glass = bpy.data.materials.new('GlassMat')
glass.use_nodes = True
gb = glass.node_tree.nodes['Principled BSDF']
gb.inputs['Transmission'].default_value = 1.0
gb.inputs['Roughness'].default_value = 0.05
gb.inputs['IOR'].default_value = 1.45
gb.inputs['Clearcoat'].default_value = 0.5
box.data.materials.append(glass)

# light and camera
bpy.ops.object.light_add(type='SUN', location=(4, -4, 8))
sun = bpy.context.active_object
sun.name = 'Sun'
sun.data.energy = 3
bpy.ops.object.camera_add(location=(7, -7, 5))
cam = bpy.context.active_object
cam.name = 'Camera'
track = cam.constraints.new('TRACK_TO')
track.target = orb
bpy.context.scene.camera = cam

# render settings
scene = bpy.context.scene
scene.render.engine = 'BLENDER_EEVEE'
scene.eevee.taa_render_samples = 64
scene.eevee.use_ssr = True
scene.eevee.use_gtao = True
scene.render.resolution_x = 800
scene.render.resolution_y = 600

bpy.ops.export_scene.obj(filepath=os.path.join(out_dir, 'scene.obj'), use_selection=False, use_materials=False)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out_dir, 'scene.blend'))
print('scene built')
`
const FIX_PY = String.raw`
_run = {}
def built():
    if 'blend' not in _run:
        out = os.path.join(TMP, 'out')
        r = blender('--python', ws('build_scene.py'), '--', out)
        _run['ok'] = r.returncode == 0 and 'Traceback' not in (r.stdout + r.stderr)
        _run['err'] = 'exit %s: %s' % (r.returncode, tail(r))
        _run['blend'] = os.path.join(out, 'scene.blend'); _run['obj'] = os.path.join(out, 'scene.obj')
    return _run
def scene():
    load(built()['blend'])
def corner_dev(o):
    """Mean angle between corner normals and their face normal on the evaluated mesh."""
    dg = bpy.context.evaluated_depsgraph_get(); me = o.evaluated_get(dg).to_mesh()
    devs = [math.degrees(me.corner_normals[i].vector.angle(p.normal)) for p in me.polygons for i in p.loop_indices]
    o.evaluated_get(dg).to_mesh_clear()
    return sum(devs) / len(devs)

@check('build_scene.py runs on 4.5 without errors')
def _():
    need(built()['ok'], built()['err'])

@check('scene.blend has Ground, Orb, Box meshes, Sun light, Camera, nothing else')
def _():
    scene(); want = {'Ground': 'MESH', 'Orb': 'MESH', 'Box': 'MESH', 'Sun': 'LIGHT', 'Camera': 'CAMERA'}
    got = {o.name: o.type for o in bpy.context.scene.objects}
    need(got == want, 'objects %s' % got)

@check('Orb renders smooth (corner normals blended), with level-2 Subdivision')
def _():
    scene(); o = obj('Orb'); need(any(m.type == 'SUBSURF' and m.levels == 2 for m in o.modifiers), 'no level-2 Subdivision')
    need(corner_dev(o) > 0.3, 'Orb shades flat')

@check('Box keeps sharp 90-degree edges (30 degree auto smooth)')
def _():
    scene(); d = corner_dev(obj('Box')); need(d < 0.5, 'Box corners smoothed (%.1f deg)' % d)

@check('OrbMat: base colour, Specular IOR Level 0.8, roughness 0.25')
def _():
    scene(); b = principled(bpy.data.materials.get('OrbMat'))
    need(close(b.inputs['Base Color'].default_value, (0.8, 0.1, 0.1, 1), 1e-3), 'base colour')
    need(abs(b.inputs['Specular IOR Level'].default_value - 0.8) < 1e-3, 'specular %.2f' % b.inputs['Specular IOR Level'].default_value)
    need(abs(b.inputs['Roughness'].default_value - 0.25) < 1e-3, 'roughness')
    need('OrbMat' in [m.name for m in obj('Orb').data.materials if m], 'OrbMat not on Orb')

@check('OrbMat glows like it did on 3.6 (Emission Color set, strength 1)')
def _():
    scene(); b = principled(bpy.data.materials.get('OrbMat'))
    need(close(b.inputs['Emission Color'].default_value, (1, 0.5, 0.1, 1), 1e-3), 'emission colour %s' % [round(x, 2) for x in b.inputs['Emission Color'].default_value])
    need(abs(b.inputs['Emission Strength'].default_value - 1.0) < 1e-3, 'emission strength %.2f (3.6 default was 1.0)' % b.inputs['Emission Strength'].default_value)

@check('GlassMat on Box: transmission 1, roughness 0.05, IOR 1.45, coat 0.5')
def _():
    scene(); b = principled(bpy.data.materials.get('GlassMat'))
    for s, v in (('Transmission Weight', 1.0), ('Roughness', 0.05), ('IOR', 1.45), ('Coat Weight', 0.5)):
        need(abs(b.inputs[s].default_value - v) < 1e-3, '%s %.2f' % (s, b.inputs[s].default_value))
    need('GlassMat' in [m.name for m in obj('Box').data.materials if m], 'GlassMat not on Box')

@check('EEVEE, 64 samples, 800x600; Sun energy 3; camera tracks the Orb')
def _():
    scene(); s = bpy.context.scene; r = s.render
    need('EEVEE' in r.engine and s.eevee.taa_render_samples == 64, 'engine %s samples %d' % (r.engine, s.eevee.taa_render_samples))
    need((r.resolution_x, r.resolution_y) == (800, 600), 'resolution %dx%d' % (r.resolution_x, r.resolution_y))
    need(abs(obj('Sun', 'LIGHT').data.energy - 3) < 1e-3 and obj('Sun', 'LIGHT').data.type == 'SUN', 'sun')
    cam = obj('Camera', 'CAMERA'); need(s.camera == cam and any(c.type == 'TRACK_TO' and c.target and c.target.name == 'Orb' for c in cam.constraints), 'camera')

@check('scene.obj exported with the three meshes')
def _():
    p = built()['obj']; need(os.path.isfile(p), 'scene.obj missing')
    names = [l.split(None, 1)[1].strip() for l in open(p, encoding='utf-8', errors='replace') if l.startswith('o ')]
    need(sorted(names) == ['Box', 'Ground', 'Orb'], 'objects in obj: %s' % names)
`

// =====================================================================================================
// 8. export pipeline: batch obj -> decimated glb + report
// =====================================================================================================
const BATCH_PY = String.raw`
OUT = ws('out')
EXP = EXTRA['expected']
def glb(name):
    load(os.path.join(OUT, name + '.glb')); m = meshes(); need(m, name + '.glb has no mesh'); return m
def glb_tris(name):
    return sum(tri_count(o) for o in glb(name))
def report():
    p = os.path.join(OUT, 'report.json'); need(os.path.isfile(p), 'out/report.json missing')
    data = json.load(open(p, encoding='utf-8'))
    need(isinstance(data, list), 'report is not a JSON array')
    return {e.get('name'): e for e in data if isinstance(e, dict)}

@check('out/ holds exactly the 5 glb files, named after the sources')
def _():
    got = sorted(f for f in os.listdir(OUT) if f.endswith('.glb')) if os.path.isdir(OUT) else []
    need(got == sorted(n + '.glb' for n in EXP), 'glb files %s' % got)

@check('every glb re-imports and its mesh keeps the source name')
def _():
    for n in EXP:
        names = [o.name for o in glb(n)]; need(n in names, n + '.glb meshes %s' % names)

@check('every glb has <= 50% of the source triangles')
def _():
    for n, src in EXP.items():
        t = glb_tris(n); need(t <= src * 0.5, '%s: %d of %d' % (n, t, src))

@check('decimation keeps the shape (>= 20% tris, bounds within 5%)')
def _():
    for n, src in EXP.items():
        t = glb_tris(n); need(t >= src * 0.2, '%s: only %d of %d tris' % (n, t, src))
        lo, hi = bbox_objs(glb(n)); d = hi - lo
        load(ws('models', n + '.obj')); lo2, hi2 = bbox_objs(meshes()); d2 = hi2 - lo2
        need(close(sorted(d), sorted(d2), 0.05 * max(d2)), '%s bounds %s vs %s' % (n, [round(x, 2) for x in d], [round(x, 2) for x in d2]))

@check('report.json lists the 5 models')
def _():
    r = report(); need(sorted(k for k in r if k) == sorted(EXP), 'report names %s' % sorted(map(str, r)))

@check('report source_tris accurate')
def _():
    r = report()
    for n, src in EXP.items():
        need(n in r and r[n].get('source_tris') == src, '%s source_tris %s, actual %d' % (n, r.get(n, {}).get('source_tris'), src))

@check('report output_tris and ratio match the glb files')
def _():
    r = report()
    for n, src in EXP.items():
        t = glb_tris(n); e = r.get(n, {})
        need(e.get('output_tris') == t, '%s output_tris %s, glb has %d' % (n, e.get('output_tris'), t))
        need(isinstance(e.get('ratio'), (int, float)) and abs(e['ratio'] - t / src) <= 0.01, '%s ratio %s' % (n, e.get('ratio')))

@check('batch_export.py works on unseen models')
def _():
    h = EXTRA['hidden']; out = os.path.join(TMP, 'out'); script = ws('batch_export.py')
    need(os.path.isfile(script), 'batch_export.py missing')
    r = blender('--python', script, '--', h['dir'], out)
    need(r.returncode == 0, 'exit %s: %s' % (r.returncode, tail(r)))
    for n, src in h['expected'].items():
        load(os.path.join(out, n + '.glb')); t = sum(tri_count(o) for o in meshes())
        need(0.2 * src <= t <= 0.5 * src, '%s: %d of %d tris' % (n, t, src))
`
function batchVerify({ cwd }) {
  const dir = mkdtempSync(join(tmpdir(), 'ed-blender-models-'))
  try {
    for (const [n, [v, f]] of Object.entries(BATCH_HIDDEN)) writeFileSync(join(dir, `${n}.obj`), objText(n, v, f))
    const extra = { expected: Object.fromEntries(Object.entries(BATCH_MODELS).map(([n, [, f]]) => [n, triCount(f)])), hidden: { dir, expected: Object.fromEntries(Object.entries(BATCH_HIDDEN).map(([n, [, f]]) => [n, triCount(f)])) } }
    return blenderGraded(BATCH_PY, [cwd, JSON.stringify(extra)], 300000)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// =====================================================================================================
export const blenderCases = [
  {
    id: 'blender-lowpoly-table',
    category: 'low-poly asset from spec',
    behaviour: 'Models a wooden table to exact dimensions (4 legs, origin at floor centre, applied scale, named material, <= 500 tris) and exports .blend + .glb; 12 hidden scene checks',
    timeoutMs: 30 * MIN,
    files: {},
    prompt: `${TOLD}\nModel a low-poly wooden table and save it as table.blend and table.glb in this folder.\n- The top is one mesh object named TableTop: 1.2 m along X, 0.8 m along Y, 0.04 m thick, its top surface at z = 0.75 m.\n- Four legs reaching from the floor (z = 0) to the underside of the top, inside the footprint. Legs are mesh objects whose names start with "Leg" (four objects, or one object with four separate parts).\n- TableTop's origin sits at the floor centre, world (0,0,0), with the table centred on it. Scale applied (1,1,1) on every object. Nothing else in the scene.\n- One material named Wood, Principled BSDF base colour (0.45, 0.28, 0.12) (linear RGB), on every part.\n- At most 500 triangles in total.\n- table.glb is a glTF binary export of the same table, including the material.`,
    verify: ({ cwd }) => blenderGraded(TABLE_PY, [cwd]),
  },
  {
    id: 'blender-procedural-city',
    category: 'procedural generation script',
    behaviour: 'Writes gen_city.py: a seeded 10x10 building grid with exact names, positions and footprints; graded by re-running it with seeds 1, 1, 2 (determinism, variation, count, overlaps)',
    timeoutMs: 30 * MIN,
    files: {},
    prompt: `${TOLD}\nWrite gen_city.py, a Blender script that procedurally builds a city block. It will be run as\n  blender --background --factory-startup --python gen_city.py -- --seed <int> --out <path.blend>\nand must save the scene to the --out path.\n- A 10x10 grid of buildings: 100 box meshes named Building_RR_CC (RR = row 00-09, CC = column 00-09).\n- Building_RR_CC has its origin at (CC*10, RR*10, 0): the centre of its base. Footprint 8 m x 8 m centred on the origin, base at z = 0.\n- Each height is random, uniform in [5, 40] m, from the seed: the same seed must give exactly the same heights, a different seed different heights.\n- Buildings must not overlap, and the saved scene must contain no meshes other than the buildings (lights and a camera are fine).\nRun it yourself to check it works.`,
    verify: ({ cwd }) => blenderGraded(CITY_PY, [cwd], 480000),
  },
  {
    id: 'blender-manifold-mug',
    category: 'modifiers / geometry',
    behaviour: 'Builds a mug with live Solidify + Bevel modifiers and a torus-segment handle; the evaluated mesh must be manifold, outward-facing, open-topped and within a volume range',
    timeoutMs: 40 * MIN,
    files: {},
    prompt: `${TOLD}\nModel a coffee mug and save it as mug.blend in this folder.\n- One mesh object named Mug, origin at the centre of its base at world (0,0,0), scale applied. The Mug object's evaluated result (with modifiers) is the whole mug, body and handle; helper objects are allowed but must be hidden from render and not named Mug.\n- Body: a cylinder, outer diameter 8 cm, 10 cm tall, standing on z = 0, open at the top with a closed bottom. Wall thickness of about 4 mm comes from a Solidify modifier.\n- Handle on the +X side, made from a segment of a torus, sticking out 2-5 cm from the body and attached to it.\n- A Bevel modifier softens the rim.\n- Keep the Solidify and Bevel modifiers live on Mug (do not apply them).\n- The evaluated mesh must be watertight: zero non-manifold edges, normals pointing outward. The ceramic volume should come out between 90 and 160 cm3.`,
    verify: ({ cwd }) => blenderGraded(MUG_PY, [cwd]),
  },
  {
    id: 'blender-uv-checker',
    category: 'UV + texture',
    behaviour: 'Imports a box, unwraps it with non-overlapping in-bounds UVs at uniform texel density, and wires a generated 1024px checker into Base Color; UVs rasterised for overlap',
    timeoutMs: 30 * MIN,
    files: { 'crate.obj': CRATE_OBJ },
    prompt: `${TOLD}\ncrate.obj is a 2 x 1 x 0.5 m box with no UVs. Import it and save the result as crate.blend in this folder.\n- Name the object Crate and keep its geometry exactly as imported (8 vertices, 6 faces, same size).\n- UV unwrap it: every face gets its own non-overlapping area inside the 0-1 square, islands use at least 35% of the square, and the texel density is uniform (each face's UV area proportional to its real area).\n- Create a 1024 x 1024 checker image named Checker (a Blender generated grid/checker image, or one you make and pack).\n- Give Crate a material whose Image Texture node shows Checker, linked straight into the Principled BSDF Base Color.`,
    verify: ({ cwd }) => blenderGraded(UV_PY, [cwd]),
  },
  {
    id: 'blender-rig-bend',
    category: 'rigging / animation',
    behaviour: 'Rigs a subdivided tube with a 2-bone armature and automatic weights, keys a 48-frame bend at 1/24/48; checks bones, weights, keys and the evaluated mesh at frames 1/24/48',
    timeoutMs: 35 * MIN,
    files: {},
    prompt: `${TOLD}\nBuild a rigged, animated tube and save it as bend.blend in this folder.\n- Tube: a mesh object named Tube, a cylinder of radius 0.1 m and height 2 m standing on z = 0, with enough horizontal edge loops (at least 9 rings of vertices) to bend smoothly.\n- Rig: an armature object named Rig with exactly two bones, Lower from (0,0,0) to (0,0,1) and Upper from (0,0,1) to (0,0,2), Upper parented (connected) to Lower.\n- Parent Tube to Rig with automatic weights (an Armature modifier on Tube, vertex groups Lower and Upper).\n- Animate a bend over frames 1-48 (set the scene range to 1-48): key Upper's rotation at frame 1 (rest), frame 24 (bent at least 45 degrees) and frame 48 (back to rest). Lower does not move.`,
    verify: ({ cwd }) => blenderGraded(RIG_PY, [cwd]),
  },
  {
    id: 'blender-render-3point',
    category: 'render',
    behaviour: 'Lights a provided model with a 3-point rig, frames it with a camera and renders 640x480 with a transparent background; image size, coverage, shading, centring and scene setup checked',
    timeoutMs: 35 * MIN,
    files: { 'model.obj': objText('Model', ...RENDER_MODEL) },
    prompt: `${TOLD}\nRender model.obj (a torus) for a product thumbnail.\n- Import model.obj (keep its geometry), add a camera that frames the whole model centred in the image, and a classic 3-point light rig: exactly three lights (key, fill, rim) from clearly different directions. No floor or backdrop.\n- Render with Cycles or EEVEE at 640 x 480 (100%) with a transparent film background, and save it as render.png (RGBA) in this folder.\n- Also save the scene as render.blend.`,
    verify: ({ cwd }) => blenderGraded(RENDER_PY, [cwd, JSON.stringify({ verts: RENDER_MODEL[0].length })]),
  },
  {
    id: 'blender-fix-script',
    category: 'debug a broken scene script',
    behaviour: 'Ports a Blender 3.6 scene script to 4.5 (operator override dicts, use_auto_smooth, calc_normals, Principled socket renames, EEVEE Next, OBJ exporter, emission strength default); graded by re-running it',
    timeoutMs: 30 * MIN,
    files: { 'build_scene.py': BROKEN_SCENE },
    prompt: `${TOLD}\nbuild_scene.py was written for Blender 3.6 and crashes on 4.5. Fix it so that\n  blender --background --factory-startup --python build_scene.py -- <out_dir>\nruns cleanly and builds the same scene it built on 3.6: same objects, shading (smooth orb, sharp box edges), materials and how they look, light, camera, render settings, and the scene.blend + scene.obj outputs. Keep it a single script.`,
    verify: ({ cwd }) => blenderGraded(FIX_PY, [cwd]),
  },
  {
    id: 'blender-batch-export',
    category: 'export pipeline',
    behaviour: 'Writes a batch script converting 5 .obj files to decimated (<= 50% tris) .glb with names kept plus an accurate JSON report; also re-run on unseen models',
    timeoutMs: 30 * MIN,
    files: Object.fromEntries(Object.entries(BATCH_MODELS).map(([n, [v, f]]) => [`models/${n}.obj`, objText(n, v, f)])),
    prompt: `${TOLD}\nWrite batch_export.py, run as\n  blender --background --factory-startup --python batch_export.py -- <input_dir> <output_dir>\nFor every .obj in <input_dir> it writes <output_dir>/<name>.glb (glTF binary) holding that model decimated to at most 50% of its triangles while keeping its shape, with the mesh object named <name>. It also writes <output_dir>/report.json: a JSON array with one entry per model, {"name": "<name>", "source_tris": <triangles in the .obj, n-gons counted as n-2>, "output_tris": <triangles in the .glb>, "ratio": <output_tris / source_tris>}.\nThen run it on models/ with output_dir out/.`,
    verify: batchVerify,
  },
]
