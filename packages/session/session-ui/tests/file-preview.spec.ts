import { expect, it } from 'vitest'
import { deliveredFiles, previewLink, requestedPreviews } from '../src/model/file-preview.ts'
import { entryOf } from '../src/model/content.ts'
import { messageEntry, toolCallBlock } from './fixtures/frames.ts'

const visible = { toHuman: true, toModel: true }
const file = (digest = 'sha256:one', name = 'report.pdf') => ({
  kind: 'file',
  id: 'file',
  name,
  visibility: visible,
  ref: {
    storage: 'media',
    key: 'immutable-one',
    mediaType: 'application/pdf',
    bytes: '42',
    digest,
  },
})
const entries = (
  blocks: ReturnType<typeof file>[],
  role: 'user' | 'assistant' | 'tool' = 'tool',
) => {
  const wire = messageEntry('1', '1', role, blocks)
  return [entryOf(wire)]
}

it('the same bytes delivered under two types open as the one delivered last', () => {
  const typed = (id: string, mediaType: string) => {
    const block = file()
    return { ...block, id, ref: { ...block.ref, key: id, mediaType } }
  }
  const files = deliveredFiles(
    entries([typed('blk_first', 'application/octet-stream'), typed('blk_last', 'text/plain')]),
  )
  for (const href of ['#omne-file/sha256%3Aone/report.pdf', 'report.pdf'])
    expect(previewLink(href, files)).toEqual({ kind: 'file', file: files[1] })
})

it('indexes the serialized tool message projection and resolves its immutable delivery anchor', () => {
  const files = deliveredFiles(entries([file()]))
  expect(previewLink('#omne-file/sha256%3Aone/report.pdf', files)).toEqual({
    kind: 'file',
    file: files[0],
  })
  expect(previewLink('/untrusted/path/report.pdf', files)).toEqual({ kind: 'file', file: files[0] })
  expect(files[0]?.source.content).toEqual(file())
})

it('does not expose hidden, unlabelled visibility or user blocks, and does not grant a filesystem path', () => {
  expect(
    deliveredFiles(entries([{ ...file(), visibility: { toHuman: false, toModel: true } }])),
  ).toEqual([])
  expect(deliveredFiles(entries([file()], 'user'))).toEqual([])
  const noVisibility = file() as Partial<ReturnType<typeof file>>
  delete noVisibility.visibility
  const wire = messageEntry('1', '1', 'tool', [noVisibility as ReturnType<typeof file>])
  expect(deliveredFiles([entryOf(wire)])).toEqual([])
  expect(previewLink('/etc/private.pdf', [])).toEqual({
    kind: 'missing',
    label: 'private.pdf',
    why: 'none',
  })
})

it('rejects ambiguous names and does not turn web links or arbitrary schemes into files', () => {
  const files = deliveredFiles(entries([file(), { ...file('sha256:two'), id: 'file-two' }]))
  expect(previewLink('report.pdf', files)).toEqual({
    kind: 'missing',
    label: 'report.pdf',
    why: 'several',
  })
  expect(previewLink('https://example.org/report.pdf', files)).toEqual({
    kind: 'web',
    url: 'https://example.org/report.pdf',
  })
  expect(previewLink('javascript:alert(1)', files)).toBeNull()
  expect(previewLink('#other-anchor', files)).toBeNull()
})

it('requires a matching tool result and only previews named human-visible new files within the completed read', () => {
  const wire = [
    messageEntry('1', '1', 'assistant', [toolCallBlock('call', 'Files', {})]),
    messageEntry('2', '2', 'tool', [
      { kind: 'tool_result', callId: 'call' },
      { ...file(), presentation: 'preview' },
    ]),
  ]
  const history = wire.map(entryOf)
  expect(requestedPreviews(history, '1', '2')).toHaveLength(1)
  expect(requestedPreviews(history, '2', '2')).toEqual([])
  expect(requestedPreviews(history, '0', '1')).toEqual([])
  expect(requestedPreviews(history.slice(1), '1', '2')).toEqual([])
  for (const change of [
    { presentation: 'publish' },
    { name: '' },
    { visibility: { toHuman: false, toModel: true } },
  ]) {
    const changed = messageEntry('2', '2', 'tool', [
      { kind: 'tool_result', callId: 'call' },
      { ...file(), presentation: 'preview', ...change },
    ])
    expect(requestedPreviews([history[0]!, entryOf(changed)], '1', '2')).toEqual([])
  }
})
