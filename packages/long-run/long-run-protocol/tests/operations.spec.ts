import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import { longRunProtocol } from '@omne-harness/long-run-protocol'
import type { Codec } from '@omne-harness/public-contract'
import { describe, expect, it } from 'vitest'

const limits: JsonLimits = {
  maxBytes: 100_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 10_000,
  maxNumberLength: 100,
}
const where = {
  tenant: JSON.stringify({
    organization: 'org_00000000000000000000000000',
    account: 'acc_00000000000000000000000000',
  }),
  session: '0123456789abcdef'.repeat(4),
}
function read(codec: Codec<any>, sample: unknown) {
  const tree = readJsonText(JSON.stringify(sample), limits)
  if (tree.kind !== 'ok') throw new Error('sample is not JSON')
  return codec.read(tree.value, limits)
}
function goesThrough(codec: Codec<any>, sample: unknown) {
  const taken = read(codec, sample)
  const written = taken.ok ? codec.write(taken.value, limits) : taken
  return written.ok ? JSON.parse(writeJsonText(written.value as never)) : 'refused'
}

const { operations, observations } = longRunProtocol
const ask = {
  id: 'R1',
  says: '首页一秒内打开',
  was: '首页快一点',
  next: null,
  with: 'person',
  waits: '要不要压图片？',
  back: null,
  met: null,
}
const LINE = {
  openedBy: 'agent',
  openedAt: '2026-12-31T08:00:00.000Z',
  asks: [ask, { ...ask, id: 'R2', with: 'nobody', waits: null, met: { saw: '看过', again: null } }],
  items: [{ id: 'W2', kind: 'word', says: null }],
  words: 2,
  told: { asks: ['R1 首页一秒内打开'], open: [], more: 0 },
}

describe('long-run/v1', () => {
  it('has three operations of a login and one observation; only opening commits', () => {
    expect([longRunProtocol.name, longRunProtocol.major]).toEqual(['long-run', 1])
    expect(
      Object.entries(operations).map(([name, { identity, effect, limit }]) => [
        name,
        identity,
        effect,
        limit,
      ]),
    ).toEqual([
      ['read-line', 'login', 'read', 'small'],
      ['list-said', 'login', 'read', 'small'],
      ['open-line', 'login', 'commit', 'small'],
    ])
    expect(Object.keys(observations)).toEqual(['observe-line'])
  })

  it('carries a book whole, and a conversation without one as none', () => {
    const { body, outcomes } = operations['read-line']
    expect(goesThrough(body, where)).toEqual(where)
    expect(read(body, { ...where, extra: 1 }).ok).toBe(false)
    expect(goesThrough(outcomes.succeeded, { line: LINE })).toEqual({ line: LINE })
    expect(goesThrough(outcomes.succeeded, { line: null })).toEqual({ line: null })
    const without = { ...LINE, told: undefined }
    expect(read(outcomes.succeeded, { line: without }).ok).toBe(false)
  })

  it('gives words with what became of them, and says where to go on', () => {
    const { body, outcomes } = operations['list-said']
    expect(goesThrough(body, { ...where, before: 51 })).toEqual({ ...where, before: 51 })
    expect(read(body, where).ok).toBe(false)
    const said = [
      { id: 'W2', says: '再快一点', opening: false, became: null },
      { id: 'W1', says: null, opening: true, became: { asks: ['R1'], note: '改了说明' } },
    ]
    expect(goesThrough(outcomes.succeeded, { said, before: null })).toEqual({ said, before: null })
  })

  it('opens by an operation the client names, and says what became of the limit on handoffs', () => {
    const { body, outcomes } = operations['open-line']
    const opens = { ...where, operation: 'op-1' }
    expect(goesThrough(body, opens)).toEqual(opens)
    expect(goesThrough(outcomes.succeeded, { handoffs: 'locked' })).toEqual({ handoffs: 'locked' })
    expect(read(outcomes.conflict, { reason: 'not-open' }).ok).toBe(false)
  })
})
