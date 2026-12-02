import { describe, expect, it } from 'vitest'
import {
  deriveSubscriptions,
  feedKey,
  intentKey,
  pathKey,
  recipientKey,
  targetKey,
  wantedKey,
  type DrbId,
  type Intent,
  type MemberId,
  type Target,
} from '../src/index.ts'
import { AT, drb, id, tenantOf, workspace } from './world.ts'

const A = id('a')
const member = (entry: Extract<Target, { kind: 'member' }>['entry']): Target => ({
  kind: 'member',
  source: 'mcp.mail',
  entry,
})

describe('the keys subscriptions are kept under: they are stored, so each is written one way', () => {
  it('names a recipient, a member path, an intent and a feed', () => {
    expect([
      recipientKey({ kind: 'person' }),
      recipientKey({ kind: 'session', consumer: 's1' }),
      pathKey(null),
      pathKey(['m1', 'm2'] as MemberId[]),
      intentKey({ drb: A, recipient: { kind: 'session', consumer: 's1' }, member: null }),
      intentKey({ drb: A, recipient: { kind: 'person' }, member: ['m1', 'm2'] as MemberId[] }),
      feedKey(A, 'm3' as MemberId),
    ]).toEqual([
      'person',
      'session:s1',
      '',
      'm1/m2',
      `${A}\nsession:s1\n`,
      `${A}\nperson\nm1/m2`,
      `${A}/m3`,
    ])
  })

  it('names a target by the DRB, or by the source, the type, the scope and the filter with their fields in one order', () => {
    expect(targetKey({ kind: 'drb', drb: A })).toBe(`drb:${A}`)
    const full = member({
      type: 'reply.received',
      scope: { kind: 'subject', equals: 't-42' },
      filter: { thread: { equals: 't-42' }, any: ['b', 'a'], none: null },
    } as never)
    expect(targetKey(full)).toBe(
      'member:["mcp.mail","reply.received",{"equals":"t-42","kind":"subject"},{"any":["b","a"],"none":null,"thread":{"equals":"t-42"}}]',
    )
    const reordered = member({
      type: 'reply.received',
      filter: { none: null, any: ['b', 'a'], thread: { equals: 't-42' }, gone: undefined },
      scope: { equals: 't-42', kind: 'subject' },
    } as never)
    expect(targetKey(reordered)).toBe(targetKey(full))
    expect(targetKey(member({ type: 'changed' }))).toBe(
      'member:["mcp.mail","changed",{"kind":"all"},{}]',
    )
    expect(targetKey(member({ type: 'changed', scope: { kind: 'all' }, filter: {} }))).toBe(
      targetKey(member({ type: 'changed' })),
    )
    expect(wantedKey({ recipient: { kind: 'person' }, target: { kind: 'drb', drb: A } })).toBe(
      `person\ndrb:${A}`,
    )
  })
})

describe('one target asked for twice', () => {
  it('is kept once, at the strongest level, as the first intent wrote it', () => {
    const tenant = tenantOf(drb('a', [workspace('w1')]))
    const intent = (level: Intent['level'], origin: string): Intent => ({
      drb: A,
      recipient: { kind: 'session', consumer: 's1' },
      member: null,
      level,
      origin,
      at: AT,
    })
    const derive = (...intents: readonly Intent[]) =>
      deriveSubscriptions({
        tenant,
        intents,
        reaches: () => true,
        feedOf: (_within: DrbId, _member: MemberId) => undefined,
      })
    const whole = { kind: 'drb', drb: A }
    const s1 = { kind: 'session', consumer: 's1' }
    expect(derive(intent('weak', 'first'), intent('strong', 'second'))).toEqual([
      { recipient: s1, target: whole, level: 'strong', origin: 'first' },
    ])
    expect(derive(intent('strong', 'first'), intent('weak', 'second'))).toEqual([
      { recipient: s1, target: whole, level: 'strong', origin: 'first' },
    ])
  })
})
