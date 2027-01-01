import { access, lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import { maxSourceBytes } from '../shared/protocol.ts'
import type { Failure, StartRequest } from '../shared/protocol.ts'

type Workspace = { root: string }

// Only the worker receives a workspace ID. Keep the path-bearing ID here and
// give an editor an opaque value it can return to detect focus changes.
export async function workspaceKey(orca: OrcaWorkerApi) {
  const context = await orca.host.call('workspace.readContext')
  return context?.workspaceId ? keyFor(context.workspaceId) : null
}
function keyFor(id: string) {
  return createHash('sha256').update(id).digest('hex')
}

export async function localWorkspace(orca: OrcaWorkerApi, requested: string): Promise<Workspace | Failure> {
  const current = await orca.host.call('workspace.readContext')
  if (!current?.workspaceId) return { error: 'workspace' }
  if (requested !== keyFor(current.workspaceId)) return { error: 'moved' }
  const { workspaces } = await orca.host.call('workspace.list')
  const found = workspaces.filter(w => w.id === current.workspaceId)
  if (found.length !== 1) return { error: 'workspace' }
  const row = found[0]
  if ((row.hostId !== 'local' && row.hostId !== null) || !path.isAbsolute(row.path) ||
      /^(?:\\\\|\/\/)/.test(row.path)) return { error: 'remote' }
  const root = await realpath(row.path)
  if (!path.isAbsolute(root) || /^(?:\\\\|\/\/)/.test(root) || !(await stat(root)).isDirectory()) {
    return { error: 'workspace' }
  }
  return { root }
}

export function normalize(source: string) {
  return source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
}
const skip = new Set(['.git', '.hg', '.svn', '.tox', '.nox', '.venv', 'venv', 'node_modules',
  '__pycache__', '.mypy_cache', '.pytest_cache', 'site-packages', '.ruff_cache', '.cache',
  '.idea', '.vscode', '.orca', 'target', 'dist', 'build', 'vendor'])

type Match = { file: string; saved: boolean; digest: string }
type Target = Match | { choices: string[] } | { file: null; digest: null; saved: false } | Failure

function inRoot(root: string, absolute: string) {
  const rel = path.relative(root, absolute)
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
}

async function matchFile(root: string, file: string, lengths: [number, number][] | null, texts: string[],
                         expected?: string): Promise<Match | null> {
  if (!/\.py$/i.test(file) || !inRoot(root, file)) return null
  try {
    const info = await lstat(file)
    if (!info.isFile() || info.size > maxSourceBytes * 2 + 3) return null
    if (lengths && !lengths.some(([min, max]) => info.size >= min && info.size <= max)) return null
    const canonical = await realpath(file)
    if (!inRoot(root, canonical) || path.relative(file, canonical) !== '') return null
    const contents = normalize(await readFile(file, 'utf8'))
    const digest = keyFor(contents)
    if (expected ? digest !== expected : !texts.includes(contents)) return null
    return { file, saved: contents === texts[0], digest }
  } catch {
    return null // Unreadable or removed while walking.
  }
}

export async function unchanged(root: string, target: Match) {
  return !!await matchFile(root, target.file, null, [], target.digest)
}

/**
 * Orca's editor document has no pathname. Only on Run, look for matching .py text
 * inside the focused local workspace. Avoid symlinks, never take the first of
 * multiple matches, and never substitute another file's source for the buffer.
 */
export async function locate(root: string, request: StartRequest, signal: AbortSignal): Promise<Target> {
  const texts = [normalize(request.source)]
  if (request.original !== undefined) texts.push(normalize(request.original))
  const sizes: [number, number][] = []
  for (const text of texts) {
    const bytes = Buffer.byteLength(text)
    const crlf = bytes + text.split('\n').length - 1
    // The host normalizes mixed line endings. A file may also include a UTF-8 BOM.
    sizes.push([bytes, crlf], [bytes + 3, crlf + 3])
  }
  if (request.file !== undefined) {
    if (typeof request.file !== 'string' || path.isAbsolute(request.file) ||
        request.file.split(/[\\/]/).includes('..')) return { error: 'missing' }
    const chosen = await matchFile(root, path.resolve(root, request.file), sizes, texts)
    return chosen ?? { error: 'missing' }
  }
  const hint = request.hint
  if (hint && hint.workspace === request.workspace && typeof hint.file === 'string' &&
      typeof hint.digest === 'string' && /^[0-9a-f]{64}$/.test(hint.digest) &&
      !path.isAbsolute(hint.file) && !hint.file.split(/[\\/]/).includes('..')) {
    const previous = await matchFile(root, path.resolve(root, hint.file), null, texts, hint.digest)
    if (previous) return previous
  }
  const dirs = [root]
  const matches: Match[] = []
  const deadline = Date.now() + 4000
  let seen = 0, scripts = 0, incomplete = false
  scan: for (const dir of dirs) {
    signal.throwIfAborted()
    if (Date.now() > deadline) { incomplete = true; break }
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    const pending: string[] = []
    for (const entry of entries) {
      if (++seen > 50000 || dirs.length > 3500 || scripts > 5000) { incomplete = true; break }
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory() && !skip.has(entry.name.toLowerCase())) dirs.push(path.join(dir, entry.name))
      if (entry.isFile() && /\.py$/i.test(entry.name)) {
        pending.push(path.join(dir, entry.name))
        scripts++
      }
    }
    for (let i = 0; i < pending.length; i += 24) {
      signal.throwIfAborted()
      if (Date.now() > deadline) { incomplete = true; break scan }
      const rows = await Promise.all(pending.slice(i, i + 24).map(file => matchFile(root, file, sizes, texts)))
      for (const row of rows) if (row) matches.push(row)
      if (matches.length >= 40) { incomplete = true; break scan }
    }
    if (incomplete) break
  }
  if (matches.length === 1 && !incomplete) return matches[0]
  if (matches.length) return { choices: matches.map(m => path.relative(root, m.file)).sort() }
  return { file: null, digest: null, saved: false }
}

