import type { Environment, EnvironmentState } from '../shared/protocol.ts'
import { environmentKey } from '../shared/protocol.ts'
import { t } from './labels.ts'
import { el, reason } from './output.ts'

function label(info: Environment) {
  const version = info.version ? ' ' + info.version : ''
  const name = info.kind === 'conda' ? info.name + ' · Conda' : info.name
  return 'Python' + version + (name ? ' (' + name + ')' : '')
}

export function environmentPicker(workspace: Promise<string | null>, focus: () => void) {
  const button = el<HTMLButtonElement>('environment'), caption = el('env-name')
  const panel = el<HTMLDialogElement>('environments'), filter = el<HTMLInputElement>('env-filter')
  const list = el('env-list'), message = el('env-message')
  const manual = el<HTMLButtonElement>('env-manual'), reset = el<HTMLButtonElement>('env-default')
  const refresh = el<HTMLButtonElement>('env-refresh'), apply = el<HTMLButtonElement>('env-apply')
  let state: EnvironmentState | undefined
  let rows: Environment[] = []
  let index = -1, revision = 0
  let custom = false, saving = false, waiting = false
  const getId = async () => {
    const id = (await workspace) ?? await orca.plugin.request('python.context')
    if (!id) throw { error: 'workspace' }
    return id
  }
  function status(value: EnvironmentState) {
    state = value
    caption.textContent = value.current ? label(value.current) : t(value.selected ? 'missingEnv' : 'pickEnv')
    button.classList.toggle('unavailable', !value.current)
    button.title = [t('pickEnv'), value.current?.path || value.selected, t(value.selected ? 'currentWorkspace' : 'defaultEnv')]
      .filter(Boolean).join('\n')
    button.setAttribute('aria-label', t('pickEnv') + ' · ' + caption.textContent)
    reset.title = value.fallback || t('defaultPython')
    reset.disabled = !value.selected
  }
  function note(text = '', error = false) {
    message.hidden = !text
    message.classList.toggle('err', error)
    message.textContent = text
  }
  function highlight(i: number) {
    list.children[index]?.classList.remove('highlight')
    index = i
    const element = list.children[i]
    if (!element) { filter.removeAttribute('aria-activedescendant'); return }
    element.classList.add('highlight')
    filter.setAttribute('aria-activedescendant', element.id)
    element.scrollIntoView({ block: 'nearest' })
  }
  function render() {
    list.replaceChildren()
    highlight(-1)
    if (custom || waiting || !state) return
    const query = filter.value.trim().toLowerCase()
    rows = state.options.filter(o => [o.name, o.kind, o.path, label(o)].join(' ').toLowerCase().includes(query))
    note(rows.length ? '' : t('noMatches'))
    const current = state.current?.path
    for (const [i, option] of rows.entries()) {
      const active = current === option.path
      const item = document.createElement('button')
      item.id = 'env-option-' + i
      item.tabIndex = -1
      item.setAttribute('role', 'option')
      item.setAttribute('aria-selected', String(active))
      item.title = option.path
      const tick = document.createElement('span'), title = document.createElement('strong')
      const detail = document.createElement('small'), tag = document.createElement('span')
      tick.className = 'check'
      tick.textContent = active ? '✓' : ''
      title.textContent = label(option)
      detail.textContent = option.path
      detail.dir = 'ltr'
      tag.className = 'env-type'
      const kind = option.kind === 'system' ? t('globalEnv') : option.kind === 'conda' ? 'Conda' : option.kind
      tag.textContent = [option.project ? t('projectEnv') : '', kind, option.path === state.fallback ? t('defaultEnv') : '']
        .filter(Boolean).join(' · ')
      item.append(tick, title, tag, detail)
      item.onclick = () => void pick(option.path)
      list.append(item)
    }
    if (rows.length) highlight(Math.max(0, rows.findIndex(row => row.path === current)))
  }
  async function load(all = false) {
    const token = ++revision
    if (all) {
      waiting = true
      note(t('readingEnv'))
      rows = []
      render()
    }
    try {
      const result = await orca.plugin.request('python.environments', { workspace: await getId(), list: all })
      if (token !== revision) return
      if ('error' in result) throw result
      status(result)
      if (all) { waiting = false; if (!custom) render() }
    } catch (error) {
      if (token !== revision) return
      button.title = reason(error)
      if (all) { waiting = false; if (!custom) note(button.title, true) }
    }
  }
  function manualMode(enabled: boolean) {
    custom = enabled
    filter.value = ''
    filter.placeholder = t(custom ? 'manualPath' : 'filterEnv')
    filter.setAttribute('aria-label', filter.placeholder)
    filter.setAttribute('aria-expanded', String(!enabled))
    manual.textContent = t(enabled ? 'backEnv' : 'enterPath')
    reset.hidden = refresh.hidden = list.hidden = enabled
    apply.hidden = !enabled
    note()
    highlight(-1)
    filter.focus()
    if (!enabled) void load(true)
  }
  async function pick(path: string) {
    if (saving) return
    saving = true
    waiting = false
    ++revision
    panel.setAttribute('aria-busy', 'true')
    try {
      const value = await orca.plugin.request('python.select', { workspace: await getId(), path })
      if ('error' in value) throw value
      status(value)
      panel.close()
      focus()
    } catch (error) {
      note(reason(error), true)
      filter.focus()
    } finally {
      saving = false
      panel.removeAttribute('aria-busy')
    }
  }
  button.onclick = () => {
    panel.showModal()
    button.setAttribute('aria-expanded', 'true')
    manualMode(false)
  }
  panel.onclose = () => {
    button.setAttribute('aria-expanded', 'false')
    if (waiting) { waiting = false; void load() }
  }
  panel.oncancel = event => { if (saving) event.preventDefault() }
  panel.onclick = event => {
    if (event.target !== panel || saving) return
    const rect = panel.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) panel.close()
  }
  el('env-close').onclick = () => { if (!saving) panel.close() }
  refresh.onclick = () => void load(true)
  manual.onclick = () => manualMode(!custom)
  reset.onclick = () => void pick('')
  apply.onclick = () => {
    if (filter.value.trim()) void pick(filter.value)
    else { note(t('manualPath'), true); filter.focus() }
  }
  filter.oninput = () => { if (!custom) render(); else note() }
  filter.onkeydown = event => {
    if (event.isComposing || saving) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (custom) apply.click()
      else if (rows[index]) void pick(rows[index].path)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      panel.close()
    } else if (!custom && rows.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault()
      highlight((index + (event.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length)
    }
  }
  void workspace.then(id => {
    orca.settings.onDidChange?.(({ key }) => {
      if (saving || !(key === 'interpreter' || (id && key === environmentKey(id)))) return
      void load(panel.open && !custom)
    })
  })
  void load()
  return { button, panel, refresh: () => load() }
}
