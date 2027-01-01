import type { EditorSession } from 'orca/frame'

export function start() {
  if (!orca.document) throw new Error('Python Runner needs an Orca document')
  // Leave disk conflicts to Orca's Reload/Overwrite prompt. Combining Python
  // files by concatenation can silently execute two versions of the program.
  return orca.document.session<string>({ debounceMs: 0 })
}

export async function snapshot(doc: EditorSession<string>) {
  const selected = doc.value
  await doc.flush()
  if (selected !== doc.value) throw new Error('conflict')
  return selected
}

export const lineBreak = (text: string) => text.includes('\r\n') ? '\r\n' : '\n'
export const displayText = (text: string) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
export function diskText(model: string, original: string) {
  return (original.startsWith('\uFEFF') ? '\uFEFF' : '') + model.replace(/\n/g, lineBreak(original))
}
