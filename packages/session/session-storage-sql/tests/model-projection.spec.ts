import readFrozenMessages from '../src/worker/read-frozen-messages.ts'
import { expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import { DELIVERED_PROVENANCE, type HistoryEntry } from '@omne-harness/session-contract'
import { evidence } from '@omne-harness/session-contract/testing'
import { maintainModelView } from '../src/worker/commit-write.ts'
import { readCompactionWindow } from '../src/worker/compaction-window.ts'
import checkCompactionInput from '../src/worker/check-compaction-input.ts'
import { blobDigest, canonicalText, encodeValue } from '../src/codec.ts'
import { frozenHistoryClaim } from '../src/frozen-history.ts'
import { modelViewPrefix } from '../src/model-view-identity.ts'
import { storeSharedBlob } from '../src/worker/shared-blobs.ts'
import { rowsOf } from '../src/worker/support.ts'
import { migratedPort } from './fixtures/sqlite-storage.ts'

function entry(id: string, kind: HistoryEntry['kind'], value: unknown): HistoryEntry {
  const payload = readJsonText(JSON.stringify(value), {
    maxBytes: 1000000,
    maxDepth: 100,
    maxItems: 10000,
    maxMembers: 10000,
    maxStringLength: 100000,
    maxNumberLength: 100,
  })
  if (payload.kind !== 'ok') throw new Error('invalid fixture payload')
  return {
    id: id as HistoryEntry['id'],
    revision: '1' as HistoryEntry['revision'],
    kind,
    payload: payload.value,
    origin: { owner: 'session', via: 'direct', source: evidence('fixture') },
    schema: { owner: 'session-contract', name: 'fixture', revision: '1', digest: 'fixture' },
  }
}

it('native SQLite projection and compaction input proof agree while the old epoch retains the original', () => {
  const { port, db } = migratedPort()
  try {
    const a = {
      kind: 'text',
      id: 'block_a',
      text: 'withdrawn A',
      visibility: { toModel: true, toHuman: true },
    }
    const b = { ...a, id: 'block_b', text: 'legal B' }
    const message = { id: 'msg_abcdefghijklmnopqrstuv', role: 'system_reminder', blocks: [a, b] }
    const oldEpoch = 'epoch:0'
    port.execute(
      'INSERT INTO sl_journal (tenant, session, tail, commit_seq, epoch) VALUES (?, ?, ?, ?, ?)',
      ['t', 's', 2n, 1n, oldEpoch],
    )
    port.execute('INSERT INTO sl_compaction_head VALUES (?, ?, ?, ?, ?, ?)', [
      't',
      's',
      2n,
      '1',
      '[]',
      null,
    ])
    maintainModelView(port, 't', 's', oldEpoch, [
      entry('1', 'message.user', { message: { ...message, role: 'user', blocks: [b] } }),
      entry('2', 'message.system_reminder', {
        message,
        provenance: [
          { owner: 'author', key: 'A', blocks: ['block_a'] },
          { owner: 'author', key: 'B', blocks: ['block_b'] },
        ],
      }),
    ])
    const next = maintainModelView(port, 't', 's', oldEpoch, [
      entry('3', 'session.model-projected', {
        epoch: modelViewPrefix('t', 's') + oldEpoch,
        blocks: ['block_a'],
        source: evidence('narrowing'),
      }),
    ])
    expect(next).toBe('epoch:3')
    port.execute('UPDATE sl_journal SET tail = 3, epoch = ? WHERE tenant = ? AND session = ?', [
      next,
      't',
      's',
    ])
    port.execute('UPDATE sl_compaction_head SET covered = 3 WHERE tenant = ? AND session = ?', [
      't',
      's',
    ])
    const rows = rowsOf(
      port,
      'SELECT seq,entry,bytes,prefix_digest,message FROM sl_model_view WHERE tenant = ? AND session = ? AND epoch = ? ORDER BY seq',
      ['t', 's', next],
    )
    expect(JSON.stringify(rows.map(row => row.message))).not.toContain('withdrawn A')
    expect(JSON.stringify(rows.map(row => row.message))).toContain('legal B')
    const frozen = (epoch: string) =>
      readFrozenMessages.read(
        encodeValue({
          tenant: 't',
          session: 's',
          entries: ['2', '9'],
          frozenEpoch: modelViewPrefix('t', 's') + epoch,
        }),
        port,
      )
    expect(frozen(next!)).toMatchObject({
      kind: 'read',
      output: {
        kind: 'messages',
        messages: [
          { entry: '2', payload: canonicalText({ ...message, blocks: [b] }) },
          { entry: '9', payload: null },
        ],
        rest: [],
      },
    })
    expect(frozen(oldEpoch)).toMatchObject({
      kind: 'read',
      output: { messages: [{ entry: '2', payload: canonicalText(message) }, { payload: null }] },
    })
    const old = port.execute('SELECT message FROM sl_model_view WHERE epoch = ? ORDER BY seq', [
      oldEpoch,
    ]).rows
    expect(JSON.stringify(old)).toContain('withdrawn A')
    const window = readCompactionWindow(port, {
      tenant: 't',
      session: 's',
      epoch: next!,
      upper: null,
      coverTo: null,
    })
    if (window.kind !== 'context') throw new Error(JSON.stringify(window))
    expect(JSON.stringify(window)).not.toContain('withdrawn A')
    const viewMessages = new Map(
      [...window.value.covered, ...window.value.after]
        .filter(row => row.message !== null)
        .map(row => [String(row.ref), row.message]),
    )
    const history = {
      epoch: modelViewPrefix('t', 's') + next,
      origin: window.value.origin,
      upper: window.value.covered.at(-1)!.ref,
      base: window.value.base,
      logOrder: [...window.value.covered, ...window.value.after].map(row => row.ref),
      barriers: [],
      protected: [],
      entries: rows.map(row => ({
        ref: String(row.entry),
        sequence: String(BigInt(String(row.seq)) - 1n),
        message: blobDigest(canonicalText(viewMessages.get(String(row.entry)))),
      })),
    }
    const input = encodeValue({
      tenant: 't',
      session: 's',
      ...frozenHistoryClaim(history as never),
    })
    expect(checkCompactionInput.read(input, port)).toEqual({
      kind: 'read',
      output: { kind: 'verified' },
    })
    history.entries[1]!.message = blobDigest(canonicalText(message))
    const wrong = encodeValue({
      tenant: 't',
      session: 's',
      ...frozenHistoryClaim(history as never),
    })
    expect(checkCompactionInput.read(wrong, port)).toMatchObject({
      kind: 'read',
      output: { kind: 'invalid' },
    })
    const summary = {
      ...message,
      id: 'msg_bcdefghijklmnopqrstuvw',
      role: 'compaction',
      covers: { from: '1', to: '2' },
      retained: [],
      derivation: evidence('summary'),
      blocks: [{ ...b, id: 'summary', text: 'legal B summary' }],
    }
    const summaryEpoch = maintainModelView(port, 't', 's', next!, [
      entry('4', 'message.compaction', { message: summary }),
    ])
    const inherited = rowsOf(
      port,
      'SELECT provenance FROM sl_model_provenance WHERE tenant = ? AND session = ? AND epoch = ? AND entry = ?',
      ['t', 's', summaryEpoch, '4'],
    )
    expect(JSON.parse(String(inherited[0]?.provenance))).toEqual([
      { owner: 'author', key: 'B', blocks: ['summary'] },
    ])
  } finally {
    db.close()
  }
})

it('tells a reminder sent as an input from one that tells the state of things, in the store as in the reference view', () => {
  const { port, db } = migratedPort()
  try {
    const said = (id: string, role: string) => ({
      id,
      role,
      blocks: [
        { kind: 'text', id: 'said', text: role, visibility: { toModel: true, toHuman: true } },
      ],
    })
    const log = [
      entry('1', 'message.delivered', {
        message: said('msg_aaaaaaaaaaaaaaaaaaaaaa', 'system_reminder'),
      }),
      entry('2', 'message.system_reminder', {
        message: said('msg_bbbbbbbbbbbbbbbbbbbbbb', 'system_reminder'),
      }),
      entry('3', 'message.delivered', { message: said('msg_cccccccccccccccccccccc', 'user') }),
    ]
    maintainModelView(port, 't', 's', 'epoch:0', log)
    const kept = rowsOf(
      port,
      'SELECT entry, provenance FROM sl_model_provenance WHERE tenant = ? AND session = ? ORDER BY entry',
      ['t', 's'],
    )
    const told = [{ owner: DELIVERED_PROVENANCE, key: 'input', blocks: ['said'] }]
    expect(kept.map(row => JSON.parse(String(row.provenance)) as unknown)).toEqual([told, null, []])
  } finally {
    db.close()
  }
})

it('a frozen message that the store keeps in segments comes back as the text its digest is taken of', () => {
  const { port, db } = migratedPort()
  try {
    const visibility = { toModel: true, toHuman: true }
    const long = { kind: 'text', id: 'block_long', text: 'a long line\n'.repeat(1000), visibility }
    const message = { id: 'msg_abcdefghijklmnopqrstuv', role: 'user', blocks: [long] }
    const payload = canonicalText(message)
    storeSharedBlob(port, 't', { digest: blobDigest(payload), media: 'application/json', payload })
    maintainModelView(port, 't', 's', 'epoch:0', [entry('1', 'message.user', { message })])
    const read = readFrozenMessages.read(
      encodeValue({
        tenant: 't',
        session: 's',
        entries: ['1'],
        frozenEpoch: modelViewPrefix('t', 's') + 'epoch:0',
      }),
      port,
    )
    expect(read).toMatchObject({
      output: { messages: [{ entry: '1', payload }] },
    })
  } finally {
    db.close()
  }
})
