import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, realpath } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import activate, { deactivate } from '../worker/main.ts'
import { locate, pythonPath } from '../worker/files.ts'
import { Output } from '../worker/process.ts'
import { environmentKey, maxSourceBytes } from '../shared/protocol.ts'
import { discover, processEnvironment } from '../worker/environments.ts'

const temporary = []
async function sandbox() {
  const root = await mkdtemp(path.join(tmpdir(), 'Orca run 空格 & '))
  temporary.push(root)
  return root
}
const key = () => randomBytes(16).toString('hex')
const signal = new AbortController().signal
function setup(root, overrides = {}) {
  const handlers = new Map()
  const workspace = 'folder:example'
  const row = { id: workspace, path: root, hostId: 'local', ...overrides }
  const settings = { interpreter: process.env.TEST_PYTHON || '', cwd: 'workspace' }
  const host = { call: async (method) => {
    if (method === 'workspace.readContext') return { workspaceId: workspace }
    if (method === 'workspace.list') return { workspaces: [row] }
    throw new Error('Unexpected call ' + method)
  }}
  activate({ host, settings: { get: async () => settings, set: async (k, v) => { settings[k] = v } },
    panels: { handle: (k, fn) => handlers.set(k, fn) } })
  const tab = key()
  const send = async (method, input = {}) =>
    handlers.get('python.' + method)({ tab, ...input }, { signal: AbortSignal.timeout(10000) })
  const run = async (source, options) => send('run', { source, args: [], workspace: await send('context'), ...options })
  async function until(state, ready = s => !s.running && !s.more, tabKey = tab) {
    let output = ''
    const deadline = Date.now() + 10000
    while (true) {
      assert.ok(!state.error && !state.choices, JSON.stringify(state))
      output += state.chunks.map(c => c.text).join('')
      if (ready(state, output)) return { state, output }
      assert.ok(Date.now() < deadline, 'Timed out: ' + output.slice(-300))
      state = await send('read', { tab: tabKey, id: state.id, cursor: state.cursor })
    }
  }
  return { run, send, until, settings, host, tab }
}
afterEach(async () => {
  await deactivate()
  for (const root of temporary.splice(0)) {
    assert.equal(path.dirname(root), path.resolve(tmpdir()))
    assert.match(path.basename(root), /^Orca run 空格 & [a-zA-Z0-9]+$/)
    await rm(root, { recursive: true, force: true, maxRetries: 4 })
  }
})

test('saved script: real __file__, space, Chinese, neighbour import, arguments without shell interpolation', async () => {
  const root = await sandbox()
  const { run, until } = setup(root)
  const folder = path.join(root, '示例 & more')
  await mkdir(folder)
  const source = 'from helper import value\nimport os, sys, json\nprint(json.dumps([os.path.basename(__file__), value, sys.argv[1:], os.getcwd()], ensure_ascii=False))\n'
  await writeFile(path.join(folder, '应用 Test &.py'), source.replaceAll('\n','\r\n'))
  await writeFile(path.join(folder, 'helper.py'), 'value = "本地导入"\n')
  const args = ['two words', '中文', '--name', '$(echo hello)', 'x & y', '"hello"', '']
  const { state, output } = await until(await run(source, { args }))
  assert.equal(state.exit, 0, output)
  assert.equal(state.fromBuffer, false)
  assert.deepEqual(JSON.parse(output), ['应用 Test &.py', '本地导入', args, await realpath(root)])
})

test('unsaved edits: execute the new snapshot with its original path, leave the disk untouched', async () => {
  const root = await sandbox()
  const { run, until, settings, send } = setup(root)
  settings.cwd = 'script'
  const original = 'raise Exception("stale script")\n'
  const folder = path.join(root, 'pkg')
  await mkdir(folder)
  const file = path.join(folder, 'demo.py')
  await writeFile(file, original)
  await writeFile(path.join(folder, 'helper.py'), 'name = "妙"\n')
  const code = 'from helper import name\nimport os,sys\nprint(__name__, os.path.basename(__file__), os.path.basename(os.getcwd()), sys.argv[1], name)\nprint(input("ask > "))'
  const initial = await run(code, { original, args: ['ok'] })
  assert.equal(initial.fromBuffer, true)
  assert.equal(await send('input', { id: initial.id, line: '你好' }), null)
  const { state, output } = await until(initial)
  assert.equal(state.exit, 0, output)
  assert.match(output, /__main__ demo.py pkg ok 妙/)
  assert.match(output, /ask > 你好/)
  assert.equal(await readFile(file, 'utf8'), original)
})

