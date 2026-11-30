import { expect, it } from 'vitest'
import { deliveredFiles, previewLink } from '../src/model/file-preview.ts'
import { toPlain } from '../src/model/plain.ts'
import { messageEntry } from './fixtures/frames.ts'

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
  return [{ ...wire, payload: toPlain(wire.payload) }]
}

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
  expect(deliveredFiles([{ ...wire, payload: toPlain(wire.payload) }])).toEqual([])
  expect(previewLink('/etc/private.pdf', [])).toEqual({ kind: 'missing', label: 'private.pdf' })
})

it('rejects ambiguous names and does not turn web links or arbitrary schemes into files', () => {
  const files = deliveredFiles(entries([file(), { ...file('sha256:two'), id: 'file-two' }]))
  expect(previewLink('report.pdf', files)).toEqual({ kind: 'missing', label: 'report.pdf' })
  expect(previewLink('https://example.org/report.pdf', files)).toEqual({
    kind: 'web',
    url: 'https://example.org/report.pdf',
  })
  expect(previewLink('javascript:alert(1)', files)).toBeNull()
  expect(previewLink('#other-anchor', files)).toBeNull()
})
