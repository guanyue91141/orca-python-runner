import { assert, mockEditorHost, test } from 'orca/testing'
import { diskText, displayText, snapshot, start } from './sync.ts'

test('Run flushes pending edits and reads the latest contents', async () => {
  const host = mockEditorHost({ text: 'print(1)' })
  try {
    const doc = await start()
    doc.change('print(2)')
    doc.change('print(3)')
    assert.equal(await snapshot(doc), 'print(3)')
    assert.equal(host.text, 'print(3)')
    doc.dispose()
  } finally { host.dispose() }
})

test('concurrent replacement refuses a stale run and does not concatenate scripts', async () => {
  const host = mockEditorHost({ text: 'print(1)' })
  try {
    const doc = await start()
    doc.change('print(2)')
    host.conflictNext('print(3)')
    await assert.rejects(snapshot(doc))
    assert.equal(doc.value, 'print(3)')
    doc.dispose()
  } finally { host.dispose() }
})

test('host updates and read-only documents retain their contents', async () => {
  const host = mockEditorHost({ text: 'first' }, { readOnly: true })
  try {
    const doc = await start()
    doc.change('ignored')
    assert.equal(await snapshot(doc), 'first')
    host.replace('outside')
    await host.flush()
    assert.equal(doc.value, 'outside')
    doc.dispose()
  } finally { host.dispose() }
})

test('Windows CRLF, Unicode, BOM and final newline round-trip', () => {
  for (const text of ['a\r\nb\r\n', '\uFEFFprint("你好")\r\n', 'one\ntwo', '']) {
    assert.equal(diskText(displayText(text), text), text)
  }
})
