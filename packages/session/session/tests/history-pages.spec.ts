import { afterEach, describe, expect, it } from 'vitest'
import type { HistoryEntry, HistoryPage } from '@omne-harness/session-contract'
import { creation, evidence, operationId, succeeded } from '@omne-harness/session-contract/testing'
import { memoryBackend } from './fixtures/backends.ts'
import { harness, type Harness } from './fixtures/harness.ts'
import { sqlBackend } from './fixtures/sql.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

type Tree = HistoryEntry['payload']
const plainOf = (tree: Tree): unknown => {
  switch (tree.kind) {
    case 'null':
      return null
    case 'boolean':
    case 'string':
      return tree.value
    case 'number':
      return Number(tree.lexeme)
    case 'array':
      return tree.items.map(plainOf)
    case 'object':
      return Object.fromEntries(tree.entries.map(item => [item.key, plainOf(item.value)]))
  }
}
const markers = (value: unknown): string[] =>
  typeof value === 'string'
    ? value.startsWith('=session.') || value.startsWith('=origin.')
      ? [value]
      : []
    : typeof value === 'object' && value !== null
      ? Object.values(value).flatMap(markers)
      : []

const shape = (commands: readonly string[]): Tree => ({
  kind: 'object',
  entries: [
    {
      key: 'commands',
      value: { kind: 'array', items: commands.map(value => ({ kind: 'string', value })) },
    },
  ],
})
const resident = (capability: string, commands: readonly string[]) => ({
  capability,
  version: '1',
  shape: shape(commands),
  admitted: evidence(`${capability}@1`),
})

async function created(backend = memoryBackend, count = 2): Promise<Harness> {
  const h = await harness({ backend })
  open.push(h)
  succeeded(
    await h.faces('intake').management.create({
      ...h.access(),
      operation: operationId('create-session-1'),
      creation: creation({
        residentAdoption: {
          residents: [resident('Files', ['read', 'write']), resident('Shell', ['run'])].slice(
            0,
            count,
          ),
          keys: [
            { capability: 'Files', key: 'rk1:files' as never },
            { capability: 'Shell', key: 'rk1:shell' as never },
          ].slice(0, count),
        },
      }),
    }),
    'create',
  )
  await h.accept('input-1')
  return h
}

const page = async (h: Harness, kinds: readonly string[]): Promise<HistoryPage> =>
  succeeded(
    await h.faces('reader').history.begin({
      ...h.access(),
      kinds,
      from: null,
      direction: 'forward',
      pageBytes: 1_000_000,
    }),
    'history.begin',
  )

it('a read of one session of the thread, or with the prefix, reaches the store as it was asked', async () => {
  const h = await created()
  const read = (more: object) =>
    h.faces('reader').history.begin({
      ...h.access(),
      kinds: [],
      from: null,
      direction: 'forward',
      pageBytes: 1_000_000,
      ...more,
    } as never)
  const whole = succeeded(await read({}), 'whole').entries
  expect(succeeded(await read({ segment: 1 }), 'the first').entries).toEqual(whole)
  expect(await read({ segment: 2 })).toMatchObject({ failure: { field: 'segment' } })
  expect(await read({ inherited: true, from: whole[0]!.id })).toMatchObject({
    failure: { field: 'inherited' },
  })
  expect(await read({ from: whole[0]!.id })).toHaveProperty('ok')
  const bare = succeeded(await read({ withoutMessages: true }), 'without messages').entries
  expect(bare.map(({ id, kind }) => [id, kind])).toEqual(whole.map(({ id, kind }) => [id, kind]))
  const text = (rows: readonly unknown[]) => JSON.stringify(rows)
  expect(text(whole)).toContain('"blocks"')
  expect(text(bare)).not.toContain('"blocks"')
  expect(await read({ withoutMessages: true, inherited: true })).toMatchObject({
    failure: { field: 'withoutMessages' },
  })
})

describe('history pages give the payload of the full form', () => {
  it('a page without the session.created entry expands the initial session.adoption from the snapshot, read once through the same view', async () => {
    const h = await created()
    const work = succeeded(await h.faces('coordinator').work.readWork(h.access()), 'readWork')
    h.view.reset()
    const read = await page(h, ['session.adoption', 'session.tool-resident-admitted'])
    expect(read.entries.map(entry => entry.kind)).toEqual([
      'session.adoption',
      'session.tool-resident-admitted',
      'session.tool-resident-admitted',
    ])
    expect(read.entries.flatMap(entry => markers(plainOf(entry.payload)))).toEqual([])
    const { candidate: _candidate, ...adoption } = work.initialization!.initialAdoption
    expect(
      (plainOf(read.entries[0]!.payload) as { initialization: { adoption: unknown } })
        .initialization.adoption,
    ).toEqual(JSON.parse(JSON.stringify(adoption)))
    expect(h.view.calls().map(call => call.method)).toEqual(['history.begin', 'readWork'])
    h.view.reset()
    await page(h, ['session.adoption'])
    expect(h.view.calls().map(call => call.method)).toEqual(['history.begin'])
  })

  it('an entry read by its id is the entry the page gives, expanded the same way', async () => {
    const h = await created()
    const all = await page(h, [])
    for (const entry of all.entries) {
      const read = await h.faces('reader').history.readEntry({
        ...h.access(),
        entry: entry.id,
        kinds: [],
      })
      expect(succeeded(read, 'history.readEntry')).toEqual(entry)
    }
    expect(all.entries.map(entry => entry.kind)).toContain('session.adoption')
  })

  it('the session.created entry gets its resident shapes back; a page of messages reads no snapshot', async () => {
    const h = await created()
    h.view.reset()
    const all = await page(h, [])
    const se01 = plainOf(all.entries[0]!.payload) as {
      initialAdoption: { newResidents: { shape: unknown }[] }
      input: unknown
    }
    expect(se01.initialAdoption.newResidents.map(item => item.shape)).toEqual([
      shape(['read', 'write']),
      shape(['run']),
    ])
    expect(all.entries.flatMap(entry => markers(plainOf(entry.payload)))).toEqual([])
    expect(h.view.calls().map(call => call.method)).toEqual(['history.begin', 'readWork'])
    h.view.reset()
    const messages = await page(h, ['message.user'])
    expect(messages.entries).toHaveLength(1)
    expect(h.view.calls().map(call => call.method)).toEqual(['history.begin'])
  })

  it(
    'times a page that needs the snapshot against one that does not, on the real SQL pair',
    { tags: ['slow'] },
    async () => {
      const h = await created(sqlBackend, 0)
      const time = async (kinds: readonly string[]) => {
        for (let i = 0; i < 20; i++) await page(h, kinds)
        const samples: number[] = []
        for (let i = 0; i < 200; i++) {
          const start = process.hrtime.bigint()
          await page(h, kinds)
          samples.push(Number(process.hrtime.bigint() - start) / 1000)
        }
        samples.sort((a, b) => a - b)
        return {
          median: Number(samples[100]!.toFixed(1)),
          p95: Number(samples[190]!.toFixed(1)),
        }
      }
      const firstPage = async () => {
        const start = process.hrtime.bigint()
        await page(h, ['session.adoption'])
        return Number((Number(process.hrtime.bigint() - start) / 1000).toFixed(1))
      }
      const result = {
        firstWithSnapshotRead: await firstPage(),
        withReference: await time(['session.adoption']),
        withoutReference: await time(['message.user']),
      }
      console.log(`HISTORY-PAGES ${JSON.stringify(result)}`)
      expect(result.withReference.median).toBeGreaterThan(0)
    },
  )
})
