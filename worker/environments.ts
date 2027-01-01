import { lstat, opendir, readFile, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { environmentKey } from '../shared/protocol.ts'
import type { Environment, EnvironmentState, Failure } from '../shared/protocol.ts'
import { localAbsolute, localWorkspace, pathDirectories, pythonNames, pythonPath, workspaceKey } from './files.ts'

const win = process.platform === 'win32'
const key = (file: string) => win ? path.normalize(file).toLowerCase() : path.normalize(file)
const bin = win ? 'Scripts' : 'bin'
const python = win ? 'python.exe' : 'python'
const within = (root: string, file: string) => {
  const relative = path.relative(root, file)
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)
}

// Read only small, regular metadata files. Discovery never starts a candidate,
// a shell, a project hook, or an environment manager.
async function metadata(file: string) {
  try {
    const info = await lstat(file)
    if (info.isFile() && info.size <= 65536) return await readFile(file, 'utf8')
  } catch { /* optional */ }
  return ''
}

async function children(dir: string, pattern: RegExp, folders = true, limit = 64) {
  const found: string[] = []
  if (!localAbsolute(dir)) return found
  try {
    let seen = 0
    for await (const item of await opendir(dir)) {
      if ((folders ? item.isDirectory() : item.isFile()) && pattern.test(item.name)) found.push(item.name)
      if (found.length >= limit || ++seen >= (folders ? 512 : 2048)) break
    }
  } catch { /* absent or unreadable */ }
  return found.sort()
}

function versionAt(file: string) {
  const dotted = /(?:^|[\\/])(?:c?python-?)?(\d\.\d{1,2}(?:\.\d+)?)(?:[-\\/]|\.exe$|$)/i.exec(file)
  const compact = /(?:^|[\\/])python(3)(\d{1,2})(?:[\\/]|\.exe$|$)/i.exec(file)
  return dotted?.[1] || (compact ? compact[1] + '.' + compact[2] : '')
}

export async function describe(root: string, file: string): Promise<Environment> {
  const dir = path.dirname(file)
  const prefix = /^(?:bin|scripts)$/i.test(path.basename(dir)) ? path.dirname(dir) : dir
  const venv = await metadata(path.join(prefix, 'pyvenv.cfg'))
  const conda = path.join(prefix, 'conda-meta')
  const isConda = !venv && await lstat(conda).then(info => info.isDirectory(), () => false)
  const kind = venv ? 'venv' : isConda ? 'conda' : /^py\.exe$/i.test(path.basename(file)) ? 'launcher' :
    /[\\/]uv[\\/]python[\\/]/i.test(file) ? 'uv' : /[\\/]\.?pyenv[\\/]/i.test(file) ? 'pyenv' : 'system'
  let version = /^version(?:_info)?\s*=\s*(\d+\.\d+(?:\.\d+)?)/im.exec(venv)?.[1] || ''
  if (isConda) {
    const [record] = await children(conda, /^python-\d+\.\d+.*\.json$/i, false, 1)
    version = record?.match(/^python-(\d+\.\d+(?:\.\d+)?)/i)?.[1] || ''
  }
  if (!version) version = versionAt(file) || versionAt(await realpath(file).catch(() => file))
  if (!version && win && kind === 'system') {
    const dlls = await children(dir, /^python3\d{1,2}\.dll$/i, false, 2)
    if (dlls.length === 1) version = '3.' + dlls[0].slice(7, -4)
  }
  const name = kind === 'venv' || kind === 'conda' || kind === 'pyenv' ? path.basename(prefix) :
    kind === 'uv' ? 'uv' : kind === 'launcher' ? 'py' :
    path.basename(dir) === 'bin' ? path.basename(prefix) + '/bin' : path.basename(dir)
  return { path: file, kind, name, version, project: within(root, file) }
}

/** Align subprocess lookups with the interpreter without sourcing activation scripts. */
export function processEnvironment(info: Environment, base = process.env) {
  const env = { ...base }
  const dir = path.dirname(info.path)
  const prefix = /^(?:bin|scripts)$/i.test(path.basename(dir)) ? path.dirname(dir) : dir
  const dirs = [dir]
  if (info.kind === 'venv') {
    env.VIRTUAL_ENV = prefix
    delete env.PYTHONHOME
  } else {
    delete env.VIRTUAL_ENV
  }
  if (info.kind === 'conda') {
    env.CONDA_PREFIX = prefix
    env.CONDA_DEFAULT_ENV = info.name
    if (win) dirs.push(path.join(prefix, 'Library', 'bin'), path.join(prefix, 'Scripts'))
    delete env.PYTHONHOME
  } else {
    delete env.CONDA_PREFIX
    delete env.CONDA_DEFAULT_ENV
  }
  // Windows environment keys are case-insensitive, JS object keys aren't.
  const pathName = win ? Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH' : 'PATH'
  env[pathName] = [...new Set([...dirs, ...(env[pathName] || '').split(path.delimiter).filter(Boolean)])].join(path.delimiter)
  return env
}

