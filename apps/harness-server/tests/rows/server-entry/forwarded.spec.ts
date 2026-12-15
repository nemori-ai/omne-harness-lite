import type { ForwardedAnswer, ForwardedCall, ServerEntry } from '@omne-harness/server-entry'
import { describe, expect, it } from 'vitest'
import type { Here, Locality, UnitRef } from '../../../src/locality/index.ts'
import { FORWARDED_TOPIC, forwardingOver } from '../../../src/rows/server-entry/forwarded.ts'

type Bus = Map<string, Here<unknown, unknown>>

/** Workers of one daemon: what one asks another crosses as JSON, as over the unit port. */
function processOf(bus: Bus, self: string): Locality {
  return {
    body<A, R>(topic: string, of: (asking: A) => UnitRef, here: Here<A, R>) {
      bus.set(`${topic}@${self}`, here as Here<unknown, unknown>)
      return {
        async ask(asking: A) {
          const unit = of(asking)
          const there = bus.get(`${topic}@${unit.kind === 'slot' ? unit.slot : self}`)
          if (there === undefined) return { kind: 'unavailable', diagnostic: 'unit_holder_down' }
          const answer = JSON.parse(
            JSON.stringify(await there.answer(JSON.parse(JSON.stringify(asking)))),
          )
          const read = here.read(answer)
          return read === undefined
            ? { kind: 'unknown', diagnostic: 'unreadable' }
            : { kind: 'answered', answer: read }
        },
        withdraw: () => void bus.delete(`${topic}@${self}`),
      }
    },
  } as unknown as Locality
}

const CALL: ForwardedCall = {
  protocol: { name: 'session', major: 1 },
  operation: 'send-input',
  body: { session: 's-1' },
  tenant: 'tenant-a',
  id: 'call-1',
  caller: { login: 'login-1' },
}

function entryAnswering(answer: ForwardedAnswer | undefined) {
  const handed: ForwardedCall[] = []
  const entry = {
    callForwarded: async (call: ForwardedCall) => {
      handed.push(call)
      if (answer === undefined) throw new Error('entry broke')
      return answer
    },
  } as unknown as ServerEntry
  return { entry, handed }
}

describe('a call one worker hands to the entry of the worker its gate named', () => {
  it('reaches that entry as it was made, and its answer comes back as that entry gave it', async () => {
    const bus: Bus = new Map()
    const there = entryAnswering({ kind: 'settled', outcome: 'succeeded', body: { n: 1 } })
    const here = forwardingOver(processOf(bus, 'worker-1'), () => undefined)
    forwardingOver(processOf(bus, 'worker-2'), () => there.entry)
    expect(await here.forward('worker-2', CALL)).toEqual({
      kind: 'settled',
      outcome: 'succeeded',
      body: { n: 1 },
    })
    expect(there.handed).toEqual([CALL])
  })

  it('brings back the worker the one named names in turn', async () => {
    const bus: Bus = new Map()
    const there = entryAnswering({ kind: 'elsewhere', owner: 'worker-3' })
    const here = forwardingOver(processOf(bus, 'worker-1'), () => undefined)
    forwardingOver(processOf(bus, 'worker-2'), () => there.entry)
    expect(await here.forward('worker-2', CALL)).toEqual({ kind: 'elsewhere', owner: 'worker-3' })
  })

  it('is lost when the worker named cannot be asked, or its answer cannot be read', async () => {
    const bus: Bus = new Map()
    const here = forwardingOver(processOf(bus, 'worker-1'), () => undefined)
    expect(await here.forward('worker-9', CALL)).toEqual({ kind: 'lost' })
    for (const [worker, made] of [
      ['worker-3', { kind: 'made-up' }],
      ['worker-4', { kind: 'lost' }],
      ['worker-5', null],
      ['worker-6', 'settled'],
    ] as const) {
      bus.set(`${FORWARDED_TOPIC}@${worker}`, {
        answer: async () => made,
      } as unknown as Here<unknown, unknown>)
      expect(await here.forward(worker, CALL)).toEqual({ kind: 'lost' })
    }
  })

  it('answers not executed where the worker named has no entry yet, and stops answering once withdrawn', async () => {
    const bus: Bus = new Map()
    const here = forwardingOver(processOf(bus, 'worker-1'), () => undefined)
    const there = forwardingOver(processOf(bus, 'worker-2'), () => undefined)
    expect(await here.forward('worker-2', CALL)).toEqual({
      kind: 'answer',
      answer: { kind: 'not-executed', reason: 'unavailable' },
    })
    there.withdraw()
    expect(await here.forward('worker-2', CALL)).toEqual({ kind: 'lost' })
  })
})