test('tab path hints are checked against the current file and handle mixed line endings', async () => {
  const root = await sandbox()
  const { run, send, until } = setup(root)
  const file = path.join(root, 'mixed.py')
  const source = 'print(1)\nprint(2)\nprint(3)\n'
  await writeFile(file, '\uFEFF' + source.replace('\n', '\r\n'))
  const first = (await until(await run(source))).state
  assert.equal(first.file, 'mixed.py')
  assert.equal(first.fromBuffer, false)
  const hint = { file: first.file, workspace: await send('context'), digest: first.digest }
  const second = await until(await run('print(__file__)', { hint }))
  assert.match(second.output, /mixed\.py/)
  assert.equal(second.state.fromBuffer, true)
  await writeFile(file, 'raise Exception("unexpected")')
  const last = await until(await run('print("new text")', { hint }))
  assert.equal(last.state.file, null)
  assert.equal(last.output.trim(), 'new text')
})

test('interactive script can read input, EOF, stderr and a nonzero exit', async () => {
  const { run, until, send } = setup(await sandbox())
  const started = await run('import sys\ns = input("请输入: ")\nprint("received", s)\nprint("EOF", repr(sys.stdin.read()), file=sys.stderr)\nsys.exit(7)')
  const { state, output } = await until(started, (state, text) => !state.running || text.includes('请输入'))
  assert.match(output, /请输入/)
  await send('input', { id: state.id, line: 'world' })
  await send('input', { id: state.id, line: null })
  const done = await until(await send('read', { id: state.id, cursor: state.cursor }))
  assert.equal(done.state.exit, 7, done.output)
  assert.match(done.output, /received world/)
  assert.match(done.output, /EOF ''/)
})

test('distinct tabs, resume and stop affect only the selected script', async () => {
  const { run, send, until } = setup(await sandbox())
  const source = 'import time\nprint("running")\ntime.sleep(90)'
  const { state: a } = await until(await run(source), (s, out) => !s.running || out.includes('running'))
  assert.ok(a.running)
  const other = key()
  const b = await run(source, { tab: other })
  assert.equal((await run('print(1)')).error, 'busy')
  assert.equal((await send('stop', { id: b.id })).error, 'expired')
  assert.equal((await send('resume')).id, a.id)
  assert.equal(await send('stop', { id: a.id }), null)
  const done = await until(await send('resume'))
  assert.ok(done.state.stopped)
  assert.ok((await send('resume', { tab: other })).running)
  await send('stop', { tab: other, id: b.id })
  await until(await send('resume', { tab: other }), undefined, other)
})

test('two identical files require a choice, changed or outside file is not accepted', async () => {
  const root = await sandbox()
  const { run, until } = setup(root)
  const code = 'print(__file__)'
  for (const file of ['a.py','b.py']) await writeFile(path.join(root, file), code)
  const result = await run(code)
  assert.deepEqual(result.choices, ['a.py', 'b.py'])
  assert.equal((await run(code, { file: '../a.py' })).error, 'missing')
  await writeFile(path.join(root, 'b.py'), 'print("different")')
  assert.equal((await run(code, { file: 'b.py' })).error, 'missing')
  assert.match((await until(await run(code, { file: 'a.py' }))).output, /a\.py/)
})

test('scanning skips external directory links, non-Python files and environment trees', async () => {
  const root = await sandbox()
  const external = await sandbox()
  const source = 'print("not this one")'
  await writeFile(path.join(external, 'external.py'), source)
  await symlink(external, path.join(root, 'outside'), 'junction')
  await mkdir(path.join(root, '.venv'))
  await writeFile(path.join(root, '.venv', 'script.py'), source)
  await writeFile(path.join(root, 'other.txt'), source)
  assert.equal((await locate(root, { source }, signal)).file, null)
  assert.equal((await locate(root, { source, file: 'outside/external.py' }, signal)).error, 'missing')
})

