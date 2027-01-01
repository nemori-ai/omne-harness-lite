import { describe, expect, it } from 'vitest'
import {
  carriedGrantOf,
  isCarriedOn,
  decideRelease,
  type GateVerdict,
  type GrantRef,
  type ReleaseFacts,
  type SessionFacts,
} from '@omne-harness/authorization'

const evidence = (record: string) => ({ owner: 'session', record, revision: '1', digest: 'd' })
const gate = { capability: 'tool.Computer', key: 'use', target: 'app:notes' }
const THEIRS: GrantRef = {
  via: 'session-grant',
  holder: 'dispatcher',
  gate,
  source: evidence('theirs'),
}
const VERDICTS: readonly GateVerdict[] = [
  { kind: 'unavailable' },
  { kind: 'prohibited', revision: '7' },
  { kind: 'allowed', revision: '7', layer: 'tenant' },
  { kind: 'allowed', revision: '7', layer: 'session' },
  { kind: 'decision-required', revision: '7' },
]
const sessionsOf = (holder: string): readonly SessionFacts[] => [
  { kind: 'unavailable' },
  ...(['deny', 'ask-human', 'skip-ask'] as const).flatMap(onAsk =>
    [null, evidence(`${holder}-once`)].flatMap(once =>
      [null, '7', '6'].map(basis => ({
        kind: 'read' as const,
        revision: '3',
        policy: { onAsk },
        policySource: evidence(`${holder}-mode`),
        once,
        sessionGrant: basis === null ? null : { basis, source: evidence(`${holder}-grant`) },
      })),
    ),
  ),
]
/** Everything that can be so of one side. */
const sidesOf = (holder: string): readonly ReleaseFacts[] =>
  VERDICTS.flatMap(verdict =>
    sessionsOf(holder).flatMap(session =>
      ([undefined, 'ask'] as const).map(ceiling => ({
        carrier: false,
        verdict,
        session,
        holders: { tenant: 'tenant-1', session: holder },
        gate,
        ceiling,
      })),
    ),
  )
const of = (more: Partial<ReleaseFacts>): ReleaseFacts => ({
  carrier: false,
  verdict: { kind: 'decision-required', revision: '7' },
  session: {
    kind: 'read',
    revision: '3',
    policy: { onAsk: 'deny' },
    policySource: evidence('mode'),
    once: null,
    sessionGrant: null,
  },
  holders: { tenant: 'tenant-1', session: 'child' },
  gate,
  dispatcherGrant: THEIRS,
  ...more,
})

describe('a permission that a dispatch carried to a session', () => {
  it('releases what a person would be asked about, on the grant of the dispatcher', () => {
    expect(decideRelease(of({}))).toEqual({
      kind: 'release',
      by: 'carried',
      basis: { verdict: '7', session: '3' },
      grant: THEIRS,
    })
  })

  it('changes nothing where the gate is prohibited, cannot be read, or always asks a person', () => {
    const verdicts: GateVerdict[] = [{ kind: 'unavailable' }, { kind: 'prohibited', revision: '7' }]
    for (const facts of [
      ...verdicts.map(verdict => of({ verdict })),
      of({ session: { kind: 'unavailable' } }),
      of({ ceiling: 'ask' }),
    ])
      expect(decideRelease(facts)).toEqual(decideRelease({ ...facts, dispatcherGrant: null }))
  })

  it('is what the dispatcher is released on now; what was granted once for one action is not carried', () => {
    const now = (more: Partial<ReleaseFacts>) =>
      carriedGrantOf(decideRelease(of({ dispatcherGrant: null, ...more })))
    expect(now({ verdict: { kind: 'allowed', revision: '7', layer: 'tenant' } })).toMatchObject({
      via: 'verdict',
    })
    expect(now({ dispatcherGrant: THEIRS }), 'carried on, it names the first grant').toEqual(THEIRS)
    const session = of({}).session as Extract<SessionFacts, { kind: 'read' }>
    expect(now({ session: { ...session, once: evidence('once') } })).toBeNull()
    expect(now({ carrier: true })).toBeNull()
    expect(now({})).toBeNull()
  })

  it('never lets the child do what the dispatcher could not do then, nor less than it could without', () => {
    const [theirs, own] = [sidesOf('dispatcher'), sidesOf('child')]
    expect(theirs.length * own.length).toBe(190 * 190)
    let onTheirs = 0
    for (const dispatcher of theirs) {
      const now = decideRelease(dispatcher)
      const carried = carriedGrantOf(now)
      for (const child of own) {
        const [without, within] = [
          decideRelease(child),
          decideRelease({ ...child, dispatcherGrant: carried }),
        ]
        if (within.kind !== 'release' || within.by !== 'carried') {
          if (JSON.stringify(within) !== JSON.stringify(without)) expect(within).toEqual(without)
          continue
        }
        onTheirs += 1
        if (now.kind !== 'release' || now.by === 'carrier' || now.grant !== within.grant)
          expect.unreachable('released on what the dispatcher is not')
      }
    }
    expect(onTheirs).toBeGreaterThan(0)
  })
})

it('what let one action through also lets the like through elsewhere only where it was meant to last', () => {
  const lasting = { verdict: true, session: true, carried: true, 'skip-ask': true }
  const single = { carrier: false, once: false, review: false }
  const table = { ...lasting, ...single } satisfies Record<
    Parameters<typeof isCarriedOn>[0],
    boolean
  >
  for (const [by, is] of Object.entries(table))
    expect([by, isCarriedOn(by as never)]).toEqual([by, is])
})

it('what is not reviewed for want of a reviewer says nothing of it', () => {
  const session = {
    kind: 'read',
    revision: '3',
    policy: { onAsk: 'review', undecided: { onAsk: 'ask-human' } },
    policySource: { owner: 'session', record: 'mode', revision: '1', digest: 'd' },
    once: null,
    sessionGrant: null,
  } as const
  const verdict = { kind: 'decision-required', revision: '7' } as const
  expect(
    decideRelease(of({ dispatcherGrant: null, verdict, session, review: { kind: 'no-reviewer' } })),
  ).not.toHaveProperty('said')
})