export async function discover(root: string, signal: AbortSignal, env = process.env, home = homedir()) {
  const candidates = new Map<string, string>()
  function add(file: string) {
    if (localAbsolute(file) && candidates.size < 384 && !candidates.has(key(file))) candidates.set(key(file), file)
  }
  function addPrefix(dir: string) {
    if (!localAbsolute(dir)) return
    add(path.join(dir, bin, python))
    if (win) add(path.join(dir, python))
  }
  for (const name of ['.venv', 'venv', '.conda', 'env', '.env']) addPrefix(path.join(root, name))
  for (const prefix of [env.VIRTUAL_ENV, env.CONDA_PREFIX]) if (prefix) addPrefix(prefix)
  const dirs = pathDirectories(env).slice(0, 80)
  for (const exe of pythonNames) for (const dir of dirs) add(path.join(dir, exe))
  const condaParents = win ? [home, env.ProgramData, env.LOCALAPPDATA] : [home, '/opt']
  const condaRoots = condaParents.flatMap(parent => parent && localAbsolute(parent) ?
    ['miniconda3', 'anaconda3', 'miniforge3', 'mambaforge'].map(d => path.join(parent, d)) : [])
  if (env.CONDA_EXE && localAbsolute(env.CONDA_EXE)) condaRoots.push(path.dirname(path.dirname(env.CONDA_EXE)))
  for (const prefix of condaRoots) addPrefix(prefix)
  const registered = await metadata(path.join(home, '.conda', 'environments.txt'))
  for (const row of registered.split(/\r?\n/).slice(0, 64)) addPrefix(row.trim())
  const folders = [
    ...condaRoots.map(dir => path.join(dir, 'envs')), path.join(home, '.conda', 'envs'),
    path.join(home, '.virtualenvs'), path.join(home, '.venvs'),
    path.join(env.PYENV_ROOT || path.join(home, '.pyenv'), 'versions'),
    path.join(home, '.pyenv', 'pyenv-win', 'versions'),
    env.UV_PYTHON_INSTALL_DIR || path.join((win ? env.APPDATA : env.XDG_DATA_HOME) || path.join(home, '.local', 'share'), 'uv', 'python')
  ]
  if (win && env.LOCALAPPDATA) folders.push(path.join(env.LOCALAPPDATA, 'Programs', 'Python'), path.join(env.LOCALAPPDATA, 'Python'))
  if (process.platform === 'darwin') folders.push('/Library/Frameworks/Python.framework/Versions')
  const groups = await Promise.all(folders.map(dir => children(dir, /^[^.]/)))
  groups.forEach((names, i) => names.forEach(name => addPrefix(path.join(folders[i], name))))
  // Check custom-named environments at the project root without scanning subtrees.
  const projectDirs = await children(root, /./, true, 64)
  await Promise.all(projectDirs.filter(name => !['.git', '.hg', '.svn', 'node_modules'].includes(name)).map(async name => {
    const folder = path.join(root, name)
    if (await metadata(path.join(folder, 'pyvenv.cfg'))) addPrefix(folder)
  }))
  const found: Environment[] = []
  const seen = new Set<string>()
  const files = [...candidates.values()]
  for (let offset = 0; offset < files.length && found.length < 80; offset += 20) {
    signal.throwIfAborted()
    const valid = await Promise.all(files.slice(offset, offset + 20).map(file => pythonPath(file, env)))
    for (const result of valid) {
      if ('error' in result) continue
      // Keep two venvs pointing at the same system binary distinct. Collapse
      // python/python3 aliases only within their own directory.
      const id = key(path.dirname(result.path)) + (result.flags.length ? ':py' : '')
      if (seen.has(id)) continue
      seen.add(id)
      found.push(await describe(root, result.path))
    }
  }
  return found.sort((a, b) => Number(b.project) - Number(a.project))
}

type Settings = Record<string, unknown>
function selection(settings: Settings, workspace: string) {
  const value = settings[environmentKey(workspace)]
  return typeof value === 'string' ? value.trim() : ''
}
export function configuredPath(settings: Settings, workspace: string) {
  return selection(settings, workspace) || settings.interpreter
}

type Result = EnvironmentState | Failure
export async function environments(orca: OrcaWorkerApi, request: { workspace: string; list: boolean },
                                   signal: AbortSignal): Promise<Result> {
  if (typeof request?.workspace !== 'string' || typeof request.list !== 'boolean') return { error: 'invalid' }
  const { workspace, list } = request
  const location = await localWorkspace(orca, workspace)
  if ('error' in location) return location
  const root = location.root
  const settings = await orca.settings.get()
  const selected = selection(settings, workspace)
  const fallback = await pythonPath(settings.interpreter)
  const active = selected ? await pythonPath(selected) : fallback
  const options = list ? await discover(location.root, signal) : []
  async function include(file: string) {
    const match = options.find(o => key(o.path) === key(file))
    if (match) return match
    const info = await describe(root, file)
    if (list) options.push(info)
    return info
  }
  const current = 'error' in active ? null : await include(active.path)
  if (list && !('error' in fallback)) await include(fallback.path)
  signal.throwIfAborted()
  if (await workspaceKey(orca) !== workspace) return { error: 'moved' }
  return { selected, current, options, fallback: 'error' in fallback ? '' : fallback.path }
}

export async function selectEnvironment(orca: OrcaWorkerApi, request: { workspace: string; path: string },
                                        signal: AbortSignal): Promise<Result> {
  if (typeof request?.workspace !== 'string' || typeof request.path !== 'string') return { error: 'invalid' }
  const { workspace } = request
  const location = await localWorkspace(orca, workspace)
  if ('error' in location) return location
  const file = request.path.trim().replace(/^"([^"]+)"$/, '$1')
  if (file) {
    const checked = await pythonPath(file)
    if ('error' in checked) return checked
  }
  if (await workspaceKey(orca) !== workspace) return { error: 'moved' }
  signal.throwIfAborted()
  await orca.settings.set(environmentKey(workspace), file)
  return environments(orca, { workspace, list: false }, signal)
}
