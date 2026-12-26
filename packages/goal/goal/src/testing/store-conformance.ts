import {
  goalKey,
  GoalLineIdSchema,
  NO_PROGRESS,
  NO_EXAMINATION,
  NO_READINGS,
  validateDraft,
  type GoalRecord,
} from '@omne-harness/goal-contract'
import type { GoalStore, StoreAnswer, StoreRead } from '../store.ts'

export type StoreConformanceCase = Readonly<{
  name: string
  /** Runs the case against a store of its own; rejects with what did not hold. */
  run(open: () => Promise<GoalStore>): Promise<void>
}>

const T1 = 'conformance-tenant-1'
const T2 = 'conformance-tenant-2'
const lineOf = (text: string) => GoalLineIdSchema.parse(text)
const L1 = lineOf('conformance-session-1')
const S1 = goalKey(L1)

function hold(condition: boolean, what: string): asserts condition {
  if (!condition) throw new Error(what)
}
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)

/** A goal as the first write of a session leaves it, in the generation and state asked for. */
export function conformanceGoal(change: Partial<GoalRecord> = {}, generation = 1): GoalRecord {
  const checked = validateDraft(
    { purpose: '把事做完', criteria: [{ statement: '做完了', evidence: { kind: 'person' } }] },
    { attendance: 'attended' },
  )
  if (checked.kind !== 'valid') throw new Error('conformance fixture')
  return {
    session: S1,
    version: 1,
    state: {
      status: 'active',
      attendance: 'attended',
      generation,
      revision: 1,
      rounds: 0,
      stalled: 0,
      gap: null,
    },
    body: checked.body,
    history: [
      {
        revision: 1,
        via: 'direct',
        words: '把事做完',
        draftedBy: 'person',
        confirmedBy: 'acc-1',
        operation: `op-${String(generation)}`,
        at: '2026-11-25T00:00:00.000Z',
      },
    ],
    readings: NO_READINGS,
    progress: NO_PROGRESS,
    since: '0',
    wake: null,
    observed: null,
    examination: NO_EXAMINATION,
    closure: null,
    ...change,
  }
}

function committed<T>(answer: StoreAnswer<T>): T {
  hold(answer.kind === 'committed', `the commit answered ${answer.kind}`)
  return answer.value
}
function read<T>(answer: StoreRead<T>): T {
  hold(answer.kind === 'read', 'the read was unavailable')
  return answer.value
}
const settled = (record: GoalRecord): GoalRecord => {
  const { attendance, generation, revision, rounds } = record.state as Extract<
    GoalRecord['state'],
    { status: 'active' }
  >
  const state = { status: 'settled', attendance, generation, revision, rounds } as const
  return { ...record, state: { ...state, outcome: { kind: 'cancelled' } } }
}

