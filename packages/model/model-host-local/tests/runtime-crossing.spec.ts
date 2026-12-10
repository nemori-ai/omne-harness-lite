// What an assembly may put between this runtime and the callers and consumers that live in another process.
import { expect, it } from 'vitest'
import type { ModelCrossingLocal } from '../src/cordis.ts'
import { CONSUMER, scriptedReceiver, until, world } from './support/push-world.ts'

it('hands the assembly its own calls once, and publishes the calls the assembly puts before them', async () => {
  const handed: ModelCrossingLocal[] = []
  const went: string[] = []
  const w = world({
    crossing: local => {
      handed.push(local)
      return {
        calls: {
          ...local.calls,
          admit: input => (went.push('admit'), local.calls.admit(input)),
          contact: input => (went.push('contact'), local.calls.contact(input)),
        },
      }
    },
  })
  await w.services()
  await w.load()
  await w.register(scriptedReceiver().receiver)
  await w.admit('one')
  await w.contact('one')
  expect(handed).toHaveLength(1)
  expect(went).toEqual(['admit', 'contact'])
})

it('asks the assembly which receiver a delivery goes to, with its consumer and the one registered here', async () => {
  const asked: unknown[] = []
  const through: string[] = []
  let handed: ModelCrossingLocal | undefined
  const w = world({
    crossing: local => {
      handed = local
      return {
        receiver: (consumer, registered) => {
          asked.push([consumer.owner, registered !== null])
          if (registered === null) return null
          return {
            push: input => {
              through.push(input.delivery.kind)
              return registered.push(input)
            },
          }
        },
      }
    },
  })
  await w.services()
  await w.load()
  const scripted = scriptedReceiver()
  await w.register(scripted.receiver)
  await w.admit('one')
  await until(() => w.record('one')?.cleanup === 'released', 'the push, ACK and cleanup')
  expect(asked[0]).toEqual([CONSUMER, true])
  expect(through).toEqual(['result'])
  expect(scripted.pushes).toHaveLength(1)
  expect(handed?.receiverOf(CONSUMER)).not.toBeNull()
  expect(handed?.receiverOf('nobody')).toBeNull()
})

it('keeps a result waiting for a receiver when the assembly gives none, as when none is registered', async () => {
  const asked: unknown[] = []
  const w = world({
    crossing: () => ({
      receiver: (consumer, registered) => {
        asked.push([consumer.owner, registered])
        return registered
      },
    }),
  })
  await w.services()
  await w.load()
  await w.admit('one')
  await until(() => w.record('one')?.result?.standing.status === 'waiting', 'the waiting result')
  expect(w.record('one')?.result?.standing).toEqual({ status: 'waiting', reason: 'no-receiver' })
  expect(asked[0]).toEqual([CONSUMER, null])
})

it('tells the assembly once when the runtime is taken away', async () => {
  let closed = 0
  const w = world({ crossing: () => ({ close: () => void (closed += 1) }) })
  await w.services()
  const loaded = w.load()
  await loaded
  expect(closed).toBe(0)
  await loaded.dispose()
  expect(closed).toBe(1)
})

it('publishes its own calls and receivers as they are when the assembly puts nothing between', async () => {
  const w = world({ crossing: () => ({}) })
  await w.services()
  await w.load()
  const scripted = scriptedReceiver()
  await w.register(scripted.receiver)
  await w.admit('one')
  await until(() => w.record('one')?.cleanup === 'released', 'the push, ACK and cleanup')
  expect(scripted.pushes).toHaveLength(1)
})