test('no local execution for remote, ambiguous or switched workspaces', async () => {
  const root = await sandbox()
  const { run, host } = setup(root, { hostId: 'ssh:machine' })
  assert.equal((await run('print(0)')).error, 'remote')
  assert.equal((await run('print(0)', { workspace: 'different' })).error, 'moved')
  host.call = async method => method === 'workspace.list' ?
    {workspaces: [{id: 'folder:example'}, {id: 'folder:example'}]} : {workspaceId:'folder:example'}
  assert.equal((await run('print(0)')).error, 'workspace')
})

test('invalid executable, arguments, oversized code and stale handles fail before spawning', async () => {
  const root = await sandbox()
  const { run, send, settings } = setup(root)
  settings.interpreter = 'python -c whoops'
  assert.equal((await run('print(0)')).error, 'interpreter')
  assert.equal((await pythonPath(path.join(root, 'unknown.exe'))).error, 'interpreter')
  assert.equal((await run('print(0)', { args: ['\0'] })).error, 'args')
  assert.equal((await run('a'.repeat(maxSourceBytes+1))).error, 'size')
  assert.equal((await send('read', {id: 'stale', cursor:0})).error, 'expired')
  assert.equal((await send('input', {id: 'stale', line:'ignored'})).error, 'expired')
  assert.equal((await send('resume')), null)
})

test('buffer traceback includes the actual line and no bootstrap frame', async () => {
  const { run, until } = setup(await sandbox())
  const { state, output } = await until(await run('print("here")\nraise ValueError("oops")\n'))
  assert.notEqual(state.exit, 0)
  assert.match(output, /line 2/)
  assert.match(output, /raise ValueError/)
  assert.doesNotMatch(output, /<string>/)
})

test('large output has a bounded, paginated tail with no broken surrogate pairs', async () => {
  const out = new Output()
  out.push('out', 'a' + '📘'.repeat(180000))
  let page = out.page(0)
  assert.ok(page.skipped)
  let all = ''
  for (;;) {
    assert.ok(page.chunks.length <= 200)
    for (const chunk of page.chunks) {
      assert.ok(chunk.text.isWellFormed())
      all += chunk.text
    }
    if (!page.more) break
    page = out.page(page.cursor)
  }
  assert.ok(all.length <= 256 * 1024)
  assert.ok(all.endsWith('📘'))
})

test('Python syntax errors are returned on stderr without retrying the program', async () => {
  const { run, send, until } = setup(await sandbox())
  const { state, output } = await until(await run('if True print(1)'))
  assert.equal(state.exit, 1)
  assert.match(output, /SyntaxError/)
  await delay(10)
  assert.ok((await send('resume')).chunks.some(c => c.kind === 'err'))
})

const win = process.platform === 'win32'
const executable = win ? 'python.exe' : 'python'
const envBin = win ? 'Scripts' : 'bin'

