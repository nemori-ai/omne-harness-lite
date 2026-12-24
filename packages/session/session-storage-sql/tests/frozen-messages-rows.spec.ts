import { expect, it } from 'vitest'
import type { HistoryEntry } from '@omne-harness/session-contract'
import { blobDigest, canonicalText, encodeValue } from '../src/codec.ts'
import { HANDLERS } from '../src/materials.ts'
import { modelViewPrefix } from '../src/model-view-identity.ts'
import { maintainModelView, writeEntries } from '../src/worker/commit-write.ts'
import readFrozenMessages from '../src/worker/read-frozen-messages.ts'
import { storeSharedBlob } from '../src/worker/shared-blobs.ts'
import { PAGE_ROWS } from '../src/worker/support.ts'
import { tree } from './fixtures/session-scenario.ts'
import { migratedPort } from './fixtures/sqlite-storage.ts'

const PARTS = 23
const MESSAGES = 10
const VISIBLE = { toModel: true, toHuman: true }

const reply = (at: number) => ({
  id: 'msg_abcdefghijklmnopqrstuv',
  role: 'assistant',
  blocks: Array.from({ length: PARTS }, (_, part) => ({
    kind: 'text',
    id: `part-${part}`,
    visibility: VISIBLE,
    text: `${at}:${part}:`.padEnd(5_000, 'x'),
  })),
})

// Every long text of a message is a row of its own, and a cold read opens each of them.
it('reads back a page of messages of many long parts within the rows it may take', () => {
  const { port, db } = migratedPort()
  try {
    const entries = Array.from({ length: MESSAGES }, (_, at) => {
      const message = reply(at)
      const payload = canonicalText(message)
      const media = 'application/json'
      storeSharedBlob(port, 't', { digest: blobDigest(payload), media, payload })
      return {
        id: String(at + 1),
        revision: String(at + 1),
        kind: 'message.assistant',
        payload: tree({ message }),
      } as unknown as HistoryEntry
    })
    writeEntries(port, 't', 's', entries)
    const epoch = maintainModelView(port, 't', 's', 'epoch:0', entries)
    let rows = 0
    const counted = {
      ...port,
      execute(...asked: Parameters<typeof port.execute>) {
        const result = port.execute(...asked)
        rows += result.rows.length
        return result
      },
    }
    const frozenEpoch = `${modelViewPrefix('t', 's')}${epoch ?? 'epoch:0'}`
    const named = entries.map(entry => entry.id as string)
    const read = readFrozenMessages.read(
      encodeValue({ tenant: 't', session: 's', entries: named, frozenEpoch }),
      counted as never,
    )
    expect(read).toEqual({
      kind: 'read',
      output: {
        kind: 'messages',
        messages: named.map((entry, at) => ({ entry, payload: canonicalText(reply(at)) })),
        rest: [],
      },
    })
    const limit = HANDLERS.find(item => item.handler === 'session.frozen-messages')!.maxRowsRead!
    expect(rows).toBeGreaterThan(MESSAGES * PARTS)
    expect((rows / MESSAGES) * PAGE_ROWS).toBeLessThanOrEqual(limit)
  } finally {
    db.close()
  }
})

it('gives as much as one page holds, and names what is left', () => {
  const { port, db } = migratedPort()
  try {
    const long = (at: number) => ({
      ...reply(at),
      blocks: [{ kind: 'text', id: 'said', visibility: VISIBLE, text: 'x'.repeat(900_000) + at }],
    })
    const entries = Array.from({ length: 7 }, (_, at) => {
      const payload = canonicalText(long(at))
      storeSharedBlob(port, 't', {
        digest: blobDigest(payload),
        media: 'application/json',
        payload,
      })
      return {
        id: String(at + 1),
        revision: String(at + 1),
        kind: 'message.assistant',
        payload: tree({ message: long(at) }),
      } as unknown as HistoryEntry
    })
    writeEntries(port, 't', 's', entries)
    const epoch = maintainModelView(port, 't', 's', 'epoch:0', entries)
    const read = readFrozenMessages.read(
      encodeValue({
        tenant: 't',
        session: 's',
        entries: entries.map(entry => entry.id as string),
        frozenEpoch: `${modelViewPrefix('t', 's')}${epoch ?? 'epoch:0'}`,
      }),
      port as never,
    )
    if (read.kind !== 'read') throw new Error(JSON.stringify(read))
    const { messages, rest } = read.output as { messages: { entry: string }[]; rest: string[] }
    expect(rest.length).toBeGreaterThan(0)
    expect([...messages.map(({ entry }) => entry), ...rest]).toEqual(entries.map(entry => entry.id))
  } finally {
    db.close()
  }
})
