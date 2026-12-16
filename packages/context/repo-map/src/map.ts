/**
 * Repository map construction: file discovery, regex symbol extraction, reference ranking and the character-budget
 * cut. Pure apart from reading the directory and running `git ls-files`.
 * @module @deepseek-ai/dsh-repo-map/map
 */

import { execFile } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Directory names whose contents are dependencies, caches or build output. */
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.turbo', '.cache',
  'target', '__pycache__', '.venv', 'venv', '.tox', '.mypy_cache', '.pytest_cache', 'bower_components',
])
/** Lockfile names, listed by neither the map nor its ranking. */
const LOCKFILES = new Set([
  'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'Cargo.lock', 'poetry.lock', 'Pipfile.lock',
  'composer.lock', 'Gemfile.lock', 'go.sum', 'uv.lock', 'flake.lock',
])
/** Extensions of binary or generated files. */
const BINARY = new RegExp(`\\.(?:${[
  'png|jpe?g|gif|bmp|ico|webp|avif|svgz|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|exe|dll|so|dylib|o|a|lib|obj|wasm|node',
  'pyc|pyo|woff2?|ttf|otf|eot|mp[34]|wav|ogg|flac|mov|avi|mkv|webm|sqlite3?|db|bin|dat|map|min\\.js|min\\.css|tsbuildinfo',
].join('|')})$`, 'i')
/** Files above this size are data or generated output; they are listed without symbols. */
const MAX_READ_BYTES = 512 * 1024

const JS = /\.(?:[cm]?[jt]sx?)$/
const PY = /\.pyi?$/
const GENERIC = /\.(?:go|rs|java|kt|kts|scala|swift|c|h|cc|cpp|cxx|hpp|hh|cs|rb|php|lua|dart|ex|exs|erl|hs|ml|clj|zig|nim|v|sol|sh|r|jl)$/i

const JS_DECL = new RegExp('^(?:export\\s+(?:default\\s+)?)?(?:declare\\s+)?(?:abstract\\s+)?(?:async\\s+)?'
  + '(function\\*?|class|const|let|var|interface|type|enum)\\s+([A-Za-z_$][\\w$]*)', 'gm')
const PY_DECL = /^(?:async\s+)?(def|class)\s+([A-Za-z]\w*)|^([A-Z][A-Z0-9_]+)\s*(?::[^=\n]*)?=/gm
const GENERIC_DECL = new RegExp('^(?:(?:pub(?:\\([^)]*\\))?|export|public|private|protected|internal|static|final|abstract|sealed|open|data'
  + '|async|inline|extern|unsafe|override)\\s+)*'
  + '(func|fn|def|function|class|struct|interface|trait|enum|type|object|module|impl|protocol|record)'
  + '\\s+(?:\\([^)]*\\)\\s*)?([A-Za-z_]\\w*)', 'gm')
const JS_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"\n]+)['"]/g
const PY_IMPORT = /^\s*(?:from\s+(\.*[\w.]*)\s+import\s+([\w, ]+)|import\s+([\w.]+))/gm
const IDENTIFIER = /[A-Za-z_$][\w$]{3,}/g
const JS_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']

/** One listed file with its declarations and the number of other files that reference it. */
export interface MapFile {
  /** Repository-relative path with `/` separators. */
  path: string
  /** Byte size. */
  size: number
  /** Top-level declarations, rendered: `name()` for functions, `class Name` for classes, bare names otherwise. */
  symbols: string[]
  /** Distinct other files that import this file or name one of its declarations. */
  refs: number
}

/** Map construction limits. */
export interface MapOptions {
  /** Most files discovered and read; shallower paths are kept first. */
  maxFiles: number
  /** Character budget of the rendered map, header and trailer included. */
  maxChars: number
  /** Most declarations shown per file. */
  maxSymbols: number
  /** Milliseconds `git ls-files` may run before the directory walk is used. */
  gitTimeoutMs: number
  /** Cancels file discovery and reads. */
  signal?: AbortSignal | undefined
}

