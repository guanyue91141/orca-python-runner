/** A tab remembers a matching local file without storing its text in view state. */
export type FileHint = { file: string; digest: string; workspace: string }
export type StartRequest = {
  tab: string
  workspace: string
  source: string
  original?: string
  file?: string
  hint?: FileHint
  args: string[]
}
export type RunRef = { tab: string; id: string }
export type Chunk = { kind: 'out' | 'err' | 'in'; text: string }
export type RunState = {
  id: string
  file: string | null
  digest: string | null
  fromBuffer: boolean
  interpreter: string
  began: number
  elapsed: number
  running: boolean
  stopped: boolean
  inputOpen: boolean
  exit: number | null
  signal: string | null
  cursor: number
  chunks: Chunk[]
  skipped: boolean
  more: boolean
}
export type Failure = {
  error: 'workspace' | 'remote' | 'moved' | 'python' | 'interpreter' | 'size' | 'args' |
    'busy' | 'limit' | 'missing' | 'expired' | 'input' | 'launch' | 'stopping' | 'invalid'
  detail?: string
}
export type StartResult = RunState | Failure | { choices: string[] }

declare module 'orca' {
  interface PluginRequests {
    'python.context': { output: string | null }
    'python.run': { input: StartRequest; output: StartResult }
    'python.resume': { input: { tab: string }; output: RunState | null }
    'python.read': { input: RunRef & { cursor: number }; output: RunState | Failure }
    'python.stop': { input: RunRef; output: Failure | null }
    'python.input': { input: RunRef & { line: string | null }; output: Failure | null }
  }
}

export const maxSourceBytes = 400 * 1024

export function validTab(tab: unknown): tab is string {
  return typeof tab === 'string' && /^[a-f0-9]{32}$/.test(tab)
}

export function validArgs(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 128 &&
    value.every(s => typeof s === 'string' && !s.includes('\0')) &&
    value.join(' ').length <= 8192
}
