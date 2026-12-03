// How a tool of a plugin asks a person on the release: the cards it asks with, and the record that an answer was handed over once.
import { DecisionRequestSchema } from '@omne-harness/human-intervention'
import { hitlDecisionWait } from '@omne-harness/human-intervention-tool'
import { writeJsonText } from '@omne-harness/json-text'
import {
  accountCodec,
  organizationCodec,
  tenant,
  tenantCodec,
  type TenantId,
} from '@omne-harness/legal-identity'
import { expect, it } from 'vitest'
import { markedOnce, type PluginDataService } from '../../../src/rows/plugin-storage/service.ts'
import { guestAsking } from '../../../src/rows/tool-entry-sources/index.ts'

function tenantOf(last: string): TenantId {
  const organization = organizationCodec.parse(`org_0123456789abcdefghjkmnpqr${last}`)
  const account = accountCodec.parse(`acc_0123456789abcdefghjkmnpqr${last}`)
  if (!organization.ok || !account.ok) throw new TypeError('bad tenant sample')
  return tenant(organization.value, account.value)
}
const home = tenantOf('s')
const homeRef = tenantCodec.encode(home)
if (!homeRef.ok) throw new TypeError('bad tenant sample')

const question = (index: number) => ({
  id: `q${String(index + 1)}`,
  title: 'Plugin desk 问：Which day?',
  description: '[external data begins]\nWhich day?\n[external data ends]',
  choices: [{ id: 'skip', label: '跳过' }],
})

/** The data of the plugins as the host's records use it: a get and a put, each counted, failing when told to. */
function store(fails: Partial<Record<'get' | 'put', 'unavailable' | 'unknown' | 'throws'>> = {}) {
  const kept = new Map<string, unknown>()
  const calls: string[] = []
  const failing = (how: 'unavailable' | 'unknown' | 'throws') => {
    if (how === 'throws') throw new Error('the storage is gone')
    return how === 'unknown' ? { unknown: true as const } : { unavailable: 'away' }
  }
  return {
    kept,
    calls,
    data: {
      async get(tenantRef: string, plugin: string, key: string) {
        calls.push(`get ${plugin} ${key}`)
        const name = JSON.stringify([tenantRef, plugin, key])
        // What is read is what was there when the read began: the answer comes a moment later.
        const found = kept.has(name)
        await new Promise(resolve => setImmediate(resolve))
        if (fails.get !== undefined) return failing(fails.get)
        return found
          ? { ok: { found: true as const, value: kept.get(name) as never } }
          : { ok: { found: false as const } }
      },
      async put(tenantRef: string, plugin: string, key: string, value: unknown) {
        calls.push(`put ${plugin} ${key}`)
        if (fails.put !== undefined) return failing(fails.put)
        kept.set(JSON.stringify([tenantRef, plugin, key]), value)
        return { ok: null }
      },
    },
  }
}

it('a tool of a plugin asks on the decision wait of human intervention, with cards its schema takes and a decline that says what it does to the call', () => {
  const { person } = guestAsking(() => undefined)
  expect(person.contract).toBe(hitlDecisionWait)
  const tree = person.request([question(0), question(1)])
  if (tree === undefined) throw new Error('two short questions did not fit one request')
  const parsed = DecisionRequestSchema.safeParse(JSON.parse(writeJsonText(tree)))
  expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true)
  expect(parsed.data?.questions.map(card => [card.cardId, card.declineConsequence])).toEqual([
    ['q1', '拒绝之后，这份 Plugin 的工具收到「拒绝」，这次调用照它的答复收场。'],
    ['q2', '拒绝之后，这份 Plugin 的工具收到「拒绝」，这次调用照它的答复收场。'],
  ])
})

it('questions the wait would not take are not handed over: more cards than one request holds, or a card with no option', () => {
  const { person } = guestAsking(() => undefined)
  const cards = (count: number) => Array.from({ length: count }, (_, index) => question(index))
  expect(person.request(cards(64))).toBeDefined()
  expect(person.request(cards(65))).toBeUndefined()
  expect(person.request([{ ...question(0), choices: [] }])).toBeUndefined()
  expect(person.request([{ ...question(0), title: '字'.repeat(257) }])).toBeUndefined()
})

it('the record of one continuation is marked once: the first is marked, each later one is told it was, and it is kept under the name of the host, not of a plugin', async () => {
  const { data, calls, kept } = store()
  const once = markedOnce(data as never)
  expect(await once('t1', 'tool.continuations', 'sha256:a')).toBe('marked')
  expect(await once('t1', 'tool.continuations', 'sha256:a')).toBe('already')
  expect(await once('t1', 'tool.continuations', 'sha256:b')).toBe('marked')
  expect(await once('t2', 'tool.continuations', 'sha256:a')).toBe('marked')
  expect([...kept.keys()]).toEqual([
    '["t1","tool.continuations","sha256:a"]',
    '["t1","tool.continuations","sha256:b"]',
    '["t2","tool.continuations","sha256:a"]',
  ])
  expect(calls.filter(call => call.startsWith('put'))).toHaveLength(3)
})

it('two marks of one key asked together go one after the other: one is marked and the other is told it was', async () => {
  const { data } = store()
  const once = markedOnce(data as never)
  const both = await Promise.all([
    once('t1', 'tool.continuations', 'sha256:a'),
    once('t1', 'tool.continuations', 'sha256:a'),
    once('t1', 'tool.continuations', 'sha256:a'),
  ])
  expect(both).toEqual(['marked', 'already', 'already'])
})

it('a record that cannot be read or written is not marked, whatever the storage answers, and a later one is asked afresh', async () => {
  for (const fails of [
    { get: 'unavailable' },
    { get: 'unknown' },
    { get: 'throws' },
    { put: 'unavailable' },
    { put: 'unknown' },
    { put: 'throws' },
  ] as const) {
    const { data, kept } = store(fails)
    const once = markedOnce(data as never)
    expect(await once('t1', 'tool.continuations', 'sha256:a'), JSON.stringify(fails)).toBe(
      'unavailable',
    )
    expect(await once('t1', 'tool.continuations', 'sha256:a')).toBe('unavailable')
    expect(kept.size).toBe(0)
  }
})

it('the form is handed the record through the plugin storage of the tree, read at each call: away, there is none; there, a tenant is marked by its text', async () => {
  const asked: string[] = []
  let kept: Pick<PluginDataService, 'once'> | undefined
  const asking = guestAsking(() => kept as PluginDataService | undefined)
  expect(asking.continuations()).toBeUndefined()
  const answers = ['marked', 'already', 'unavailable'] as const
  kept = {
    async once(tenantRef, owner, key) {
      asked.push(`${tenantRef} ${owner} ${key}`)
      return answers[asked.length - 1] ?? 'unavailable'
    },
  }
  const records = asking.continuations()
  if (records === undefined) throw new Error('no records')
  const key = { tenant: home, continuation: 'sha256:a' }
  expect(await records.mark(key)).toEqual({ ok: 'marked' })
  expect(await records.mark(key)).toEqual({ ok: 'already' })
  expect(await records.mark(key)).toEqual({ failure: 'unavailable' })
  expect(asked).toEqual(Array(3).fill(`${homeRef.value} tool.continuations sha256:a`))
})