/** A built map: its rendered text and every discovered path, listed or cut. */
export interface RepoMap {
  /** Rendered runtime-context text; empty when the directory has no files to list. */
  text: string
  /** Every discovered path, for invalidation of the map when a new file appears. */
  files: ReadonlySet<string>
}

/**
 * Whether a repository-relative path is skipped: dependency, cache and build directories, lockfiles and binaries.
 * @param path - repository-relative path with `/` separators.
 * @returns true when the path is never listed.
 */
export function skipped(path: string): boolean {
  const parts = path.split('/')
  const base = parts[parts.length - 1] ?? ''
  return parts.slice(0, -1).some(part => SKIP_DIRS.has(part)) || LOCKFILES.has(base) || BINARY.test(base)
}

/**
 * Extract the top-level declarations of a file by its extension. Only declarations starting at column 0 count, so
 * methods and nested functions are left out. A JavaScript or TypeScript module with exports yields only its exported
 * declarations; Python names starting with `_` are private and left out.
 * @param path - file path; its extension selects JavaScript/TypeScript, Python or the generic pattern.
 * @param source - file text.
 * @returns rendered declarations in source order without duplicates; empty for unknown extensions.
 */
export function extractSymbols(path: string, source: string): string[] {
  const out = new Set<string>()
  if (JS.test(path)) {
    const exported = new Set<string>()
    for (const [declaration, kind, name] of source.matchAll(JS_DECL)) {
      const symbol = render(kind ?? '', name ?? '')
      out.add(symbol)
      if (declaration.startsWith('export')) exported.add(symbol)
    }
    // A module with exports is described by them; its private helpers are left out.
    if (exported.size > 0) return [...exported]
  } else if (PY.test(path)) {
    for (const [, kind, name, constant] of source.matchAll(PY_DECL)) {
      const symbol = constant ?? name ?? ''
      if (!symbol.startsWith('_')) out.add(constant === undefined ? render(kind ?? '', symbol) : symbol)
    }
  } else if (GENERIC.test(path)) {
    for (const [, kind, name] of source.matchAll(GENERIC_DECL)) out.add(render(kind ?? '', name ?? ''))
  }
  return [...out]
}

function render(kind: string, name: string): string {
  if (/^(?:function\*?|def|func|fn)$/.test(kind)) return `${name}()`
  if (/^(?:class|struct|trait|protocol|record|object)$/.test(kind)) return `class ${name}`
  return name
}

/** Bare declaration name of a rendered symbol. */
const bare = (symbol: string): string => symbol.replace(/^class /, '').replace(/\(\)$/, '')

/**
 * Declaration names other files can use to reference this one: exported JavaScript/TypeScript declarations,
 * capitalized Go declarations and every other extracted declaration, when mixed-case, holding `_` or a digit, or 8+
 * characters long.
 */
function referenceNames(path: string, source: string, symbols: readonly string[]): string[] {
  if (JS.test(path) && !/^export\s/m.test(source)) return []
  // Plain lowercase words (`name`, `apply`, `parse`) occur in unrelated files; mixed-case or long names are distinctive.
  const names = symbols.map(bare).filter(name => name.length >= 4 && (/[A-Z_0-9]/.test(name) || name.length >= 8))
  return path.endsWith('.go') ? names.filter(name => /^[A-Z]/.test(name)) : names
}

/**
 * Resolve the import specifiers of a file to repository files.
 * @param path - importing file.
 * @param source - its text.
 * @param files - every discovered path.
 * @returns the imported repository paths.
 */
