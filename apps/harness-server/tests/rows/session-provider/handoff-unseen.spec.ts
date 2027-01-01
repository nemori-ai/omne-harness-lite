import { describe, expect, it } from 'vitest'
import { dispatchDomain } from '../../support/unseen/dispatches.ts'
import { goalDomain } from '../../support/unseen/goals.ts'
import { imDomain } from '../../support/unseen/im.ts'
import { jobDomain } from '../../support/unseen/jobs.ts'
import { longRunDomain } from '../../support/unseen/long-runs.ts'
import { noticeDomain } from '../../support/unseen/notices.ts'
import {
  play,
  stepsOf,
  type MakesDomain,
  type Played,
  type Step,
  type Told,
} from '../../support/unseen/play.ts'
import { sessionWorld, type Fault } from '../../support/unseen/sessions.ts'

const LENGTH = 24
const SCRIPTS = 25

const step = (act: string, handoff: Step['handoff'], pick = 0): Step => ({
  act,
  pick,
  handoff,
  loses: false,
  settles: true,
})
type Shown = Readonly<Partial<Record<Fault, readonly Step[]>>>

/** Each with the mistakes that show in what it does, and the shortest script that comes to each. */
const DOMAINS: readonly (readonly [string, MakesDomain, Shown])[] = [
  [
    'goals',
    goalDomain(false),
    {
      'keyed-by-segment': [step('set', 'none'), step('read', 'next')],
      'drops-what-comes-between': [step('set', 'between')],
    },
  ],
  [
    'goals a session sets itself',
    goalDomain(true),
    {
      'keyed-by-segment': [step('set', 'none'), step('read', 'next')],
      'drops-what-comes-between': [step('set', 'between')],
    },
  ],
  [
    'dispatches and messages',
    dispatchDomain,
    {
      'keyed-by-segment': [step('dispatches', 'none'), step('lists', 'next')],
      'drops-what-comes-between': [step('hears', 'between')],
    },
  ],
  [
    'scheduled jobs',
    jobDomain,
    {
      'keyed-by-segment': [step('starts', 'none'), step('works', 'none'), step('starts', 'next')],
      'handed-off-is-done': [
        step('starts', 'none'),
        step('works', 'none'),
        step('looks', 'between'),
      ],
    },
  ],
  [
    'long runs',
    longRunDomain,
    {
      'keyed-by-segment': [step('reads', 'next')],
      // Pick 5 waits for the time of the next step.
      'drops-what-comes-between': [step('waits', 'none', 5), step('reads', 'between')],
    },
  ],
  [
    'talks with colleagues',
    imDomain,
    {
      'keyed-by-segment': [step('asks', 'none'), step('goesOnTalking', 'next')],
      // What was heard a moment ago goes to the session at the next look, when nobody spoke for a little while.
      'drops-what-comes-between': [
        step('asks', 'none'),
        step('answers', 'none'),
        step('looks', 'between'),
      ],
    },
  ],
  [
    'notifications',
    noticeDomain,
    {
      'keyed-by-segment': [step('subscribes', 'none', 2), step('subscribed', 'next')],
      // Pick 10 names the agent, whatever it subscribed to.
      'drops-what-comes-between': [step('happens', 'between', 10)],
    },
  ],
]

const NOT_DONE = new Set(['refused', 'notStarted', 'basis-unavailable', 'unavailable', 'unknown'])
/** The acts that never came to anything: comparing them shows nothing. */
function neverDone(told: readonly Told[]): readonly string[] {
  const answered = told.filter(each => each.length > 1) as [string, { kind: string } | null][]
  const done = new Set(
    answered
      .filter(([, answer]) => answer !== null && !NOT_DONE.has(answer.kind))
      .map(([act]) => act),
  )
  return [...new Set(answered.map(([act]) => act))].filter(act => !done.has(act))
}

/** What these work towards: a judge nobody understands would let none of them get there. */
const ACHIEVED = new Set(['goals', 'goals a session sets itself', 'scheduled jobs'])

const outcomeOf = ({ told, kept, delivered }: Played) => ({ told, kept, delivered })

describe.each(DOMAINS)(
  'a handoff cannot be told from the outcome of %s (HS-88)',
  (name, make, shown) => {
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
        const told: Told[] = []
        let achieved = false
        let handoffs = 0
        for (let seed = 1; seed <= SCRIPTS; seed += 1) {
          const plain = await play(make, scriptOf(seed), false)
          const handed = await play(make, scriptOf(seed), true)
          expect({ seed, ...outcomeOf(handed) }).toEqual({ seed, ...outcomeOf(plain) })
          for (const each of handed.covered) covered.add(each)
          told.push(...handed.told)
          achieved ||= JSON.stringify(outcomeOf(handed)).includes('"achieved"')
          handoffs += handed.handoffs
        }
        const expected = Object.entries(acts).flatMap(([name, { by }]) =>
          (by === 'agent' ? ['first', 'next'] : ['first', 'closing', 'between', 'next']).map(
            phase => `${name}/${phase}`,
          ),
        )
        expect([...covered].toSorted()).toEqual(expected.toSorted())
        expect(handoffs).toBeGreaterThan(SCRIPTS)
        expect(neverDone(told)).toEqual([])
        expect(achieved).toBe(ACHIEVED.has(name))
      },
    )

    const faults = Object.entries(shown) as [Fault, readonly Step[]][]
    const isTold = async (steps: readonly Step[], fault: Fault, handsOn = true) => {
      const right = JSON.stringify(outcomeOf(await play(make, steps, false)))
      const wrong = await play(make, steps, handsOn, fault).then(outcomeOf, String)
      return JSON.stringify(wrong) !== right
    }

    it.each(faults)(
      'a domain that meets it %s is told from the right one',
      async (fault, steps) => {
        const handed = await play(make, steps, true)
        expect(handed.handoffs).toBeGreaterThan(0)
        expect(outcomeOf(handed)).toEqual(outcomeOf(await play(make, steps, false)))
        expect(await isTold(steps, fault)).toBe(true)
        expect(await isTold(steps, fault, false), 'the handoff is what tells it').toBe(false)
      },
    )

    it.each(faults)(
      'a domain that meets it %s is told by one of the scripts',
      { tags: ['slow'] },
      async fault => {
        const { scriptOf } = await scriptsOf()
        for (let seed = 1; seed <= SCRIPTS; seed += 1)
          if (await isTold(scriptOf(seed), fault)) return
        expect.unreachable(`none of the ${String(SCRIPTS)} scripts shows it`)
      },
    )
  },
)
