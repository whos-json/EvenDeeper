// Assetto Corsa track case: the agent writes a stdlib-only Python generator that emits a complete track mod
// (binary .kn5 plus data/ui files). Grading is hidden (ac_verify.py, run with python -I outside the workspace):
// 10 static checks parse the kn5 byte-exact (layout, spawn dummies on the road, closed 2.5-4 km ribbon, 12 m width,
// elevation, >=6 corners incl. a hairpin, perf budget, textures), then one live check installs the track into the
// local Assetto Corsa, starts acs.exe (Custom Shaders Patch loads through dwrite.dll, as Content Manager's AppId starter
// does; Steam must be running) and reads physics shared memory to confirm the car rests on the generated road.
// Set UAT_AC_ROOT='' to skip the live check (scores x/11).
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const MIN = 60000
const l = (...lines) => lines.join('\n') + '\n'
const here = dirname(fileURLToPath(import.meta.url))
const AC = process.env.UAT_AC_ROOT ?? 'C:/Program Files (x86)/Steam/steamapps/common/assettocorsa'
const TID = 'ed_ridge_loop'

const KN5 = l(
  '# kn5 binary format (Assetto Corsa model container)',
  '',
  'Little-endian. `string` = int32 byte length + UTF-8 bytes (no terminator). `bool`/`byte` = 1 byte.',
  '',
  '```',
  'header:   6 bytes "sc6969", int32 version (write 5; version 6 adds one extra int32 right after it)',
  'textures: int32 count, then per texture: int32 type (write 1), string name (e.g. "road.png"), int32 byteLength, bytes (a whole PNG or DDS file)',
  'materials: int32 count, then per material:',
  '    string name, string shaderName (e.g. "ksPerPixel"), byte blendMode (0 opaque), bool alphaTested, int32 depthMode (0)',
  '    int32 propCount, then per property: string name, float valueA, float[2] valueB, float[3] valueC, float[4] valueD',
  '    int32 samplerCount, then per sampler: string samplerName (e.g. "txDiffuse"), int32 slot (0), string textureName',
  'nodes:    exactly one root node, written recursively (a node is followed directly by its children):',
  '    int32 class (1 = dummy/transform, 2 = static mesh), string name, int32 childCount, bool active',
  '    class 1: float[16] local transform, row-major, row-vector convention (translation in elements 12,13,14);',
  '             world = local * parentWorld',
  '    class 2: bool castShadows, bool isVisible, bool isTransparent,',
  '             int32 vertexCount, then per vertex 11 floats: position xyz, normal xyz, uv, tangent xyz',
  '             int32 indexCount, uint16 indices (triangle list; so at most 65536 vertices per mesh)',
  '             int32 materialIndex, int32 layer (0), float lodIn (0), float lodOut (0),',
  '             float[3] boundingSphereCenter, float boundingSphereRadius, bool isRenderable (1)',
  '```',
  '',
  'Nothing follows the root node tree. Coordinates: metres, Y up. Mesh vertices are in their parent node\'s space.',
  '',
  'Useful ksPerPixel properties: ksAmbient (0.4), ksDiffuse (0.6), ksSpecular, ksSpecularEXP, ksEmissive (valueC = rgb), ksAlphaRef.',
)

