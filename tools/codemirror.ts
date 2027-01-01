import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, drawSelection, dropCursor, highlightActiveLine, highlightActiveLineGutter,
  highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, indentUnit,
  syntaxHighlighting } from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { python } from '@codemirror/lang-python'
import { tags as t } from '@lezer/highlight'

const syntax = HighlightStyle.define([
  { tag: [t.comment], color: 'var(--comment)', fontStyle: 'italic' },
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: 'var(--keyword)' },
  { tag: [t.controlKeyword, t.moduleKeyword], color: 'var(--control)' },
  { tag: [t.name, t.variableName], color: 'var(--variable)' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--property)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--function)' },
  { tag: [t.className, t.typeName, t.namespace, t.standard(t.variableName)], color: 'var(--type)' },
  { tag: [t.self, t.bool, t.null, t.atom], color: 'var(--keyword)' },
  { tag: [t.number], color: 'var(--number)' },
  { tag: [t.string, t.regexp], color: 'var(--string)' },
  { tag: [t.escape, t.special(t.brace), t.meta], color: 'var(--control)' },
  { tag: t.invalid, textDecoration: 'underline wavy var(--error)' }
])

type Options = {
  parent: HTMLElement
  text: string
  readOnly: boolean
  initial: { anchor: number; head: number; scroll: number; left: number }
  change: (text: string) => void
  position: (line: number, col: number, anchor: number, head: number, scroll: number, left: number) => void
}

export function createPythonEditor(options: Options) {
  const wrap = new Compartment()
  const { parent, initial } = options
  let external = false
  const bounded = (n: number) => Math.max(0, Math.min(n, options.text.length))
  function report(view: EditorView) {
    const { anchor, head } = view.state.selection.main
    const line = view.state.doc.lineAt(head)
    options.position(line.number, head - line.from + 1, anchor, head, view.scrollDOM.scrollTop, view.scrollDOM.scrollLeft)
  }
  const extensions = [
    lineNumbers(), foldGutter(), highlightActiveLineGutter(), highlightSpecialChars(), drawSelection(),
    history(), dropCursor(), rectangularSelection(), EditorState.allowMultipleSelections.of(true),
    EditorState.readOnly.of(options.readOnly), EditorView.editable.of(!options.readOnly),
    EditorView.contentAttributes.of({ 'aria-label': 'Python', spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
    EditorState.tabSize.of(4), indentUnit.of('    '), python(), syntaxHighlighting(syntax),
    indentOnInput(), bracketMatching(), closeBrackets(), autocompletion({ activateOnTyping: true }),
    highlightActiveLine(), search({ top: true }), highlightSelectionMatches(), wrap.of([]),
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap,
      ...foldKeymap, ...completionKeymap, indentWithTab]),
    EditorView.updateListener.of(update => {
      if (update.docChanged && !external) options.change(update.state.doc.toString())
      if (update.docChanged || update.selectionSet) report(update.view)
    }),
    EditorView.domEventHandlers({ scroll: (_event, view) => { report(view) } })
  ]
  const view = new EditorView({
    parent, doc: options.text, extensions,
    selection: { anchor: bounded(initial.anchor), head: bounded(initial.head) }
  })
  view.scrollDOM.scrollTop = initial.scroll
  view.scrollDOM.scrollLeft = initial.left
  report(view)
  return {
    focus() { view.focus() },
    refresh() { view.requestMeasure() },
    wrap(enable: boolean) { view.dispatch({ effects: wrap.reconfigure(enable ? EditorView.lineWrapping : []) }) },
    replace(text: string) {
      if (view.state.doc.toString() === text) return
      const { anchor, head } = view.state.selection.main
      const top = view.scrollDOM.scrollTop
      external = true
      try {
        view.setState(EditorState.create({ doc: text, extensions,
          selection: { anchor: Math.min(anchor, text.length), head: Math.min(head, text.length) } }))
        view.scrollDOM.scrollTop = top
        report(view)
      } finally { external = false }
    }
  }
}
