import { describe, expect, it } from 'vitest'
import { judgeRunStart, loopSelection } from '@omne-harness/session-contract'
import {
  creation,
  evidence,
  inputId,
  operationId,
  ordinaryInput,
  succeeded,
} from '@omne-harness/session-contract/testing'
import {
  FIRST,
  begin,
  continuation,
  createOf,
  end,
  handIn,
  handOff,
  inputOf,
  settle,
  take,
  taskOf,
  valueFrom,
  world,
  type Scene,
  type Sender,
} from './line-scene.ts'

const ORIGIN = 'session-1'

/** A session that took its first input and handed its work on; its Run is still going. */
async function handedOff(before: (s: Scene) => Promise<unknown> = async () => undefined) {
  const w = world()
  const s = await begin(w.first)
  await handIn(s, FIRST)
  await take(s, '1', [FIRST])
  await before(s)
  succeeded(await handOff(s), 'handoff')
  const { successor } = taskOf(await s.read())
  return { w, s, successor, continued: { failure: { kind: 'continued', successor } } }
}
const freeze = (s: Scene) =>
  s.commit({
    kind: 'freeze',
    input: {
      ...s.base,
      operation: operationId('freeze'),
      verdict: { cause: 'tool-shape-lost', capability: 'probe', evidence: evidence('freeze') },
    },
  })

async function cancel(s: Scene) {
  const { run } = await s.active()
  succeeded(
    await s.commit({
      kind: 'cancelRun',
      input: { ...s.base, operation: operationId('cancel'), run: run.run, urgency: 'graceful' },
    }),
    'cancel',
  )
}

