import { describe, expect, it } from 'vitest'
import {
  decideRelease,
  grantRefText,
  parseGrantRef,
  sessionGrantOf,
  type SessionGrant,
} from '@omne-harness/authorization'

const A = 'https://a.test'
const B = 'https://b.test'
const source = (record: string) => ({ owner: 'session', record, revision: '1', digest: 'd' })
const WHOLE: SessionGrant = { basis: '7', source: source('whole') }
const FOR_A: SessionGrant = { basis: '7', source: source('a'), target: A }
const FOR_B: SessionGrant = { basis: '7', source: source('b'), target: B }

describe('which release for the session counts for an action (table two, the six cells)', () => {
  it('counts a release for the whole gate, whether the target of the action is read or not', () => {
    expect(sessionGrantOf([WHOLE], { target: A, revision: '7' })).toEqual(WHOLE)
    expect(sessionGrantOf([WHOLE], { revision: '7' })).toEqual(WHOLE)
  })

  it('counts a release for this target only when the target of the action is read and is it', () => {
    expect(sessionGrantOf([FOR_A], { target: A, revision: '7' })).toEqual(FOR_A)
    expect(sessionGrantOf([FOR_A], { revision: '7' })).toBeNull()
  })

  it('never counts a release for another target', () => {
    expect(sessionGrantOf([FOR_B], { target: A, revision: '7' })).toBeNull()
    expect(sessionGrantOf([FOR_B], { revision: '7' })).toBeNull()
  })

  it('counts a release only under the verdict it was given under, and takes the one that still is', () => {
    expect(sessionGrantOf([{ ...WHOLE, basis: '6' }], { target: A, revision: '7' })).toBeNull()
    expect(sessionGrantOf([{ ...WHOLE, basis: '6' }, FOR_A], { target: A, revision: '7' })).toEqual(
      FOR_A,
    )
    expect(sessionGrantOf([{ ...FOR_A, basis: '6' }, WHOLE], { target: A, revision: '7' })).toEqual(
      WHOLE,
    )
  })
})

describe('a release for the session is recorded with the scope it was given for', () => {
  const releasedBy = (sessionGrant: SessionGrant) => {
    const decided = decideRelease({
      carrier: false,
      verdict: { kind: 'decision-required', revision: '7' },
      session: {
        kind: 'read',
        revision: '3',
        policy: { onAsk: 'ask-human' },
        policySource: source('mode'),
        once: null,
        sessionGrant,
      },
      holders: { tenant: 't', session: 's' },
      gate: { capability: 'tool.Browser', key: 'tool.act', target: A },
    })
    if (decided.kind !== 'release' || decided.by === 'carrier')
      throw new Error(JSON.stringify(decided))
    return decided
  }

  it('names no target when the release was for the whole gate, though the action landed on one', () => {
    expect(releasedBy(WHOLE).grant).toStrictEqual({
      via: 'session-grant',
      holder: 's',
      gate: { capability: 'tool.Browser', key: 'tool.act' },
      source: WHOLE.source,
    })
  })

  it('reads back a grant ref whose gate names the target, and one written before targets existed', () => {
    const decided = releasedBy(FOR_A)
    expect(decided.grant).toMatchObject({ via: 'session-grant', gate: { target: A } })
    expect(parseGrantRef(grantRefText(decided.grant))).toEqual(decided.grant)
    const before = {
      via: 'session-grant',
      holder: 's',
      gate: { capability: 'c', key: 'k' },
      source: source('x'),
    }
    expect(parseGrantRef(grantRefText(before as never))).toEqual(before)
    expect(
      parseGrantRef(
        grantRefText({ ...before, gate: { capability: 'c', key: 'k', target: '' } } as never),
      ),
    ).toBeNull()
  })
})

// Seeded, so a red run repeats.
function draws(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('a release for one target never counts for another target or for an unread one (I-17)', () => {
  it('holds over random releases and actions', () => {
    const next = draws(1216)
    const sites = [A, B, 'https://c.test'] as const
    let counted = 0
    for (let round = 0; round < 4000; round += 1) {
      const grants: SessionGrant[] = Array.from({ length: Math.floor(next() * 4) }, (_, index) => {
        const target = next() < 0.4 ? undefined : sites[Math.floor(next() * sites.length)]
        const basis = next() < 0.7 ? '7' : '6'
        return {
          basis,
          source: source(`g${String(index)}`),
          ...(target === undefined ? {} : { target }),
        }
      })
      const target = next() < 0.25 ? undefined : sites[Math.floor(next() * sites.length)]
      const chosen = sessionGrantOf(grants, {
        ...(target === undefined ? {} : { target }),
        revision: '7',
      })
      const eligible = grants.filter(
        grant => grant.basis === '7' && (grant.target === undefined || grant.target === target),
      )
      if (chosen === null) expect(eligible).toEqual([])
      else {
        expect(eligible).toContainEqual(chosen)
        counted += 1
      }
    }
    expect(counted).toBeGreaterThan(1000)
  })
})