/** What every goal store holds, whatever keeps the rows. The memory store and the SQL store both run it. */
export const storeConformance: readonly StoreConformanceCase[] = [
  {
    name: 'a session without a goal reads as null, and its first write stands on version zero',
    async run(open) {
      const store = await open()
      hold(read(await store.latest(T1, S1)) === null, 'a goal nobody wrote was read')
      const goal = conformanceGoal()
      const result = committed(await store.commit(T1, { session: S1, expected: 0, next: goal }))
      hold(result.kind === 'written' && result.record.version === 1, 'the first write is version 1')
      hold(same(read(await store.latest(T1, S1)), goal), 'what was written is not what is read')
    },
  },
  {
    name: 'a write stands only on the version it was decided on',
    async run(open) {
      const store = await open()
      const goal = conformanceGoal()
      committed(await store.commit(T1, { session: S1, expected: 0, next: goal }))
      const again = committed(await store.commit(T1, { session: S1, expected: 0, next: goal }))
      hold(
        again.kind === 'stale' && same(again.current, goal),
        'a write on version zero stood twice',
      )
      const ahead = committed(await store.commit(T1, { session: S1, expected: 5, next: goal }))
      hold(ahead.kind === 'stale', 'a write on a version nobody wrote stood')
      hold(same(read(await store.latest(T1, S1)), goal), 'a stale write changed the goal')
    },
  },
  {
    name: 'a write takes the next version, whatever version the record handed in carries',
    async run(open) {
      const store = await open()
      const goal = conformanceGoal()
      committed(await store.commit(T1, { session: S1, expected: 0, next: goal }))
      const next = { ...goal, version: 40, wake: { kind: 'start', request: 'start/1/2' } } as const
      const result = committed(await store.commit(T1, { session: S1, expected: 1, next }))
      hold(
        result.kind === 'written' && result.record.version === 2,
        'the second write is version 2',
      )
      hold(
        read(await store.latest(T1, S1))?.version === 2,
        'the version read is not the one written',
      )
    },
  },
  {
    name: 'the next goal of a session is a row of its own; the latest is the one read',
    async run(open) {
      const store = await open()
      const first = conformanceGoal()
      committed(await store.commit(T1, { session: S1, expected: 0, next: first }))
      committed(await store.commit(T1, { session: S1, expected: 1, next: settled(first) }))
      const second = conformanceGoal({}, 2)
      const result = committed(await store.commit(T1, { session: S1, expected: 2, next: second }))
      hold(result.kind === 'written' && result.record.version === 3, 'the version goes on counting')
      const latest = read(await store.latest(T1, S1))
      hold(
        latest?.state.generation === 2 && latest.state.status === 'active',
        'the latest is the new goal',
      )
    },
  },
  {
    name: 'a session has one live goal at most: a second live row is not kept',
    async run(open) {
      const store = await open()
      committed(await store.commit(T1, { session: S1, expected: 0, next: conformanceGoal() }))
      const second = conformanceGoal({}, 2)
      const answer = await store.commit(T1, { session: S1, expected: 1, next: second })
      hold(answer.kind !== 'committed', 'a second live goal of the session was kept')
      hold(read(await store.latest(T1, S1))?.state.generation === 1, 'the first goal was replaced')
    },
  },
  {
    name: 'the goals that owe a reminder are listed until the debt is cleared',
    async run(open) {
      const store = await open()
      const owing = conformanceGoal({ wake: { kind: 'start', request: 'start/1/1' } })
      committed(await store.commit(T1, { session: S1, expected: 0, next: owing }))
      const other = { ...conformanceGoal(), session: goalKey(lineOf('conformance-session-2')) }
      committed(await store.commit(T1, { session: other.session, expected: 0, next: other }))
      hold(
        same(
          read(await store.owing(T1)).map(row => row.session),
          [S1],
        ),
        'the owing goal is listed',
      )
      committed(
        await store.commit(T1, { session: S1, expected: 1, next: { ...owing, wake: null } }),
      )
      hold(read(await store.owing(T1)).length === 0, 'a cleared debt is still listed')
    },
  },
  {
    name: 'a settled goal that owes its closure is written with it in one commit and listed until the debt is cleared',
    async run(open) {
      const store = await open()
      const live = conformanceGoal()
      committed(await store.commit(T1, { session: S1, expected: 0, next: live }))
      const closed = { ...settled(live), closure: { at: '2026-12-01T00:00:00.000Z' } }
      const written = committed(await store.commit(T1, { session: S1, expected: 1, next: closed }))
      hold(written.kind === 'written', 'the settling write stood')
      hold(same(read(await store.latest(T1, S1)), written.record), 'the closure is in the record')
      hold(same(read(await store.owing(T1)), [written.record]), 'the owing closure is listed')
      const next = { ...closed, closure: null }
      committed(await store.commit(T1, { session: S1, expected: 2, next }))
      hold(read(await store.owing(T1)).length === 0, 'a cleared closure is still listed')
    },
  },
  {
    name: 'a closure owed by a goal is cleared after the next goal was set; the next goal and its version stay as they are',
    async run(open) {
      const store = await open()
      const live = conformanceGoal()
      committed(await store.commit(T1, { session: S1, expected: 0, next: live }))
      const closed = { ...settled(live), closure: { at: '2026-12-01T00:00:00.000Z' } }
      committed(await store.commit(T1, { session: S1, expected: 1, next: closed }))
      const next = conformanceGoal({ version: 3 }, 2)
      const written = committed(await store.commit(T1, { session: S1, expected: 2, next }))
      hold(written.kind === 'written', 'the next goal stood')
      hold(committed(await store.closureTold(T1, S1, 1)) === null, 'the clearing stood')
      hold(read(await store.owing(T1)).length === 0, 'a cleared closure is still listed')
      hold(same(read(await store.latest(T1, S1)), written.record), 'the next goal was touched')
    },
  },
  {
    name: 'a closure cleared twice is cleared once, and a goal that is not there is left alone',
    async run(open) {
      const store = await open()
      const closed = { ...settled(conformanceGoal()), closure: { at: '2026-12-01T00:00:00.000Z' } }
      committed(await store.commit(T1, { session: S1, expected: 0, next: closed }))
      committed(await store.closureTold(T1, S1, 1))
      const once = read(await store.latest(T1, S1))
      committed(await store.closureTold(T1, S1, 1))
      committed(await store.closureTold(T1, S1, 7))
      hold(same(once, { ...closed, version: 1, closure: null }), 'the first clearing is not kept')
      hold(same(read(await store.latest(T1, S1)), once), 'a second clearing changed the goal')
    },
  },
  {
    name: 'a goal with a batch out is listed, taken or not, until the batch is back',
    async run(open) {
      const store = await open()
      const key = { revision: 1, written: 'call-1' }
      const batch = { key, criteria: ['A1' as const], delivery: 'owed' as const, ran: {} }
      const owed = conformanceGoal({ examination: { ...NO_EXAMINATION, batch, used: 1 } })
      committed(await store.commit(T1, { session: S1, expected: 0, next: owed }))
      hold(read(await store.owing(T1)).length === 1, 'the owed batch is not listed')
      const lost = {
        ...owed.examination,
        batch: { ...batch, delivery: 'unknown' as const, ran: {} },
      }
      committed(
        await store.commit(T1, { session: S1, expected: 1, next: { ...owed, examination: lost } }),
      )
      hold(
        read(await store.owing(T1)).length === 1,
        'a batch of unknown handing over is not listed',
      )
      const taken = {
        ...owed.examination,
        batch: { ...batch, delivery: 'handed' as const, ran: {} },
      }
      committed(
        await store.commit(T1, { session: S1, expected: 2, next: { ...owed, examination: taken } }),
      )
      hold(read(await store.owing(T1)).length === 1, 'a batch that was taken is not listed')
      const back = { ...owed.examination, batch: null }
      committed(
        await store.commit(T1, { session: S1, expected: 3, next: { ...owed, examination: back } }),
      )
      hold(read(await store.owing(T1)).length === 0, 'a batch that is back is still listed')
    },
  },
  {
    name: 'a goal is found by the session that examines for it while it is live, and by no other session',
    async run(open) {
      const store = await open()
      const examined = conformanceGoal({
        examination: { ...NO_EXAMINATION, examiner: 'examiner-1' },
      })
      committed(await store.commit(T1, { session: S1, expected: 0, next: examined }))
      hold(same(read(await store.examinedBy(T1, 'examiner-1')), examined), 'the goal is not found')
      hold(read(await store.examinedBy(T1, S1)) === null, 'the goal was found by its own session')
      hold(read(await store.examinedBy(T1, 'examiner-2')) === null, 'another session found it')
      hold(read(await store.examinedBy(T2, 'examiner-1')) === null, 'another tenant found it')
      const done = { ...settled(examined), version: 2 }
      committed(await store.commit(T1, { session: S1, expected: 1, next: done }))
      hold(read(await store.examinedBy(T1, 'examiner-1')) === null, 'a settled goal was found')
    },
  },
  {
    name: 'the goals that are not settled are listed with whether they are in progress and who examines for them, those of the tenant alone',
    async run(open) {
      const store = await open()
      hold(read(await store.live(T1)).length === 0, 'a tenant without goals lists one')
      const active = conformanceGoal({ session: goalKey(lineOf('live-b')) })
      const paused = conformanceGoal({
        session: goalKey(lineOf('live-a')),
        state: {
          ...active.state,
          status: 'paused',
          pause: { by: 'person' },
        } as GoalRecord['state'],
        examination: { ...NO_EXAMINATION, examiner: 'examiner-1' },
      })
      const over = settled(conformanceGoal({ session: goalKey(lineOf('live-c')) }))
      for (const next of [active, paused, over])
        committed(await store.commit(T1, { session: next.session, expected: 0, next }))
      const listed = [
        { key: paused.session, active: false, examiner: 'examiner-1' },
        { key: active.session, active: true, examiner: null },
      ]
      hold(same(read(await store.live(T1)), listed), 'the live goals are not as they were written')
      hold(read(await store.live(T2)).length === 0, 'another tenant lists them')
    },
  },
  {
    name: 'a session has one choice of decision model: the last one written, none after it was taken away, and its own alone',
    async run(open) {
      const store = await open()
      hold(read(await store.chosen(T1, L1)) === null, 'a session that chose none has a choice')
      const wrote = (answer: { kind: string }) => hold(answer.kind === 'committed', 'not written')
      wrote(await store.choose(T1, L1, 'typesafe/jev-1.14'))
      wrote(await store.choose(T1, L1, 'typesafe/jev-1.13'))
      hold(read(await store.chosen(T1, L1)) === 'typesafe/jev-1.13', 'the last choice is not read')
      hold(
        read(await store.chosen(T1, lineOf('another-session'))) === null,
        'another session reads it',
      )
      hold(read(await store.chosen(T2, L1)) === null, 'another tenant reads it')
      wrote(await store.choose(T1, L1, null))
      wrote(await store.choose(T1, L1, null))
      hold(read(await store.chosen(T1, L1)) === null, 'a choice taken away is still read')
      hold(read(await store.latest(T1, S1)) === null, 'a choice made a goal')
    },
  },
  {
    name: 'one tenant does not read or write the goals of another',
    async run(open) {
      const store = await open()
      committed(await store.commit(T1, { session: S1, expected: 0, next: conformanceGoal() }))
      hold(read(await store.latest(T2, S1)) === null, 'another tenant read the goal')
      const theirs = committed(
        await store.commit(T2, { session: S1, expected: 0, next: conformanceGoal() }),
      )
      hold(theirs.kind === 'written', 'another tenant could not write its own goal')
      hold(read(await store.owing(T2)).length === 0, 'another tenant owes nothing')
    },
  },
]
