import { Context } from '@deepseek-ai/cordis'
import type { ModelObservationHost } from '@omne-harness/model/commands'
import { createModelStreamLocalPlugin } from '@omne-harness/model-host-local/cordis'
import { expect, it } from 'vitest'

/** A source that records what it was asked and answers each face with its own name. */
function sourceOf(asked: string[]): ModelObservationHost<unknown> {
  return {
    references: {
      current: async () => (asked.push('host-current'), { ok: 'host' }),
    },
    observation: {
      observe: () => {
        asked.push('host-observe')
        return (async function* () {})()
      },
    },
  } as unknown as ModelObservationHost<unknown>
}

const access = { access: { principal: 'p', tenant: 't' }, reference: 'r' } as never
const watch = { ref: 'ref', access: { principal: 'p', tenant: 't' } } as never

it('publishes the faces the assembly puts before the host, and the host its own for the rest', async () => {
  const asked: string[] = []
  const handed: string[] = []
  const root = new Context()
  const fiber = root.plugin({
    name: 'streams',
    apply: createModelStreamLocalPlugin({
      source: sourceOf(asked),
      streams: (local, ctx) => {
        handed.push(ctx === undefined ? 'no-ctx' : 'ctx')
        return {
          references: {
            current: async input => (
              asked.push('between-current'),
              local.references.current(input)
            ),
          },
        }
      },
    }),
  })
  await fiber.await()
  expect(await root.modelStreamReferences!.current(access)).toEqual({ ok: 'host' })
  for await (const _ of root.modelStreamObservation!.observe(watch)) break
  expect(asked).toEqual(['between-current', 'host-current', 'host-observe'])
  expect(handed).toEqual(['ctx'])
  await fiber.dispose()
})

it('publishes the host faces as they are when the assembly puts nothing before them', async () => {
  const asked: string[] = []
  const root = new Context()
  const fiber = root.plugin({
    name: 'streams',
    apply: createModelStreamLocalPlugin({ source: sourceOf(asked) }),
  })
  await fiber.await()
  expect(await root.modelStreamReferences!.current(access)).toEqual({ ok: 'host' })
  expect(asked).toEqual(['host-current'])
  await fiber.dispose()
})
