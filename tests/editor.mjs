// Drive the bundled editor with a real browser, worker and Python. Only the Orca
// frame bridge is simulated; use "orca plugin shot" for the desktop host too.
import { chromium } from 'playwright-core'
import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import activate, { deactivate } from '../worker/main.ts'
import { pythonPath } from '../worker/files.ts'

const root = await mkdtemp(path.join(tmpdir(), 'orca-python-ui-'))
const app = 'https://runner.invalid/'
const browser = await chromium.launch(process.env.CHROME_PATH ?
  { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
try {
  const handlers = new Map()
  const prefs = { interpreter: process.env.TEST_PYTHON || '', cwd: 'workspace' }
  const errors = []
  const called = []
  const disk = 'import sys\nprint("original", sys.argv[1:])\n'
  await writeFile(path.join(root, 'hello.py'), disk)
  await mkdir('test-results', { recursive: true })
  activate({
    host: { async call(name) {
      if (name === 'workspace.readContext') return { workspaceId: 'local-id' }
      if (name === 'workspace.list') return { workspaces: [{ id: 'local-id', path: root, hostId: 'local' }] }
      throw Error(name)
    } },
    panels: { handle(method, handler) { handlers.set(method, handler) } },
    settings: { async get() { return prefs }, async set(key, value) { prefs[key] = value } }
  })
  const js = await build({ entryPoints: ['editor/main.ts'], format: 'esm', bundle: true, write: false })
  const resources = new Map([
    [app, ['text/html', await readFile('editor/index.html')]],
    [app + 'styles.css', ['text/css', await readFile('editor/styles.css')]],
    [app + 'main.ts', ['application/javascript', js.outputFiles[0].contents]]
  ])
  const page = await browser.newPage({ viewport: { width: 1024, height: 680 } })
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(String(error)))
  await page.route('**/*', route => {
    const resource = resources.get(route.request().url())
    return resource ? route.fulfill({ contentType: resource[0], body: Buffer.from(resource[1]) }) : route.abort()
  })
  await page.exposeFunction('request', (name, input) => {
    called.push(name)
    return handlers.get(name)(input, { signal: AbortSignal.timeout(12000) })
  })
  await page.exposeFunction('getSettings', () => prefs)
  await page.exposeFunction('setSetting', (key, value) => { prefs[key] = value })
  await page.addInitScript((source) => {
    const doc = {
      value: sessionStorage.source || source, readOnly: false, onReplace() {},
      change(text) { this.value = text; sessionStorage.source = text }, async flush() {}
    }
    window.orca = {
      locale: 'en-US', on() {}, plugin: { request: window.request },
      document: {
        async session() { return doc },
        getViewState() { return JSON.parse(sessionStorage.view || 'null') },
        setViewState(value) { sessionStorage.view = JSON.stringify(value) }
      },
      settings: { get: window.getSettings, set: window.setSetting },
      host: { async call() { return { cssFontFamily: 'monospace', fontSize: 14, fontWeight: '400', lineHeight: 22 } } }
    }
  }, disk)
  const content = page.locator('.cm-content')
  const ready = () => page.waitForSelector('#run:enabled:visible')
  const log = () => page.locator('#log').textContent()
  const hasOutput = text => page.waitForFunction(text => document.querySelector('#log').textContent.includes(text), text)
  async function type(code) {
    await content.click()
    await page.keyboard.press('Control+a')
    await page.keyboard.insertText(code)
  }
  await page.goto(app)
  await ready()
  assert.ok(!called.includes('python.run'), 'Opening a file must not execute any code')
  const run = page.locator('#run')
  const bounds = await run.boundingBox()
  assert.ok(bounds && bounds.y < 32 && bounds.x + bounds.width > 1000)
  await run.click()
  await hasOutput('original []')
  await ready()
  assert.match(await page.locator('#result').innerText(), /Exit 0/)
  assert.equal(await page.locator('#filename').innerText(), 'hello.py')
  console.log('PASS opening is idle, top-right click, file path, successful exit')

  await page.locator('#settings').click()
  await page.locator('#args').fill('one two\n--id\n三')
  await page.locator('#cwd').selectOption('script')
  await page.locator('#options .primary').click()
  await type('import sys\nprint("edited", sys.argv[1:])\nprint(input("name? "))')
  await page.keyboard.press('Control+F5')
  await hasOutput('name?')
  assert.match(await log(), /edited \['one two', '--id', '三'\]/)
  await page.locator('#line').fill('test 输入')
  await page.locator('#line').press('Enter')
  await ready()
  assert.equal((await log()).match(/test 输入/g)?.length, 2)
  assert.equal(await readFile(path.join(root, 'hello.py'), 'utf8'), disk)
  assert.equal(prefs.cwd, 'script')
  console.log('PASS settings, arguments, Ctrl+F5, unsaved edits and Unicode input')

  await type('print("<button>html</button>")\nraise RuntimeError("expected failure")')
  await run.click()
  await hasOutput('RuntimeError: expected failure')
  await ready()
  assert.equal(await page.locator('#log button').count(), 0)
  assert.equal(await page.locator('#result').getAttribute('data-state'), 'failed')
  await page.locator('#expand').click()
  assert.ok(await page.locator('#console').evaluate(e => e.clientHeight > 580))
  await page.locator('#hide').click()
  await page.locator('#toggle-output').click()
  await page.locator('#clear').click()
  assert.equal(await log(), '')
  console.log('PASS escaped output, traceback, expand, hide, restore and clear')

  await type('import time\nprint("long job")\ntime.sleep(60)')
  await run.click()
  await hasOutput('long job')
  await page.reload()
  await hasOutput('long job')
  await page.locator('#stop').click()
  await ready()
  assert.equal(await page.locator('#result').innerText(), 'Stopped')
  assert.equal(called.filter(n => n === 'python.run').length, 4)
  console.log('PASS reopening a running tab reattaches without restarting, then Stop')

  const env = page.locator('#environment')
  const picker = page.locator('#environments')
  const filter = page.locator('#env-filter')
  const box = await env.boundingBox()
  assert.ok(box && box.y > 648 && box.x + box.width > 1000)
  const base = await pythonPath(prefs.interpreter)
  const project = path.join(await realpath(root), '.venv')
  execFileSync(base.path, [...base.flags, '-m', 'venv', '--without-pip', project], { windowsHide: true, timeout: 20000 })
  const executable = path.join(project, ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']))
  await env.click()
  const option = page.locator('#env-list [role=option]').filter({hasText: '.venv'})
  await option.first().waitFor()
  await filter.fill('.venv')
  await filter.press('Enter')
  await picker.waitFor({state: 'hidden'})
  assert.match(await env.innerText(), /\.venv/)
  await type('import sys\nprint("chosen", sys.executable)')
  await run.click()
  await hasOutput('chosen')
  await ready()
  assert.ok((await log()).includes(executable), await log())
  await page.reload()
  await ready()
  await page.waitForFunction(() => document.querySelector('#env-name').textContent.includes('.venv'))
  console.log('PASS bottom-right selection, filter and Enter, real virtualenv run, reload retains selection')

  await env.click()
  await page.locator('#env-refresh').click()
  await page.locator('#env-list [aria-selected=true]').waitFor()
  await filter.fill('zz_no_match_zz')
  assert.equal(await page.locator('#env-list button').count(), 0)
  await page.locator('#env-manual').click()
  await filter.fill('missing python')
  await filter.press('Enter')
  await page.locator('#env-message.err').waitFor()
  assert.ok(await picker.isVisible())
  await filter.fill('"' + base.path + '"')
  await page.locator('#env-apply').click()
  await picker.waitFor({ state: 'hidden' })
  assert.ok((await env.getAttribute('title')).includes(base.path))
  await env.click()
  await page.locator('#env-default:enabled').click()
  await picker.waitFor({ state: 'hidden' })
  assert.equal(Object.entries(prefs).find(([k]) => k.startsWith('pythonEnv.'))[1], '')
  console.log('PASS refresh, no matches, invalid path, quoted manual path and reset to default')

  await page.setViewportSize({ width: 320, height: 480 })
  await env.click()
  await option.first().waitFor()
  assert.ok(await picker.evaluate(e => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().bottom <= innerHeight))
  await filter.press('ArrowDown')
  await filter.press('Escape')
  await picker.waitFor({ state: 'hidden' })
  await type('print("small screen")')
  await run.click()
  await hasOutput('small screen')
  await ready()
  assert.equal(await page.locator('#filename').innerText(), 'hello.py')
  assert.ok(await page.locator('.toolbar').evaluate(e => e.scrollWidth <= e.clientWidth))
  assert.deepEqual(errors, [])
  await page.screenshot({path: 'test-results/compact.png'})
  console.log('PASS compact toolbar, no uncaught page errors')
} finally {
  await deactivate()
  await browser.close()
  assert.equal(path.dirname(root), path.resolve(tmpdir()))
  assert.ok(path.basename(root).startsWith('orca-python-ui-'))
  await rm(root, { force: true, recursive: true, maxRetries: 4 })
}