test('environment list detects project venv, named venv and registered Conda by metadata without executing them', async () => {
  const root = await sandbox()
  const home = await sandbox()
  const prefix = path.join(home, 'my envs', 'science')
  const meta = path.join(prefix, 'conda-meta')
  await mkdir(meta, { recursive: true })
  await mkdir(path.join(home, '.conda'))
  await writeFile(path.join(home, '.conda', 'environments.txt'), prefix + '\nrelative\n' + prefix)
  await writeFile(path.join(meta, 'python-3.11.8-build_0.json'), '{}')
  const condaBin = win ? prefix : path.join(prefix, 'bin')
  await mkdir(condaBin, { recursive: true })
  await writeFile(path.join(condaBin, executable), 'invalid stub', { mode: 0o755 })
  const envs = ['.venv', '虚拟环境']
  for (const name of envs) {
    const folder = path.join(root, name)
    await mkdir(path.join(folder, envBin), { recursive: true })
    await writeFile(path.join(folder, 'pyvenv.cfg'), 'version_info = 3.13.2.final.0\n')
    await writeFile(path.join(folder, envBin, executable), 'invalid stub', { mode: 0o755 })
  }
  const options = await discover(root, signal, { PATH: condaBin, CONDA_PREFIX: prefix }, home)
  assert.deepEqual(options.filter(row => row.project).map(row => row.name), envs)
  assert.ok(options.slice(0, 2).every(row => row.kind === 'venv' && row.version === '3.13.2'))
  const conda = options.filter(row => row.kind === 'conda' && row.name === 'science')
  assert.equal(conda.length, 1)
  assert.equal(conda[0].version, '3.11.8')
  const env = processEnvironment(conda[0], { PATH: condaBin, PYTHONHOME: home, VIRTUAL_ENV: 'old' })
  assert.equal(env.CONDA_PREFIX, prefix)
  assert.equal(env.CONDA_DEFAULT_ENV, 'science')
  assert.ok(!env.VIRTUAL_ENV && !env.PYTHONHOME)
})

test('choosing a real virtualenv sets sys.executable, the environment and child PATH for that workspace only', async () => {
  const root = await realpath(await sandbox())
  const prefix = path.join(root, '.venv')
  const base = await pythonPath(process.env.TEST_PYTHON)
  assert.ok(base.path)
  execFileSync(base.path, [...base.flags, '-m', 'venv', '--without-pip', prefix], { windowsHide: true, timeout: 20000 })
  const selected = path.join(prefix, envBin, executable)
  const { run, send, until, settings, host } = setup(root)
  const workspace = await send('context')
  const listed = await send('environments', { workspace, list: true })
  assert.equal(listed.options[0].path, selected)
  assert.equal(listed.options[0].kind, 'venv')
  const saved = await send('select', { workspace, path: '"' + selected + '"' })
  assert.equal(saved.current.path, selected)
  assert.equal(saved.selected, selected)
  const { output, state } = await until(await run('import os,sys,shutil,json\nprint(json.dumps([sys.executable,sys.prefix,os.getenv("VIRTUAL_ENV"),shutil.which("python")]))'))
  assert.equal(state.exit, 0, output)
  const actual = JSON.parse(output)
  assert.deepEqual(actual.slice(0, 3), [selected, prefix, prefix])
  assert.equal(path.relative(selected, actual[3]), '')
  assert.equal(settings[environmentKey(workspace)], selected)
  const call = host.call
  host.call = async name => name === 'workspace.list' ?
    { workspaces: [{ id: 'other', path: root, hostId: 'local' }] } : { workspaceId: 'other' }
  const other = await send('context')
  const after = await send('environments', { workspace: other, list: false })
  assert.equal(after.selected, '')
  assert.equal(after.current.path, base.path)
  assert.equal((await send('select', { workspace, path: '' })).error, 'moved')
  host.call = call
  assert.equal((await send('environments', { workspace, list: false })).current.path, selected)
  const reset = await send('select', { workspace, path: '' })
  assert.equal(reset.selected, '')
  assert.equal(reset.current.path, base.path)
})

test('a missing or invalid interpreter never silently falls back, remote workspaces cannot change local choices', async () => {
  const root = await sandbox()
  const { run, send, settings } = setup(root)
  const workspace = await send('context')
  const gone = path.join(root, 'deleted', executable)
  settings[environmentKey(workspace)] = gone
  assert.equal((await send('environments', { workspace, list: false })).current, null)
  for (const file of [gone, 'python -m', '../python', '//server/python.exe', 'nul\0python']) {
    assert.equal((await send('select', { workspace, path: file })).error, 'interpreter')
  }
  assert.equal(settings[environmentKey(workspace)], gone)
  assert.equal((await run('print("wrong interpreter")')).error, 'interpreter')
  const remote = setup(root, { hostId: 'ssh:other' })
  assert.equal((await remote.send('environments', { workspace, list: true })).error, 'remote')
  assert.equal((await remote.send('select', { workspace, path: '' })).error, 'remote')
})
