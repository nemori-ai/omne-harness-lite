import { Context } from '@deepseek-ai/cordis'
import type { ForwardedAnswer, ForwardedCall, ServerEntry } from '@omne-harness/server-entry'
import { expect, it } from 'vitest'
import {
  LocalityService,
  type Here,
  type LocalityRuntime,
  type UnitRef,
} from '../../../src/locality/index.ts'
import { forwardedCalls, forwardingOver } from '../../../src/rows/server-entry/forwarded.ts'

type Bus = Map<string, Here<unknown, unknown>>

/** The bodies of one worker over a bus every worker of the test shares. */
const bodiesOf = (bus: Bus, self: string) =>
  ({
    body<A, R>(topic: string, of: (asking: A) => UnitRef, here: Here<A, R>) {
      bus.set(`${topic}@${self}`, here as Here<unknown, unknown>)
      return {
        async ask(asking: A) {
          const unit = of(asking)
          const there = bus.get(`${topic}@${unit.kind === 'slot' ? unit.slot : self}`)
          if (there === undefined) return { kind: 'unavailable', diagnostic: 'unit_holder_down' }
          const read = here.read(await there.answer(asking))
          return read === undefined
            ? { kind: 'unknown', diagnostic: 'unreadable' }
            : { kind: 'answered', answer: read }
        },
        withdraw: () => void bus.delete(`${topic}@${self}`),
      }
    },
  }) as unknown as LocalityRuntime

const CALL: ForwardedCall = {
  protocol: { name: 'session', major: 1 },
  operation: 'send-input',
  body: { session: 's-1' },
  tenant: 'tenant-a',
  id: 'call-1',
  caller: { login: 'login-1' },
}

const SETTLED: ForwardedAnswer = { kind: 'settled', outcome: 'succeeded', body: {} }
const NOT_HERE: ForwardedAnswer = {
  kind: 'answer',
  answer: { kind: 'not-executed', reason: 'unavailable' },
}

it('hands calls over only while the locality of the process is there, and stops answering for it once it goes', async () => {
  const bus: Bus = new Map()
  const entry = { callForwarded: async () => SETTLED } as unknown as ServerEntry
  forwardingOver(bodiesOf(bus, 'worker-2') as never, () => entry)
  const ctx = new Context()
  const forward = forwardedCalls(ctx, () => undefined)
  expect(await forward('worker-2', CALL)).toEqual(NOT_HERE)
  const scope = await ctx.plugin({
    name: 'locality',
    apply: child => void new LocalityService(child, bodiesOf(bus, 'worker-1')),
  })
  expect(await forward('worker-2', CALL)).toEqual(SETTLED)
  expect(bus.has('entry.forwarded-call@worker-1')).toBe(true)
  await scope.dispose()
  expect(await forward('worker-2', CALL)).toEqual(NOT_HERE)
  expect(bus.has('entry.forwarded-call@worker-1')).toBe(false)
})
