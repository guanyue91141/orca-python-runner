import { spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Chunk, Failure, RunState } from '../shared/protocol.ts'

// Transfer the edited source over stdin as one JSON line. Reading with the
// binary buffer preserves subsequent input() lines, even when piped together.
// No temporary files. Tracebacks show lines from the editor snapshot.
const bufferLauncher = String.raw`import sys, json, os, types, linecache
source = json.loads(sys.stdin.buffer.readline().decode("utf-8"))
sys.argv.pop(0)
name = sys.argv[0]
sys.path[0] = os.path.dirname(name)
module = types.ModuleType("__main__")
module.__file__ = name
module.__builtins__ = __builtins__
sys.modules["__main__"] = module
linecache.cache[name] = (len(source), None, source.splitlines(True), name)
try:
    exec(compile(source, name, "exec", dont_inherit=True), module.__dict__)
except Exception as error:
    import traceback
    error.__traceback__ = error.__traceback__.tb_next
    traceback.print_exception(type(error), error, error.__traceback__)
    sys.exit(1)`

const chunkLimit = 8192
const historyLimit = 256 * 1024
const responseLimit = 48 * 1024

export class Output {
  private items: Chunk[] = []
  private first = 0
  private length = 0

  push(kind: Chunk['kind'], text: string) {
    let at = 0
    while (at < text.length) {
      let end = Math.min(at + chunkLimit, text.length)
      if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--
      const part = text.slice(at, end)
      this.items.push({ kind, text: part })
      this.length += part.length
      at = end
    }
    while (this.length > historyLimit || this.items.length > 1200) {
      this.length -= this.items.shift()!.text.length
      this.first++
    }
  }

  page(cursor: number) {
    const start = Math.max(0, cursor - this.first)
    const chunks: Chunk[] = []
    let index = start, sent = 0
    while (index < this.items.length && sent < responseLimit && chunks.length < 200) {
      const item = this.items[index++]
      sent += item.text.length
      chunks.push(item)
    }
    return { chunks, cursor: this.first + index, skipped: cursor < this.first, more: index < this.items.length }
  }
}

export type Launch = {
  python: string
  flags: string[]
  env: NodeJS.ProcessEnv
  root: string
  cwd: string
  file: string | null
  digest: string | null
  source: string
  saved: boolean
  args: string[]
}

export class Job {
  readonly id = randomUUID()
  readonly began = Date.now()
  readonly child: ChildProcessWithoutNullStreams
  readonly file: string | null
  readonly digest: string | null
  readonly fromBuffer: boolean
  readonly interpreter: string
  readonly output = new Output()
  private listeners = new Set<() => void>()
  ended = 0
  private stopRequested = false
  private exit: number | null = null
  private signal: string | null = null

  constructor(launch: Launch) {
    const { python, flags, root, cwd, file, source, saved, args } = launch
    this.file = file && path.relative(root, file)
    this.digest = launch.digest
    this.fromBuffer = !saved
    this.interpreter = python
    const target = file ?? path.join(root, '__orca_buffer__.py')
    const argv = [...flags, '-u', ...(saved ? [] : ['-c', bufferLauncher]), target, ...args]
    this.child = spawn(python, argv, {
      cwd, shell: false, windowsHide: true, detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...launch.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    })
    const child = this.child
    child.stdout.setEncoding('utf8').on('data', text => this.append('out', text))
    child.stderr.setEncoding('utf8').on('data', text => this.append('err', text))
    child.stdin.on('error', error => {
      if ((error as NodeJS.ErrnoException).code !== 'EPIPE' && !this.stopRequested) this.append('err', error.message)
    })
    child.once('error', error => this.append('err', error.message + '\n'))
    child.once('close', (code, signal) => {
      this.exit = code
      this.signal = signal
      this.ended = Date.now()
      this.notify()
    })
    if (!saved) child.stdin.write(JSON.stringify(source) + '\n', 'utf8')
  }

  private append(kind: Chunk['kind'], text: string) {
    this.output.push(kind, text)
    this.notify()
  }

  private notify() {
    for (const wake of this.listeners) wake()
  }

  snapshot(cursor: number): RunState {
    return {
      id: this.id, file: this.file, digest: this.digest, fromBuffer: this.fromBuffer, interpreter: this.interpreter,
      began: this.began, elapsed: (this.ended || Date.now()) - this.began, running: !this.ended,
      stopped: this.stopRequested, exit: this.exit, signal: this.signal,
      inputOpen: !this.ended && !this.stopRequested && this.child.stdin.writable,
      ...this.output.page(cursor)
    }
  }

  /** Long-poll so an idle input() doesn't spin or exceed Orca's post budget. */
  async read(cursor: number, signal: AbortSignal) {
    const state = this.snapshot(cursor)
    if (state.chunks.length || !state.running || signal.aborted) return state
    await new Promise<void>(resolve => {
      const wake = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', wake)
        this.listeners.delete(wake)
        resolve()
      }
      const timer = setTimeout(wake, 8000)
      signal.addEventListener('abort', wake, { once: true })
      this.listeners.add(wake)
    })
    return this.snapshot(cursor)
  }

  input(line: string | null): Failure | null {
    const stream = this.child.stdin
    if (!stream.writable || this.ended || this.stopRequested || stream.writableNeedDrain) return { error: 'input' }
    if (line === null) stream.end()
    else {
      if (typeof line !== 'string' || line.length > 8192) return { error: 'input' }
      stream.write(line + '\n', 'utf8')
      this.append('in', line + '\n')
    }
    return null
  }

  async stop(): Promise<Failure | null> {
    const { pid } = this.child
    if (this.ended || this.stopRequested || !pid) return null
    this.stopRequested = true
    this.notify()
    const windows = process.platform === 'win32'
    if (windows) {
      // taskkill uses the exact child PID, never an image name or a user's terminal.
      if (this.child.exitCode === null && !this.child.signalCode) {
        await new Promise<void>(resolve => {
          const tool = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
          const kill = spawn(tool, ['/PID', String(pid), '/T', '/F'], {
            stdio: 'ignore', windowsHide: true, shell: false, timeout: 1200
          })
          kill.once('error', () => resolve())
          kill.once('close', () => resolve())
        })
      }
    } else {
      try { process.kill(-pid, 'SIGTERM') } catch { /* Child already exited. */ }
      await new Promise(resolve => setTimeout(resolve, 180))
      if (!this.ended) try { process.kill(-pid, 'SIGKILL') } catch { /* Group already exited. */ }
    }
    if (!this.ended && this.child.exitCode === null && !this.child.signalCode) {
      try {
        if (!this.child.kill('SIGKILL')) throw new Error('stop failed')
      } catch {
        this.stopRequested = false
        return { error: 'stopping' }
      }
    }
    return null
  }
}