export type Interpreter = { path: string; flags: string[] }
const win = process.platform === 'win32'

async function executable(file: string) {
  try {
    await access(file, constants.X_OK)
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

export function localAbsolute(file: string) {
  return path.isAbsolute(file) && !/^(?:\\\\|\/\/)/.test(file) &&
    (!win || /^[a-z]:[\\/]/i.test(file)) && !/[\0\r\n]/.test(file)
}

export function pathDirectories(env: NodeJS.ProcessEnv) {
  const dirs = (env.PATH ?? '').split(path.delimiter).map(d => d.replace(/^"|"$/g, ''))
  if (!win) dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin')
  return [...new Set(dirs.filter(d => localAbsolute(d) &&
    !(win && /[\\/]Microsoft[\\/]WindowsApps[\\/]?$/i.test(d))))]
}
export const pythonNames = win ? ['python.exe', 'python3.exe', 'py.exe'] : ['python3', 'python']

/** PATH only, no implicit search in the script directory and no shell expansion. */
export async function pythonPath(value: unknown, env = process.env): Promise<Interpreter | Failure> {
  const configured = typeof value === 'string' ? value.trim() : ''
  if (configured) {
    if (!localAbsolute(configured) || configured.length > 2048 ||
        !/^(?:python(?:w)?|pypy|py)(?:\d+(?:\.\d+)*)?(?:\.exe)?$/i.test(path.basename(configured)) ||
        (win && !/\.exe$/i.test(configured)) || !await executable(configured)) {
      return { error: 'interpreter', detail: configured }
    }
    return { path: configured, flags: /^py\.exe$/i.test(path.basename(configured)) ? ['-3'] : [] }
  }
  const dirs = pathDirectories(env)
  for (const name of pythonNames) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name)
      if (await executable(candidate)) return { path: candidate, flags: name === 'py.exe' ? ['-3'] : [] }
    }
  }
  return { error: 'python' }
}
