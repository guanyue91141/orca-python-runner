import path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { maxSourceBytes, validArgs, validTab } from '../shared/protocol.ts'
import type { RunRef, StartRequest, StartResult } from '../shared/protocol.ts'
import { localWorkspace, locate, normalize, pythonPath, unchanged, workspaceKey } from './files.ts'
import { Job } from './process.ts'
import { configuredPath, describe, environments, processEnvironment, selectEnvironment } from './environments.ts'

const jobs = new Map<string, Job>()
const starting = new Set<string>()

function prune() {
  for (const [tab, job] of jobs) if (job.ended && Date.now() - job.ended > 10 * 60 * 1000) jobs.delete(tab)
  for (const [tab, job] of jobs) {
    if (jobs.size < 16) break
    if (job.ended) jobs.delete(tab)
  }
}

function find(ref: RunRef) {
  const job = validTab(ref?.tab) && jobs.get(ref.tab)
  return job && job.id === ref.id ? job : undefined
}

async function run(orca: OrcaWorkerApi, request: StartRequest, signal: AbortSignal): Promise<StartResult> {
  if (!validTab(request?.tab) || typeof request.source !== 'string' ||
      (request.original !== undefined && typeof request.original !== 'string') ||
      typeof request.workspace !== 'string') return { error: 'invalid' }
  const { source, original, tab, args, workspace } = request
  if (!validArgs(args)) return { error: 'args' }
  if (Buffer.byteLength(source) > maxSourceBytes ||
      Buffer.byteLength(original ?? '') > maxSourceBytes) return { error: 'size' }
  prune()
  const previous = jobs.get(tab)
  if (starting.has(tab) || (previous && !previous.ended)) return { error: 'busy' }
  if (starting.size + [...jobs.values()].filter(j => !j.ended).length >= 8) return { error: 'limit' }
  starting.add(tab)
  try {
    const location = await localWorkspace(orca, workspace)
    if ('error' in location) return location
    const { root } = location
    const settings = await orca.settings.get()
    const python = await pythonPath(configuredPath(settings, workspace))
    if ('error' in python) return python
    const target = await locate(root, request, signal)
    if ('choices' in target || 'error' in target) return target
    const env = processEnvironment(await describe(root, python.path))
    if (await workspaceKey(orca) !== workspace) return { error: 'moved' }
    if (target.file !== null && !await unchanged(root, target)) return { error: 'missing' }
    signal.throwIfAborted()
    const { file, saved } = target
    const cwd = settings.cwd === 'script' && file ? path.dirname(file) : root
    const job = new Job({ python: python.path, flags: python.flags, env, root, cwd, file, digest: target.digest,
      source: normalize(source), saved, args })
    jobs.set(tab, job)
    return job.snapshot(0)
  } catch (e) {
    return { error: 'launch', detail: e instanceof Error ? e.message : String(e) }
  } finally {
    starting.delete(tab)
  }
}

export default function activate(orca: OrcaWorkerApi) {
  orca.panels.handle('python.context', () => workspaceKey(orca))
  orca.panels.handle('python.environments', (request, { signal }) => environments(orca, request, signal))
  orca.panels.handle('python.select', (request, { signal }) => selectEnvironment(orca, request, signal))
  orca.panels.handle('python.run', (request, { signal }) => run(orca, request, signal))
  orca.panels.handle('python.resume', ({ tab }) => {
    prune()
    return validTab(tab) ? jobs.get(tab)?.snapshot(0) ?? null : null
  })
  orca.panels.handle('python.read', async (ref, { signal }) => {
    const job = find(ref)
    if (!job || !Number.isSafeInteger(ref.cursor) || ref.cursor < 0) return { error: 'expired' } as const
    return job.read(ref.cursor, signal)
  })
  orca.panels.handle('python.stop', async ref => {
    const job = find(ref)
    return job ? job.stop() : { error: 'expired' } as const
  })
  orca.panels.handle('python.input', ref => {
    const job = find(ref)
    return job ? job.input(ref.line) : { error: 'expired' } as const
  })
}

export async function deactivate() {
  await Promise.allSettled([...jobs.values()].map(job => job.stop()))
  jobs.clear()
}