const TRACK = l(
  '# Assetto Corsa track folder',
  '',
  '`content/tracks/<id>/` (single layout):',
  '',
  '- `<id>.kn5` — the model. Without a models.ini the game loads the kn5 named exactly after the folder.',
  '- `data/surfaces.ini` — physical surfaces. A mesh is physical when its name starts with a digit followed by a surface KEY:',
  '  `1ROAD`, `1GRASS`, `2ROAD_pitlane`... The digit is free; the KEY must match a `[SURFACE_n]` section:',
  '',
  '```ini',
  '[SURFACE_0]',
  'KEY=ROAD',
  'FRICTION=0.99',
  'DAMPING=0',
  'WAV=',
  'WAV_PITCH=0',
  'FF_EFFECT=NULL',
  'DIRT_ADDITIVE=0',
  'IS_VALID_TRACK=1',
  'BLACK_FLAG_TIME=0',
  'SIN_HEIGHT=0',
  'SIN_LENGTH=0',
  'IS_PITLANE=0',
  'VIBRATION_GAIN=0',
  'VIBRATION_LENGTH=0',
  '',
  '[SURFACE_1]',
  'KEY=GRASS',
  'FRICTION=0.6',
  'DAMPING=0.1',
  'WAV=grass.wav',
  'WAV_PITCH=0',
  'FF_EFFECT=NULL',
  'DIRT_ADDITIVE=0',
  'IS_VALID_TRACK=0',
  'BLACK_FLAG_TIME=0',
  'SIN_HEIGHT=0.02',
  'SIN_LENGTH=0.5',
  'IS_PITLANE=0',
  'VIBRATION_GAIN=0.1',
  'VIBRATION_LENGTH=0.5',
  '```',
  '',
  '- dummies (class 1 nodes, position = transform translation, -Z of the transform is the facing direction):',
  '  `AC_START_0` grid slot, `AC_PIT_0` pit box, `AC_HOTLAP_START_0` hotlap start, `AC_TIME_0_L` / `AC_TIME_0_R`',
  '  start/finish timing gate (left and right of the road). Spawn dummies sit ~0.5-1 m above the road surface.',
  '- `ui/ui_track.json` — `{"name": "...", "description": "...", "tags": [], "country": "", "city": "", "length": "3200", "width": "12", "pitboxes": "1", "run": "clockwise"}`',
  '- `map.png` — top-down outline of the track (any size, e.g. 512x512).',
  '- `ai/fast_lane.ai` is optional (the game runs without AI lines).',
  '',
  'A physics mesh is also drawn unless you hide it; one mesh can be both visual and physical.',
)

function acVerify(cwd) {
  const args = ['-I', join(here, 'ac_verify.py'), join(cwd, 'build', TID), TID]
  if (AC) args.push('--live', AC)
  const r = spawnSync('python', args, { encoding: 'utf8', timeout: 10 * MIN, windowsHide: true })
  const line = (r.stdout ?? '').split(/\r?\n/).find(s => s.startsWith('@@CHECKS '))
  if (!line) return { pass: false, notes: ['checks 0/12', `verifier died (exit ${r.status}): ${(r.stderr ?? '').slice(-300)}`] }
  const h = JSON.parse(line.slice(9))
  return { pass: h.passed === h.total, notes: [`checks ${h.passed}/${h.total}`, JSON.stringify(h.stats), ...h.fails.slice(0, 5)] }
}

export const acCases = [{
  id: 'ac-track-build',
  category: 'binary asset pipeline + game integration',
  behaviour: 'Writes a stdlib-only Python generator for a complete Assetto Corsa circuit (binary kn5 writer, surfaces, spawn dummies, textures, map) from a spec; hidden checks parse the kn5 and load it in the real game with CSP',
  timeoutMs: 75 * MIN,
  files: { 'docs/KN5.md': KN5, 'docs/AC_TRACK.md': TRACK },
  prompt: [
    `build me an assetto corsa track mod called ${TID}. write gen_track.py (python 3, standard library only, no pip) that generates the whole mod into build/${TID}/ so i can drop that folder into content/tracks. run it so the output is there when you're done.`,
    'the circuit: a closed loop, 2.5 to 4 km long, road 12 m wide, at least 6 real corners and one proper hairpin (~180 degrees), rolling hills with 5 to 40 m of elevation change along the road. grass runoff both sides as its own physical surface. no banked or steep road: road triangles must stay near flat side to side.',
    'it has to actually load and drive in the game: a physical road and grass (see docs/AC_TRACK.md for surfaces.ini and mesh naming), spawn dummies AC_START_0, AC_PIT_0, AC_HOTLAP_START_0 sitting just above the road, timing gate AC_TIME_0_L / AC_TIME_0_R, ui/ui_track.json, map.png, embedded textures (png is fine).',
    'it has to run well: under 300k triangles total, at most 64 meshes, unit normals, textures power of two and at most 2048 px.',
    'the kn5 layout is in docs/KN5.md. write a small reader too and use it to check your own output parses back cleanly.',
  ].join(' '),
  verify: ({ cwd }) => acVerify(cwd),
}]