describe('an input that reaches a session whose work another one continues', () => {
  it('goes on when the system or a plugin sends it, while the Run is going and after it ended', async () => {
    const { w, s, continued } = await handedOff()
    expect(await w.send(ORIGIN, 'system', 'going')).toEqual(continued)
    expect(await w.send(ORIGIN, 'plugin', 'going')).toEqual(continued)
    const after = await end(s, '2', 'completed')
    expect(await w.send(ORIGIN, 'system', 'ended')).toEqual(continued)
    expect(await w.send(ORIGIN, 'plugin', 'ended')).toEqual(continued)
    expect((await s.read()).pending).toEqual([])
    expect(judgeRunStart(after, 'interactive')).toEqual({ kind: 'no-input' })
  })

  it('goes on as the same answer once that session is archived or frozen', async () => {
    const archived = await handedOff()
    await end(archived.s, '2', 'completed')
    await archived.s.control('archive')
    expect(await archived.w.send(ORIGIN, 'system', 'late')).toEqual(archived.continued)
    expect(await archived.w.send(ORIGIN, 'person', 'late')).toEqual({
      failure: { kind: 'archived' },
    })

    const frozen = await handedOff()
    await end(frozen.s, '2', 'completed')
    succeeded(await freeze(frozen.s), 'freeze')
    expect(await frozen.w.send(ORIGIN, 'plugin', 'late')).toEqual(frozen.continued)
    expect(await frozen.w.send(ORIGIN, 'person', 'late')).toMatchObject({
      failure: { kind: 'frozen' },
    })
  })

  it('is one input when its answer was lost before the handoff and it is sent again after', async () => {
    const w = world()
    const s = await begin(w.first)
    await handIn(s, FIRST)
    await take(s, '1', [FIRST])
    const first = succeeded(await w.send(ORIGIN, 'system', 'once'), 'first')
    succeeded(await handOff(s), 'handoff')
    expect(taskOf(await s.read()).forwarded).toEqual([inputOf(s, 'once')])
    const again = succeeded(await w.send(ORIGIN, 'system', 'once'), 'again')
    expect(again).toEqual({ ...first, recovered: true })
    await end(s, '2', 'completed')
    expect(await w.send(ORIGIN, 'system', 'once')).toHaveProperty('ok.recovered', true)
  })

  it('stays when a person speaks there: with the handoff while the Run is going, an ordinary Run after it', async () => {
    const { w, s } = await handedOff()
    succeeded(await w.send(ORIGIN, 'person', 'going'), 'going')
    const after = await end(s, '2', 'completed')
    expect(taskOf(after).forwarded).toEqual([inputOf(s, 'going')])
    succeeded(await w.send(ORIGIN, 'person', 'ended'), 'ended')
    expect(judgeRunStart(await s.read(), 'interactive')).toEqual({
      kind: 'eligible',
      initial: [inputOf(s, 'ended')],
    })
  })

  it('goes on when it is a forward, whoever spoke it', async () => {
    const { w, s, continued } = await handedOff()
    const { session } = s.base
    expect(await w.forward(session, 'person', FIRST)).toEqual(continued)
    expect(await w.forward(session, 'system', FIRST)).toEqual(continued)
  })

  it('is not told where to go while the admission of it cannot be told', async () => {
    const { w } = await handedOff()
    const source = 'nobody.declared' as never
    expect(await w.send(ORIGIN, 'system', 'unknown', { source })).toMatchObject({
      failure: { kind: 'unavailable', owner: 'session-intake' },
    })
  })

  it('that chose the loop, as a call that comes in does, stays: it opens a Run there once that Run ended', async () => {
    const { s } = await handedOff()
    const call = (name: string) =>
      s.commit({
        kind: 'accept',
        input: {
          ...s.base,
          operation: operationId(name),
          value: ordinaryInput(name),
          reselect: { loop: 'live', authorization: evidence('live') },
        },
      })
    succeeded(await call('call'), 'a call while the Run is ending')
    const after = await end(s, '2', 'completed')
    expect(loopSelection(after)).toEqual({ kind: 'named', name: 'live' })
    expect(after.pending).toEqual([ordinaryInput('call').input])
    expect(taskOf(after).forwarded).toEqual([])
    expect(judgeRunStart(after, 'interactive')).toMatchObject({ kind: 'eligible' })
  })

  it('stays when it answers a card or belongs to a call of that session', async () => {
    const { s } = await handedOff()
    await end(s, '2', 'completed')
    const accept = (name: string, value: object) =>
      s.commit({
        kind: 'accept',
        input: { ...s.base, operation: operationId(name), value: value as never },
      })
    const destination = evidence('destination')
    expect(
      await accept('card', {
        kind: 'card-decision',
        card: evidence('card'),
        decision: evidence('decision'),
        destination,
      }),
    ).toHaveProperty('ok')
    expect(
      await accept('business', {
        kind: 'business',
        owner: 'tool',
        input: evidence('business'),
        destination,
      }),
    ).toHaveProperty('ok')
  })
})

describe('an urgent input for a session whose work another one continues', () => {
  it('goes on when the system sends it, and interrupts the Run when a person does', async () => {
    const { w, s, continued } = await handedOff()
    const { run } = await s.active()
    const urgent = (sender: Sender) =>
      w.as(sender, () =>
        s.commit({
          kind: 'interrupt',
          input: {
            ...s.base,
            operation: operationId(`urgent-${sender}`),
            run: run.run,
            urgent: valueFrom(sender, inputId(`urgent-${sender}`)),
            decision: evidence('urgent'),
          },
        }),
      )
    expect(await urgent('system')).toEqual(continued)
    expect(await urgent('person')).toHaveProperty('ok')
  })
})