export function resolveImports(path: string, source: string, files: ReadonlySet<string>): string[] {
  const dir = posix.dirname(path)
  const found = new Set<string>()
  const tryPaths = (candidates: string[]) => {
    const hit = candidates.find(candidate => files.has(candidate))
    if (hit !== undefined && hit !== path) found.add(hit)
  }
  if (JS.test(path)) {
    for (const [, spec] of source.matchAll(JS_IMPORT)) {
      if (spec === undefined || !spec.startsWith('.')) continue
      const base = posix.normalize(posix.join(dir, spec))
      const stem = base.replace(/\.[cm]?[jt]sx?$/, '')
      tryPaths([base, ...JS_EXTENSIONS.map(ext => stem + ext), ...JS_EXTENSIONS.map(ext => `${base}/index${ext}`)])
    }
  } else if (PY.test(path)) {
    for (const [, from, names, plain] of source.matchAll(PY_IMPORT)) {
      const module = from ?? plain ?? ''
      const dots = module.length - module.replace(/^\.+/, '').length
      const root = dots === 0 ? '' : posix.join(dir, ...Array<string>(dots - 1).fill('..'))
      const rest = module.slice(dots).split('.').filter(Boolean)
      const modules = [rest, ...from === undefined ? [] : (names ?? '').split(',').map(name => [...rest, name.trim()])]
      for (const parts of modules) {
        const base = posix.join(root, ...parts)
        tryPaths([`${base}.py`, `${base}/__init__.py`])
      }
    }
  }
  return [...found]
}

/** Translate one `.gitignore` pattern to a path test; negations are not supported and return undefined. */
function ignoreRule(line: string): ((path: string, directory: boolean) => boolean) | undefined {
  let pattern = line.trim()
  if (pattern === '' || pattern.startsWith('#') || pattern.startsWith('!')) return undefined
  const directoryOnly = pattern.endsWith('/')
  pattern = pattern.replace(/\/+$/, '')
  const anchored = pattern.includes('/')
  pattern = pattern.replace(/^\//, '')
  const body = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '(?:.*/)?')
  const regex = new RegExp(`^${anchored ? '' : '(?:.*/)?'}${body}$`)
  return (path, directory) => (directory || !directoryOnly) && regex.test(path)
}

/**
 * List the files of `root`: `git ls-files` when it succeeds, otherwise a walk honoring the root `.gitignore`.
 * @param root - directory to list.
 * @param options - discovery limits.
 * @returns repository-relative paths with `/` separators, unfiltered.
 */
export async function listFiles(root: string, options: Pick<MapOptions, 'gitTimeoutMs' | 'signal'>): Promise<string[]> {
  try {
    const { stdout } = await run('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root, timeout: options.gitTimeoutMs, signal: options.signal, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
    })
    return stdout.split('\0').filter(path => path.length > 0)
  } catch (error: unknown) {
    options.signal?.throwIfAborted()
    void error // A missing git binary, a timeout and a non-repository all fall back to the walk.
  }
  // shortcut: only the root .gitignore is honored and negations are ignored; nested files need a real matcher.
  let rules: ((path: string, directory: boolean) => boolean)[] = []
  try {
    rules = (await readFile(join(root, '.gitignore'), 'utf8')).split(/\r?\n/).flatMap(line => ignoreRule(line) ?? [])
  } catch (error: unknown) {
    void error // No .gitignore: nothing beyond the fixed skip list is ignored.
  }
  const out: string[] = []
  const walk = async (relative: string): Promise<void> => {
    options.signal?.throwIfAborted()
    const entries = await readdir(join(root, relative), { withFileTypes: true })
    for (const entry of entries) {
      const path = relative === '' ? entry.name : `${relative}/${entry.name}`
      const directory = entry.isDirectory()
      if (rules.some(rule => rule(path, directory))) continue
      if (directory) {
        if (!SKIP_DIRS.has(entry.name)) await walk(path)
      } else if (entry.isFile()) out.push(path)
    }
  }
  await walk('')
  return out
}

/**
 * Order files by references, then size, both descending, then path.
 * @param files - files with reference counts.
 * @returns a new sorted array.
 */
