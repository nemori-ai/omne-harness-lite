import { simulatedTime } from '@omne-harness/time-source/simulated'
import {
  instanceId,
  lineOfWork,
  type InstanceId,
  type LandingAttempt,
  type LandingStep,
  type LandingWord,
} from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import { createLandingJob, type LandingJobPorts } from '../../../src/rows/workspace-copies/job.ts'

const SOURCE = instanceId(`wsi_${'a'.repeat(26)}`)!
const OTHER = instanceId(`wsi_${'b'.repeat(26)}`)!
const COPY = instanceId(`wsi_${'c'.repeat(26)}`)!
const START = Date.parse('2030-01-01T00:00:00.000Z')
const MINUTE = 60_000
const ENDED: LandingStep = { kind: 'ended', copy: COPY, end: { kind: 'called-away' } }
const turns = async () => {
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve()
}

/** Steps are answered in turn, by source; one that has none left is idle. */
function world(steps: Partial<Record<InstanceId, LandingStep[]>>, tidy = { owed: 0, open: 0 }) {
  const time = simulatedTime({ wall: START })
  const seen = {
    steps: [] as InstanceId[],
    ended: 0,
    left: 0,
    tidied: 0,
    warned: [] as string[],
    asked: 0,
    taken: [] as string[],
  }
  const state = {
    due: Object.keys(steps) as InstanceId[],
    tidy,
    nextMs: null as number | null,
    attempt: null as LandingAttempt | null,
    isOver: false,
    words: [] as LandingWord[],
    isAway: false,
  }
  const ports: LandingJobPorts = {
    upkeep: {
      due: async () => ({ sources: state.due, nextMs: null }),
      async step(source) {
        seen.steps.push(source)
        return steps[source]?.shift() ?? { kind: 'idle' }
      },
      attemptAt: async () => state.attempt,
      tidy: async () => ((seen.tidied += 1), state.tidy),
      forget: async () => ({ nextMs: state.nextMs }),
      figuresOf: async () => null,
      words: async () => state.words,
      wordGoing: async () => true,
      wordTaken: async telling => {
        seen.taken.push(telling)
        state.words = state.words.filter(word => word.telling !== telling)
      },
    },
    isOver: async () => state.isOver,
    leave: async () => void ((seen.left += 1), (state.attempt = null)),
    ended: async () => void (seen.ended += 1),
    tell: async () => ((seen.asked += 1), state.isAway ? null : { kind: 'nobody' }),
    warn: line => seen.warned.push(line),
    retryMs: 1_000,
    retryCapMs: 30_000,
  }
  const job = createLandingJob(time.source, ports)
  const after = async (ms: number) => {
    time.advance(ms)
    await turns()
  }
  return { job, seen, state, after }
}

it('takes a source step by step until it is idle, and tells each landing that ended once', async () => {
  const { seen, job } = world({ [SOURCE]: [{ kind: 'more' }, { kind: 'more' }, ENDED] })
  await turns()
  expect(seen.steps).toEqual([SOURCE, SOURCE, SOURCE, SOURCE])
  expect(seen.ended).toBe(1)
  job.stop()
})

it('comes back to a landing that waits when it said so, and not before', async () => {
  const { seen, job, after } = world({
    [SOURCE]: [{ kind: 'waiting', untilMs: START + 5_000 }, ENDED],
  })
  await turns()
  expect(seen.steps).toHaveLength(1)
  await after(4_999)
  expect(seen.steps).toHaveLength(1)
  await after(1)
  expect(seen.ended).toBe(1)
  job.stop()
})

it('waits longer each time a source is hindered, says so once, and holds up no other source; one that is asked for does not wait it out', async () => {
  const hindered: LandingStep = { kind: 'hindered', reason: 'nobody can be asked' }
  const { seen, job, after } = world({
    [SOURCE]: Array.from({ length: 4 }, () => hindered),
    [OTHER]: [ENDED],
  })
  const steps = () => seen.steps.filter(each => each === SOURCE).length
  await turns()
  expect([steps(), seen.ended]).toEqual([1, 1])
  await after(1_000)
  expect(steps()).toBe(2)
  await after(1_000)
  expect(steps()).toBe(2)
  job.look()
  await turns()
  expect(steps()).toBe(2)
  job.asked(SOURCE)
  await turns()
  expect(steps()).toBe(3)
  expect(seen.warned).toHaveLength(2)
  job.stop()
})

it('leaves an attempt whose round is over before it takes a step, and none of a round that goes on', async () => {
  const { seen, state, job } = world({})
  await turns()
  state.attempt = { tenant: 't', line: lineOfWork('ses_1')! }
  job.asked(SOURCE)
  await turns()
  expect(seen.left).toBe(0)
  state.isOver = true
  job.asked(SOURCE)
  await turns()
  expect(seen.left).toBe(1)
  job.stop()
})

it('clears what is owed soon, looks at open copies ever less often, and rests when there is nothing', async () => {
  const { seen, state, job, after } = world({}, { owed: 1, open: 1 })
  await turns()
  expect(seen.tidied).toBe(1)
  state.tidy = { owed: 0, open: 1 }
  await after(MINUTE / 2)
  expect(seen.tidied).toBe(2)
  await after(15 * MINUTE)
  expect(seen.tidied).toBe(2)
  await after(15 * MINUTE)
  expect(seen.tidied).toBe(3)
  state.tidy = { owed: 0, open: 0 }
  await after(60 * MINUTE)
  expect(seen.tidied).toBe(4)
  await after(600 * MINUTE)
  expect(seen.tidied).toBe(4)
  job.stop()
})

it('lets go of what is kept for a time when that time is over', async () => {
  const { seen, state, job, after } = world({})
  state.nextMs = START + 10 * MINUTE
  await turns()
  state.nextMs = null
  await after(9 * MINUTE)
  expect(seen.tidied).toBe(1)
  await after(MINUTE)
  expect(seen.tidied).toBe(2)
  job.stop()
})

it('takes no step once it is stopped', async () => {
  const { seen, job, after } = world({ [SOURCE]: [{ kind: 'waiting', untilMs: START + 1_000 }] })
  await turns()
  job.stop()
  job.asked(SOURCE)
  await after(MINUTE)
  expect(seen.steps).toHaveLength(1)
})

it('tells what is owed once a source was worked at, and goes on trying while a session cannot be told', async () => {
  const { seen, state, job, after } = world({ [SOURCE]: [] })
  await turns()
  state.words = ['a', 'b'].map(telling => ({ telling }) as LandingWord)
  state.isAway = true
  job.asked(SOURCE)
  await turns()
  expect([seen.asked, seen.taken]).toEqual([2, []])
  state.isAway = false
  await after(2_000)
  expect(seen.taken).toEqual(['a', 'b'])
  job.stop()
})