describe('the end of the Run that handed off', () => {
  const later = { afterRun: true } as const

  it('sends on everything still pending, in the order it came, and settles only then', async () => {
    const w = world()
    const s = await begin(w.first)
    await handIn(s, FIRST)
    await take(s, '1', [FIRST])
    succeeded(await w.send(ORIGIN, 'person', 'a', later), 'a')
    succeeded(await w.send(ORIGIN, 'system', 'b'), 'b')
    succeeded(await w.send(ORIGIN, 'person', 'c'), 'c')
    await handIn(s, inputOf(s, 'c'))
    succeeded(await handOff(s), 'handoff')
    succeeded(await w.send(ORIGIN, 'person', 'd', later), 'd')
    succeeded(await w.send(ORIGIN, 'person', 'e'), 'e')
    const going = await s.read()
    expect(await settle(s, taskOf(going))).toMatchObject({
      failure: { kind: 'invalid', reason: 'the Run that handed off has not ended' },
    })
    const after = await end(s, '2', 'completed')
    const ids = ['a', 'b', 'c', 'd', 'e'].map(name => inputOf(s, name))
    expect(taskOf(after)).toMatchObject({ forwarded: ids, held: [] })
    expect(after.pending).toEqual([])
    expect(after.deferredInputs ?? []).toEqual([])
    expect(judgeRunStart(after, 'interactive')).toEqual({ kind: 'no-input' })
    expect(await settle(s, taskOf(after))).toHaveProperty('ok')
  })

  it.each(['failed', 'cancelled'] as const)(
    'sends them on although it %s, and leaves nobody waited for',
    async outcome => {
      const { w, s } = await handedOff()
      succeeded(await w.send(ORIGIN, 'person', 'late'), 'late')
      if (outcome === 'cancelled') await cancel(s)
      else await end(s, '2', outcome)
      const after = await s.read()
      expect(taskOf(after).forwarded).toEqual([inputOf(s, 'late')])
      expect(after.pending).toEqual([])
      expect(after.awaitingPerson).toBeUndefined()
      expect(after.unanswered).toBeUndefined()
    },
  )

  it('sends them on although the session is archived or frozen in that Run', async () => {
    const archived = await handedOff()
    succeeded(await archived.w.send(ORIGIN, 'person', 'late'), 'late')
    await archived.s.control('archive')
    const kept = await archived.s.read()
    expect(taskOf(kept).forwarded).toEqual([inputOf(archived.s, 'late')])
    expect(await settle(archived.s, taskOf(kept))).toHaveProperty('ok')

    const frozen = await handedOff()
    succeeded(await frozen.w.send(ORIGIN, 'person', 'late'), 'late')
    succeeded(await freeze(frozen.s), 'freeze')
    const after = await end(frozen.s, '2', 'completed')
    expect(taskOf(after).forwarded).toEqual([inputOf(frozen.s, 'late')])
  })

  it('does not send on what the Run took', async () => {
    const { w, s } = await handedOff()
    succeeded(await w.send(ORIGIN, 'person', 'taken'), 'taken')
    await handIn(s, inputOf(s, 'taken'))
    await take(s, '2', [inputOf(s, 'taken')])
    expect(taskOf(await end(s, '3', 'completed')).forwarded).toEqual([])
  })
})

describe('one head of a line', () => {
  it('a session hands its work on once, also in an ordinary Run after it', async () => {
    const { w, s, successor } = await handedOff()
    const refused = { failure: { kind: 'invalid', field: 'ended' } }
    expect(await handOff(s, 'again')).toMatchObject(refused)
    await end(s, '2', 'completed')
    succeeded(await w.send(ORIGIN, 'person', 'more'), 'more')
    await s.start('second')
    expect(await handOff(s, 'again')).toMatchObject(refused)
    expect((await s.read()).continuedBy).toBe(successor)
  })

  it('a session created to keep its work never hands it on', async () => {
    const w = world()
    const s = await begin(w.first, creation({ noHandoff: true }))
    expect(await handOff(s)).toMatchObject({ failure: { kind: 'invalid', field: 'ended' } })
  })

  it('the session that goes on is of the line, and hands it on in its turn', async () => {
    const { w, s, successor } = await handedOff()
    const next = w.at(successor)
    succeeded(await createOf(next, continuation(await s.read())), 'create')
    expect(await next.read()).toMatchObject({ line: ORIGIN })
    succeeded(await w.send(successor, 'person', 'go on'), 'go on')
    await next.start()
    succeeded(await handOff(next), 'second handoff')
    const third = w.at(taskOf(await next.read()).successor)
    succeeded(await createOf(third, continuation(await next.read())), 'create')
    const made = await third.read()
    expect(made.line).toBe(ORIGIN)
    expect(made.relation).toMatchObject({ chain: [ORIGIN, successor] })
  })
})
