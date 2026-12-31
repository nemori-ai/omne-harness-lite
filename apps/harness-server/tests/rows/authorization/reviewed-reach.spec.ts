import type { ReviewFact, ReviewSubject } from '@omne-harness/authorization'
import { describe, expect, it } from 'vitest'
import { releasedDeclaration } from '../../../src/entry/permission-declarations.ts'
import type { ToolPermissionDecision } from '../../../src/rows/authorization/current-tool-permission.ts'
import { reachStandingOf } from '../../../src/rows/authorization/reach-standing.ts'
import type { Reviewed } from '../../../src/rows/authorization/reviewing.ts'
import { forwardWorld } from '../../entry/tool-forward-support.ts'

const world = await forwardWorld()
const { availability } = world.request('Shell')
if (availability.kind !== 'available') throw new Error('fixture')
const { definition } = availability
const SITE = 'x.example:443'
const evidence = { owner: 'test', record: 'r', revision: '1', digest: 'd' } as never
const record = { owner: 'reviewer', record: 'r1', revision: '1', digest: 'd' }
const call = {
  definition,
  command: 'execute',
  effectiveArguments: JSON.stringify({
    command: 'execute',
    intent: '用户说可以连',
    params: { script: 'npm run deploy' },
  }),
}
if (world.release.kind !== 'trusted') throw new Error('fixture')
const declared = world.release.manifest.entries.map(releasedDeclaration)

/** A session that has its actions looked at first: its permission asks for that once, and goes by what came of it. */
function reach(look?: (subject: ReviewSubject) => Promise<Reviewed>) {
  const facts: ReviewFact[] = []
  const grant = { kind: 'verdict' } as never
  const check = async (given: {
    carrier?: true
    review?: ReviewFact
  }): Promise<ToolPermissionDecision> => {
    const { carrier, review } = given
    if (carrier === true)
      return { kind: 'allow', evidence, release: { by: 'carrier', grant: null } }
    if (review === undefined) return { kind: 'review', evidence }
    facts.push(review)
    if (review.kind === 'pass') return { kind: 'allow', evidence, release: { by: 'review', grant } }
    if (review.kind === 'hold')
      return { kind: 'deny', category: 'rule', reason: 'held-back', evidence, notice: review.said }
    return {
      ...{ kind: 'ask', evidence },
      ...(review.kind === 'no-reviewer' ? {} : { because: review.said }),
    }
  }
  const ports = {
    rules: { revision: 'r', rules: [{ id: 'shell', effect: 'allow', tool: 'Shell' }] },
    admission: { check: async () => ({ kind: 'allowed', evidence }) },
    permission: { check },
    declarations: () => declared,
  } as never
  const asked = { principal: world.principal, tenant: world.tenant, execution: null } as never
  const standing = reachStandingOf(ports, look)
  const stop = new AbortController()
  const waiting = { session: 's', raising: 'call-1', signal: stop.signal }
  return {
    facts,
    stop,
    now: () => standing(asked, call, SITE),
    waited: () => standing(asked, call, SITE, waiting),
  }
}

const settled = (kind: 'pass' | 'hold' | 'to-person'): Reviewed => ({ kind, record, said: kind })

describe('where a running command connects, in a session that has it looked at first', () => {
  it('is only said to be looked at first while no connection waits for the answer', async () => {
    const looked: ReviewSubject[] = []
    const { now } = reach(async subject => {
      looked.push(subject)
      return settled('pass')
    })
    expect(await now()).toEqual({ stands: 'reviews' })
    expect(looked).toEqual([])
  })

  it('goes by what came of it: open, shut with why, or left to the person with why', async () => {
    expect(await reach(async () => settled('pass')).waited()).toEqual({
      stands: 'allowed',
      by: 'review',
      isKnown: false,
    })
    expect(await reach(async () => settled('hold')).waited()).toEqual({
      stands: 'denied',
      said: 'hold',
    })
    expect(await reach(async () => settled('to-person')).waited()).toEqual({
      stands: 'asks',
      said: 'to-person',
    })
  })

  it('is told as the destination and the command that runs, without why the agent runs it', async () => {
    const looked: ReviewSubject[] = []
    await reach(async subject => {
      looked.push(subject)
      return settled('hold')
    }).waited()
    expect(looked).toMatchObject([
      {
        session: 's',
        raising: 'call-1',
        gate: { capability: 'tool.Shell', key: 'tool.network', target: SITE },
        target: SITE,
        where: 'sandbox',
        running: 'npm run deploy',
      },
    ])
    expect(JSON.stringify(looked)).not.toContain('用户说可以连')
  })

  it('waits until whoever looks is done, and asks again then', async () => {
    const { promise, resolve } = Promise.withResolvers<void>()
    let asked = 0
    const { waited, facts } = reach(async () => {
      asked += 1
      return asked === 1 ? { kind: 'reviewing', settled: promise } : settled('pass')
    })
    const answer = waited()
    resolve()
    expect(await answer).toMatchObject({ stands: 'allowed' })
    expect([asked, facts.length]).toEqual([2, 1])
  })

  it('is judged no further once nobody waits any more', async () => {
    const { waited, stop, facts } = reach(async () => ({
      kind: 'reviewing',
      settled: new Promise(() => {}),
    }))
    const answer = waited()
    stop.abort()
    expect(await answer).toEqual({ stands: 'unavailable' })
    expect(facts).toEqual([])
  })

  it('is not open where nobody is there to look', async () => {
    expect(await reach().waited()).toMatchObject({ stands: 'asks', said: expect.any(String) })
  })
})
