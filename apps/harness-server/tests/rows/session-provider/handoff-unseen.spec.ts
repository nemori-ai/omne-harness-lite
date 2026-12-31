import { describe, expect, it } from 'vitest'
import { dispatchDomain } from '../../support/unseen/dispatches.ts'
import { goalDomain } from '../../support/unseen/goals.ts'
import { imDomain } from '../../support/unseen/im.ts'
import { jobDomain } from '../../support/unseen/jobs.ts'
import { longRunDomain } from '../../support/unseen/long-runs.ts'
import { noticeDomain } from '../../support/unseen/notices.ts'
import { play, stepsOf, type MakesDomain, type Played } from '../../support/unseen/play.ts'
import { sessionWorld, type Fault } from '../../support/unseen/sessions.ts'

const LENGTH = 24
const SCRIPTS = 25
/** How many scripts a mistake may take to show itself. */
const LOOKED_AT = 30

/** Each with the mistakes that show in what it does. */
const DOMAINS: readonly (readonly [string, MakesDomain, readonly Fault[]])[] = [
  ['goals', goalDomain(false), ['keyed-by-segment', 'drops-what-comes-between']],
  [
    'goals a session sets itself',
    goalDomain(true),
    ['keyed-by-segment', 'drops-what-comes-between'],
  ],
  ['dispatches and messages', dispatchDomain, ['keyed-by-segment', 'drops-what-comes-between']],
  ['scheduled jobs', jobDomain, ['keyed-by-segment', 'handed-off-is-done']],
  ['long runs', longRunDomain, ['keyed-by-segment', 'drops-what-comes-between']],
  ['talks with colleagues', imDomain, ['keyed-by-segment', 'drops-what-comes-between']],
  ['notifications', noticeDomain, ['keyed-by-segment', 'drops-what-comes-between']],
]

const outcomeOf = ({ told, kept, delivered }: Played) => ({ told, kept, delivered })

describe.each(DOMAINS)(
  'a handoff cannot be told from the outcome of %s (HS-88)',
  (_name, make, faults) => {
    const scriptsOf = async () => {
      const { acts } = await make(sessionWorld())
      return { acts, scriptOf: (seed: number) => stepsOf(seed, Object.keys(acts), LENGTH) }
    }

    // Slow: it plays every script twice through whole sessions, seconds of computing for one domain.
    it(
      'every script ends the same with handoffs in it and without',
      { tags: ['slow'] },
      async () => {
        const { acts, scriptOf } = await scriptsOf()
        const covered = new Set<string>()
        let handoffs = 0
        for (let seed = 1; seed <= SCRIPTS; seed += 1) {
          const plain = await play(make, scriptOf(seed), false)
          const handed = await play(make, scriptOf(seed), true)
          expect({ seed, ...outcomeOf(handed) }).toEqual({ seed, ...outcomeOf(plain) })
          for (const each of handed.covered) covered.add(each)
          handoffs += handed.handoffs
        }
        const expected = Object.entries(acts).flatMap(([name, { by }]) =>
          (by === 'agent' ? ['first', 'next'] : ['first', 'closing', 'between', 'next']).map(
            phase => `${name}/${phase}`,
          ),
        )
        expect([...covered].toSorted()).toEqual(expected.toSorted())
        expect(handoffs).toBeGreaterThan(SCRIPTS)
      },
    )

    it.each(faults)('a domain that meets it %s is told from the right one', async fault => {
      const { scriptOf } = await scriptsOf()
      for (let seed = 1; seed <= LOOKED_AT; seed += 1) {
        const right = JSON.stringify(outcomeOf(await play(make, scriptOf(seed), false)))
        const wrong = await play(make, scriptOf(seed), true, fault).then(outcomeOf, String)
        if (JSON.stringify(wrong) !== right) return
      }
      expect.unreachable(`no script of ${String(LOOKED_AT)} shows it`)
    })
  },
)
