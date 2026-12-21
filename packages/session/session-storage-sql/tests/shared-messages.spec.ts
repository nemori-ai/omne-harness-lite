import { expect, it } from 'vitest'
import { blobDigest, canonicalText } from '../src/codec.ts'
import { readEntryText, writeEntryText } from '../src/entry-codec.ts'
import { maintainModelView } from '../src/worker/commit-write.ts'
import {
  readHistoryEntryText,
  readSharedEntry,
  sharedBodyDigests,
  sharedEntryText,
} from '../src/worker/shared-messages.ts'
import { storeSharedBlob } from '../src/worker/shared-blobs.ts'
import { migratedPort } from './fixtures/sqlite-storage.ts'

const message = {
  role: 'compaction',
  id: 'msg_abcdefghijklmnopqrstuv',
  blocks: [
    {
      kind: 'text',
      id: 'summary',
      text: 'one retained body',
      visibility: { toModel: true, toHuman: true },
    },
  ],
  covers: { from: '1', to: '2' },
  retained: [],
  derivation: { owner: 'service', record: 'task', revision: '1', digest: 'result' },
}
const entry = readEntryText(
  JSON.stringify({
    id: '4',
    revision: '3',
    kind: 'message.compaction',
    body: { message: JSON.parse(canonicalText(message)) },
  }),
)

it('uses the same custody body in the adopted log entry and current model view', () => {
  const { port } = migratedPort()
  const payload = canonicalText({ outcome: { kind: 'completed', message } })
  storeSharedBlob(port, 'tenant', {
    digest: blobDigest(payload),
    media: 'application/json',
    payload,
  })
  const stored = sharedEntryText(port, 'tenant', entry)
  expect(stored).not.toContain('one retained body')
  expect(readSharedEntry(port, 'tenant', stored)).toEqual(entry)
  expect(maintainModelView(port, 'tenant', 'session', 'initial', [entry])).toBe('epoch:4')
  const rows = port.execute('SELECT message FROM sl_model_view').rows
  expect(rows).toEqual([[blobDigest(canonicalText(message))]])
  expect(port.execute('SELECT COUNT(*) FROM sl_blob').rows).toEqual([[2n]])
})

it('refuses adoption when the complete received body has not been retained', () => {
  const { port } = migratedPort()
  expect(() => sharedEntryText(port, 'tenant', entry)).toThrow('durable custody')
})

it('keeps the stored text of an entry that names no shared body, without re-encoding it', () => {
  const { port } = migratedPort()
  const plain = readEntryText(
    JSON.stringify({
      id: '1',
      revision: '2',
      kind: 'message.user',
      body: { role: 'user', content: [{ type: 'text', text: 'hello' }] },
    }),
  )
  const stored = writeEntryText(plain)
  expect(readHistoryEntryText(port, 'tenant', stored)).toBe(stored)
  const spaced = JSON.stringify(JSON.parse(stored), null, 2)
  expect(readHistoryEntryText(port, 'tenant', spaced)).toBe(spaced)
})

it('reads the shared body back into the history text of an entry that names one', () => {
  const { port } = migratedPort()
  const payload = canonicalText({ outcome: { kind: 'completed', message } })
  storeSharedBlob(port, 'tenant', {
    digest: blobDigest(payload),
    media: 'application/json',
    payload,
  })
  const stored = sharedEntryText(port, 'tenant', entry)
  expect(stored).toContain('"messageBody"')
  const history = readHistoryEntryText(port, 'tenant', stored)
  expect(history).toBe(writeEntryText(entry))
  expect(readEntryText(history)).toEqual(entry)
})

it('extracts each shared body digest once and ignores entries without one', () => {
  expect(sharedBodyDigests('{"entry":1}')).toEqual([])
  const digest = blobDigest('body')
  expect(sharedBodyDigests(`{"messageBody":"${digest}","other":"${digest}"}`)).toEqual([digest])
})
