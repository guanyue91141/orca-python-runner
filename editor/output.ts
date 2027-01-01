import type { Chunk, Failure, RunState } from '../shared/protocol.ts'
import { t } from './labels.ts'
import type { Label } from './labels.ts'

export const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

const errors: Record<Failure['error'], Label> = {
  workspace: 'noWorkspace', remote: 'remote', moved: 'moved', python: 'python', interpreter: 'invalidPython',
  size: 'size', args: 'invalidArgs', busy: 'busy', limit: 'limit', missing: 'missing', expired: 'expired',
  input: 'badInput', launch: 'failed', stopping: 'failStop', invalid: 'invalid'
}
export function reason(e: unknown): string {
  if (e && typeof e === 'object' && 'error' in e) {
    const issue = e as Failure
    return [t(errors[issue.error] || 'failed'), issue.detail].filter(Boolean).join(' · ')
  }
  const message = e instanceof Error ? e.message : String(e)
  if (/conflict/i.test(message)) return t('conflict')
  if (/too_large/i.test(message)) return t('size')
  return message
}

export function notice(message = '') {
  el('notice').textContent = message
  el('notice').hidden = !message
}

export function outputPane(resize: (height: number) => void, setVisible: (visible: boolean) => void) {
  const pane = el('console'), log = el('log'), result = el('result'), output = el('output')
  const expand = el('expand'), command = el('command'), empty = el('empty')
  const toggle = el('toggle-output'), sash = el('sash')
  let length = 0
  let clipped = false

  function maximize(enabled: boolean) {
    pane.classList.toggle('expanded', enabled)
    expand.title = t(enabled ? 'restore' : 'expand')
    expand.setAttribute('aria-label', expand.title)
  }
  function show(visible: boolean) {
    pane.hidden = !visible
    if (!visible) maximize(false)
    toggle.setAttribute('aria-expanded', String(visible))
    setVisible(visible)
  }
  function reset() {
    length = 0
    clipped = false
    log.replaceChildren()
    empty.hidden = true
    command.hidden = true
    command.textContent = ''
    command.title = ''
  }
  function status(text: string, state = '', elapsed = '') {
    result.dataset.state = state
    result.textContent = text
    el('elapsed').textContent = elapsed
  }
  function append(chunks: Chunk[], skipped = false) {
    const follow = output.scrollHeight - output.clientHeight - output.scrollTop < 32
    if (skipped) { log.replaceChildren(); length = 0; clipped = true }
    const fragment = document.createDocumentFragment()
    for (const {kind, text} of chunks) {
      const span = document.createElement('span')
      span.className = kind
      // User output is text. Don't let terminal escapes or markup alter the editor.
      span.textContent = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r\n/g, '\n')
      fragment.append(span)
      length += span.textContent.length
    }
    log.append(fragment)
    log.querySelector('.clipped')?.remove()
    while ((length > 256 * 1024 || log.childElementCount > 1200) && log.firstChild) {
      length -= log.firstChild.textContent?.length ?? 0
      log.firstChild.remove()
      clipped = true
    }
    if (clipped) {
      const note = document.createElement('span')
      note.className = 'clipped'
      note.textContent = t('clipped') + '\n'
      log.prepend(note)
    }
    if (follow) output.scrollTop = output.scrollHeight
  }
  function draw(state: RunState, args: string[]) {
    const name = state.file || '__orca_buffer__.py'
    const title = [state.interpreter.split(/[\\/]/).pop()!, name, ...args]
      .map(s => /\s|["']/.test(s) || !s ? JSON.stringify(s) : s).join(' ')
    if (command.hidden) {
      command.textContent = '› ' + title
      command.title = state.interpreter
      command.hidden = false
      if (!state.file) append([{kind: 'in', text: t('temporary') + '\n'}])
    }
    append(state.chunks, state.skipped)
    const elapsed = (state.elapsed / 1000).toFixed(2) + ' s'
    if (state.running) status(t(state.stopped ? 'stopping' : 'running'), 'running', elapsed)
    else if (state.stopped) status(t('stopped'), '', elapsed)
    else status(t('exit') + ' ' + (state.signal || state.exit), state.exit === 0 ? 'done' : 'failed', elapsed)
    el('stdin').hidden = !state.inputOpen
  }
  toggle.onclick = () => show(Boolean(pane.hidden))
  el('hide').onclick = () => show(false)
  el('clear').onclick = () => { reset(); command.hidden = false }
  expand.onclick = () => maximize(!pane.classList.contains('expanded'))
  el('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(log.innerText)
      const old = result.textContent
      result.textContent = t('copied')
      window.setTimeout(() => { if (result.textContent === t('copied')) result.textContent = old }, 1100)
    } catch {
      const range = document.createRange()
      range.selectNodeContents(log)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      notice(t('manualCopy'))
    }
  }
  sash.onpointerdown = event => {
    sash.setPointerCapture(event.pointerId)
    sash.classList.add('active')
  }
  sash.onpointermove = event => {
    if (sash.hasPointerCapture(event.pointerId)) resize(pane.getBoundingClientRect().bottom - event.clientY)
  }
  sash.onlostpointercapture = () => sash.classList.remove('active')
  sash.onkeydown = event => {
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault()
      resize(pane.clientHeight + (event.key === 'ArrowUp' ? 24 : -24))
    }
  }
  status(t('ready'))
  return {
    show, draw,
    start() { reset(); show(true); status(t('preparing'), 'running') },
    cancel() { status(t('ready')); empty.hidden = false },
    fail(error: unknown) {
      show(true)
      el('stdin').hidden = true
      status(t('failed'), 'failed')
      append([{ kind: 'err', text: reason(error) + '\n' }])
    }
  }
}
