import type { HostMethods } from 'orca/host'
import { createPythonEditor } from './codemirror.js'
import { displayText, diskText, snapshot, start } from './sync.ts'
import { t, zh, localize } from './labels.ts'
import { el, notice, outputPane, reason } from './output.ts'
import { environmentPicker } from './environments.ts'
import { maxSourceBytes, validArgs, validTab } from '../shared/protocol.ts'
import type { FileHint, RunRef, RunState, StartRequest } from '../shared/protocol.ts'

type View = { tab: string; anchor: number; head: number; scroll: number; left: number;
  visible: boolean; height: number; args: string; hint: FileHint | null }
type Typography = HostMethods['editor.readTypography']['result']

function newTab() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
}

async function openEditor() {
  const doc = await start()
  localize()
  const api = orca.document!
  const saved = api.getViewState?.() as Partial<View> | null
  const view: View = {
    tab: validTab(saved?.tab) ? saved.tab : newTab(), anchor: saved?.anchor || 0, head: saved?.head || 0,
    scroll: saved?.scroll || 0, left: saved?.left || 0, height: saved?.height || 0,
    visible: !!saved?.visible, args: saved?.args || '', hint: saved?.hint ?? null
  }
  const persist = () => {
    if (!api.setViewState) return
    const data = JSON.stringify(view).length < 16000 ? view : { ...view, args: '', hint: null }
    api.setViewState({ ...data })
  }
  const bar = el('position'), badge = el('badge'), filename = el('filename')
  const run = el<HTMLButtonElement>('run'), stop = el<HTMLButtonElement>('stop')
  const line = el<HTMLInputElement>('line')
  const settings = el<HTMLDialogElement>('preferences'), chooser = el<HTMLDialogElement>('chooser')
  const python = el<HTMLInputElement>('python'), cwd = el<HTMLSelectElement>('cwd')
  const args = el<HTMLTextAreaElement>('args')
  const resize = (height: number) => {
    view.height = Math.max(106, Math.min(innerHeight - 125, height))
    el('console').style.setProperty('--height', view.height + 'px')
    persist()
  }
  const output = outputPane(resize, visible => { view.visible = visible; persist() })
  if (view.height) resize(view.height)
  output.show(view.visible)
  let original = doc.value
  let active: RunRef | undefined
  let pending = false
  let wrap = false
  let runningArgs: string[] = []
  const editor = createPythonEditor({
    parent: el('editor'), text: displayText(original), readOnly: doc.readOnly, initial: view,
    change(text) { doc.change(diskText(text, original)) },
    position(row, col, anchor, head, scroll, left) {
      Object.assign(view, { anchor, head, scroll, left })
      bar.textContent = zh() ? '行 ' + row + '，列 ' + col : 'Ln ' + row + ', Col ' + col
      persist()
    }
  })
  if (doc.readOnly) { badge.hidden = false; badge.textContent = t('readonly') }
  doc.onReplace(text => {
    original = text
    editor.replace(displayText(text))
    editor.wrap(wrap)
  })
  const typography = (style: Typography) => {
    const css = document.body.style
    css.setProperty('--code-font', style.cssFontFamily)
    css.setProperty('--font-size', style.fontSize + 'px')
    css.setProperty('--weight', String(style.fontWeight))
    css.setProperty('--leading', style.lineHeight > 4 ? style.lineHeight + 'px' : String(style.lineHeight || 1.6))
    css.setProperty('--ligatures', style.fontLigatures ? 'normal' : 'none')
    wrap = style.wordWrap === 'on'
    editor.wrap(wrap)
    editor.refresh()
  }
  orca.on('editor.typography.changed', typography)
  void orca.host.call('editor.readTypography').then(typography).catch(() => {})
  const workspace = orca.plugin.request('python.context').catch(() => null)
  const environments = environmentPicker(workspace, () => editor.focus())

  function buttons() {
    run.hidden = !!active
    run.disabled = pending || !!active
    stop.hidden = !active
    stop.disabled = !active
    el<HTMLButtonElement>('settings').disabled = pending || !!active
    environments.button.disabled = pending || !!active
  }
  function display(state: RunState) {
    active = state.running || state.more ? { tab: view.tab, id: state.id } : undefined
    buttons()
    stop.disabled = state.stopped || !state.running
    filename.textContent = state.file || 'Python'
    filename.title = state.file ?? ''
    badge.hidden = !state.fromBuffer && !doc.readOnly
    badge.textContent = t(state.fromBuffer ? 'buffer' : 'readonly')
    output.draw(state, runningArgs)
  }

  async function follow(initial: RunState) {
    let state = initial
    display(state)
    while (active?.id === state.id) {
      // Coalesce fast writers to keep large logs responsive.
      if (state.chunks.length) await new Promise(resolve => setTimeout(resolve, state.more ? 10 : 60))
      if (!active || active.id !== state.id) break
      const page = await orca.plugin.request('python.read', { ...active, cursor: state.cursor }, { timeoutMs: 15000 })
      if ('error' in page) throw page
      state = page
      display(state)
    }
  }

  function choose(files: string[]): Promise<string | undefined> {
    return new Promise(resolve => {
      const list = el('choices')
      list.replaceChildren()
      for (const file of files) {
        const button = document.createElement('button')
        button.textContent = file
        button.onclick = () => chooser.close(file)
        list.append(button)
      }
      chooser.returnValue = ''
      chooser.onclose = () => resolve(chooser.returnValue || undefined)
      el('back').onclick = () => chooser.close('')
      chooser.showModal()
    })
  }

  async function execute() {
    if (pending || active || run.disabled) return
    pending = true
    buttons()
    notice()
    line.value = ''
    output.start()
    try {
      const source = await snapshot(doc)
      const id = (await workspace) ?? await orca.plugin.request('python.context')
      if (!id) throw { error: 'workspace' }
      const bytes = new TextEncoder()
      if (bytes.encode(source).length > maxSourceBytes) throw { error: 'size' }
      runningArgs = view.args ? view.args.split('\n') : []
      const request: StartRequest = { tab: view.tab, workspace: id, source, args: runningArgs }
      if (view.hint) request.hint = view.hint
      if (original !== source && bytes.encode(original).length <= maxSourceBytes) request.original = original
      let result = await orca.plugin.request('python.run', request)
      if ('choices' in result) {
        const file = await choose(result.choices)
        if (!file) { output.cancel(); return }
        if (doc.value !== source) throw new Error('conflict')
        result = await orca.plugin.request('python.run', { ...request, file })
      }
      if ('error' in result) throw result
      if ('choices' in result) throw { error: 'missing' }
      view.hint = result.file && result.digest ? { file: result.file, digest: result.digest, workspace: id } : null
      persist()
      pending = false
      await follow(result)
    } catch (error) {
      active = undefined
      output.fail(error)
    } finally { pending = false; buttons() }
  }

  run.onclick = execute
  stop.onclick = async () => {
    if (!active || stop.disabled) return
    stop.disabled = true
    try {
      const error = await orca.plugin.request('python.stop', active)
      if (error) throw error
    } catch (e) { notice(reason(e)); stop.disabled = false }
  }
  async function input(text: string | null) {
    if (!active) return
    try {
      const error = await orca.plugin.request('python.input', { ...active, line: text })
      if (error) throw error
      if (text === null) el('stdin').hidden = true
      else { if (line.value === text) line.value = ''; line.focus() }
    } catch (e) { notice(reason(e)) }
  }
  el('send').onclick = () => input(line.value)
  el('eof').onclick = () => input(null)
  line.onkeydown = event => {
    if (event.isComposing) return
    // The isolated desktop frame can consume Enter before form submission.
    if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) void input(line.value) }
    if (event.ctrlKey && event.key === 'd') { event.preventDefault(); void input(null) }
  }
  document.addEventListener('keydown', event => {
    if (settings.open || chooser.open || environments.panel.open || event.isComposing || event.repeat) return
    const launch = (event.key === 'F5' && event.ctrlKey && !event.shiftKey) ||
      (event.key === 'Enter' && event.metaKey)
    const cancel = event.key === 'F5' && event.shiftKey
    if (!launch && !cancel) return
    event.preventDefault()
    event.stopPropagation()
    if (launch) void execute()
    else stop.click()
  }, true)

  el('settings').onclick = async () => {
    try {
      const values = await orca.settings.get()
      python.value = String(values.interpreter || '')
      cwd.value = values.cwd === 'script' ? 'script' : 'workspace'
      args.value = view.args
      settings.showModal()
    } catch (error) { notice(reason(error)) }
  }
  el('cancel').onclick = () => settings.close()
  args.oninput = () => args.setCustomValidity('')
  python.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); el('save').click() }
  }
  el('save').onclick = async () => {
    if (!validArgs(args.value.split('\n'))) {
      args.setCustomValidity(t('invalidArgs'))
      args.reportValidity()
      return
    }
    try {
      await orca.settings.set('interpreter', python.value.trim())
      await orca.settings.set('cwd', cwd.value)
      void environments.refresh()
      view.args = args.value
      persist()
      notice()
      settings.close()
      editor.focus()
    } catch (e) { settings.close(); notice(reason(e)) }
  }
  if (validTab(saved?.tab)) {
    try {
      const state = await orca.plugin.request('python.resume', { tab: view.tab })
      if (state) {
        runningArgs = view.args ? view.args.split('\n') : []
        void follow(state).catch(e => { active = undefined; buttons(); output.fail(e) })
      }
    } catch (e) { notice(reason(e)) }
  }
  buttons()
}

void openEditor().catch(e => { notice(reason(e)); console.error(reason(e)) })
