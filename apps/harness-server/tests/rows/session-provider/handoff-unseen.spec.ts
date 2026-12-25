import { describe, expect, it } from 'vitest'
import { dispatchDomain } from '../../support/unseen/dispatches.ts'
import { goalDomain } from '../../support/unseen/goals.ts'
import { jobDomain } from '../../support/unseen/jobs.ts'
import { noticeDomain } from '../../support/unseen/notices.ts'
import { play, stepsOf, type MakesDomain, type Played } from '../../support/unseen/play.ts'
import { sessionWorld, type Fault } from '../../support/unseen/sessions.ts'

const LENGTH = 24
const SCRIPTS = 60
/** How many scripts a mistake may take to show itself. */
const LOOKED_AT = 150

const OF_EVERY_DOMAIN = ['keyed-by-session', 'not-created-is-gone'] as const
const OF_A_SENDER = [...OF_EVERY_DOMAIN, 'starts-at-the-head'] as const
const OF_GOALS = [...OF_A_SENDER, 'calls-without-segment', 'any-session-acts'] as const
const DOMAINS: readonly (readonly [string, MakesDomain, readonly Fault[]])[] = [
  ['goals', goalDomain(false), OF_GOALS],
  ['goals a session sets itself', goalDomain(true), OF_GOALS],
  ['dispatches and messages', dispatchDomain, OF_A_SENDER],
  ['scheduled jobs', jobDomain, OF_EVERY_DOMAIN],
  ['notifications', noticeDomain, OF_A_SENDER],
]

const outcomeOf = ({ told, kept, delivered }: Played) => ({ told, kept, delivered })
const actsOf = (make: MakesDomain) => make(sessionWorld(), null).acts

describe.each(DOMAINS)('a handoff cannot be told from the outcome of %s', (_name, make, faults) => {
  const acts = actsOf(make)
  const scriptOf = (seed: number) => stepsOf(seed, Object.keys(acts), LENGTH)

  it('every script ends the same with handoffs in it and without, and an agent the work has left changes nothing', async () => {
    const covered = new Set<string>()
    let handoffs = 0
    for (let seed = 1; seed <= SCRIPTS; seed += 1) {
      const plain = await play(make, scriptOf(seed), false)
      const handed = await play(make, scriptOf(seed), true)
      expect({ seed, ...outcomeOf(handed) }).toEqual({ seed, ...outcomeOf(plain) })
      for (const answer of handed.strays) expect(answer).toMatchObject({ kind: 'refused' })
      for (const each of handed.covered) covered.add(each)
      handoffs += handed.handoffs
    }
    const expected = Object.entries(acts).flatMap(([name, { by }]) =>
      (by === 'agent' ? ['first', 'next'] : ['first', 'on-the-way', 'next']).map(
        phase => `${name}/${phase}`,
      ),
    )
    expect([...covered].toSorted()).toEqual(expected.toSorted())
    expect(handoffs).toBeGreaterThan(SCRIPTS)
  })

  it.each(faults)('a domain that is %s is told from the right one', async fault => {
    for (let seed = 1; seed <= LOOKED_AT; seed += 1) {
      const right = JSON.stringify(outcomeOf(await play(make, scriptOf(seed), false)))
      const wrong = await play(make, scriptOf(seed), true, fault).then(outcomeOf, String)
      if (JSON.stringify(wrong) !== right) return
    }
    expect.unreachable(`no script of ${String(LOOKED_AT)} shows it`)
  })
})