export function rank(files: readonly MapFile[]): MapFile[] {
  return [...files].sort((a, b) => b.refs - a.refs || b.size - a.size || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/**
 * Render ranked files into at most `maxChars` characters. Whole lines are kept in rank order until the next line
 * would not fit; a trailer counts the files left out.
 * @param ranked - files in rank order.
 * @param maxChars - character budget, header and trailer included.
 * @param maxSymbols - most declarations per line.
 * @returns the rendered map, or an empty string when nothing fits.
 */
export function renderMap(ranked: readonly MapFile[], maxChars: number, maxSymbols: number): string {
  const header = `Repository map: files of the working directory ranked by how often other files reference them, with their top-level declarations (${ranked.length} files). Read a file before editing it.`
  const lines = [header]
  let used = header.length
  let shown = 0
  for (const file of ranked) {
    const extra = file.symbols.length - maxSymbols
    const symbols = file.symbols.slice(0, maxSymbols).join(', ') + (extra > 0 ? `, +${extra} more` : '')
    const line = `${file.path}${file.refs > 0 ? ` [${file.refs} refs]` : ''}${symbols === '' ? '' : `: ${symbols}`}`
    const trailer = shown + 1 < ranked.length ? `\n(+${ranked.length - shown - 1} more files)`.length : 0
    if (used + 1 + line.length + trailer > maxChars) break
    lines.push(line)
    used += 1 + line.length
    shown += 1
  }
  if (shown === 0) return ''
  if (shown < ranked.length) lines.push(`(+${ranked.length - shown} more files)`)
  return lines.join('\n')
}

/**
 * Build the repository map of `root`.
 * @param root - absolute directory.
 * @param options - limits.
 * @returns the rendered map and every discovered path.
 */
export async function buildRepoMap(root: string, options: MapOptions): Promise<RepoMap> {
  const listed = (await listFiles(root, options)).map(path => path.replace(/\\/g, '/')).filter(path => !skipped(path))
  // Shallow paths first, so a large repository keeps its top-level layout.
  const paths = listed.sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : 1)).slice(0, options.maxFiles)
  const set = new Set(paths)
  const sources = new Map<string, string>()
  const referable = new Map<MapFile, string[]>()
  const files: MapFile[] = []
  for (const path of paths) {
    options.signal?.throwIfAborted()
    let size: number
    try {
      size = (await stat(join(root, path))).size
    } catch (error: unknown) {
      void error // A tracked file deleted from the working tree is not listed.
      continue
    }
    let symbols: string[] = []
    if (size <= MAX_READ_BYTES && (JS.test(path) || PY.test(path) || GENERIC.test(path))) {
      const source = await readFile(join(root, path), 'utf8')
      if (source.includes('\u0000')) continue
      sources.set(path, source)
      symbols = extractSymbols(path, source)
    }
    const file: MapFile = { path, size, symbols, refs: 0 }
    files.push(file)
    referable.set(file, referenceNames(path, sources.get(path) ?? '', symbols))
  }
  // Declaration names shared by many files (`apply`, `Config`) say nothing about which file is meant.
  const definers = new Map<string, MapFile[]>()
  for (const file of files) {
    for (const name of referable.get(file) ?? []) {
      definers.set(name, [...definers.get(name) ?? [], file])
    }
  }
  const referrers = new Map<MapFile, Set<string>>()
  const byPath = new Map(files.map(file => [file.path, file]))
  const refer = (target: MapFile | undefined, from: string) => {
    if (target === undefined || target.path === from) return
    referrers.set(target, (referrers.get(target) ?? new Set()).add(from))
  }
  for (const [path, source] of sources) {
    for (const imported of resolveImports(path, source, set)) refer(byPath.get(imported), path)
    for (const identifier of new Set(source.match(IDENTIFIER))) {
      const targets = definers.get(identifier)
      if (targets !== undefined && targets.length <= 2) for (const target of targets) refer(target, path)
    }
  }
  for (const [file, from] of referrers) file.refs = from.size
  return { text: renderMap(rank(files), options.maxChars, options.maxSymbols), files: set }
}
