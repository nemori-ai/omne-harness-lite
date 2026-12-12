import { expect, it } from 'vitest'
import { judgeAdmit } from '@omne-harness/model-contract/provider'
import { createMemoryModelCommands } from '@omne-harness/model/testing'
import { fixture, unbox } from './memory-fixture.ts'

const UNTIL = '2026-10-19T02:00:00.000Z'
const LATER = '2026-10-19T03:00:00.000Z'

function admitting() {
  const f = fixture()
  const { commands } = createMemoryModelCommands(f.options)
  const warmthOf = async () => unbox(await commands.loadControl(f.admit)).state.warmth
  return { ...f, commands, warmthOf }
}

it('keeps the wish an admission carries from the first write of the call', async () => {
  const f = admitting()
  unbox(await f.commands.admit({ ...f.admit, warmth: { until: UNTIL } }))
  expect(await f.warmthOf()).toEqual({ until: UNTIL })
})

it('admits with no wish as it did: the call wants none', async () => {
  const f = admitting()
  unbox(await f.commands.admit(f.admit))
  expect(await f.warmthOf()).toBe(undefined)
})

it('takes the same admission asked again with a later instant as the admission it was, and keeps the first wish', async () => {
  const f = admitting()
  const first = unbox(await f.commands.admit({ ...f.admit, warmth: { until: UNTIL } }))
  const again = unbox(await f.commands.admit({ ...f.admit, warmth: { until: LATER } }))
  expect(again).toEqual({ ...first, recovered: true })
  expect(await f.warmthOf()).toEqual({ until: UNTIL })
  // And with none at all: a caller that lost its wish over a restart asks the same call.
  expect(unbox(await f.commands.admit(f.admit))).toEqual({ ...first, recovered: true })
})

it('refuses a wish whose instant cannot be read, and writes no call', async () => {
  const f = admitting()
  expect(await f.commands.admit({ ...f.admit, warmth: { until: 'soon' } })).toEqual({
    failure: { kind: 'invalid', field: 'warmth.until', reason: 'instant' },
  })
  expect('failure' in (await f.commands.loadControl(f.admit))).toBe(true)
})

it('judges the shape of the wish: one instant, and nothing else', () => {
  const f = fixture()
  const judged = (warmth: unknown) => judgeAdmit({ ...f.admit, warmth } as never)
  expect(judged({ until: UNTIL })).toMatchObject({ ok: { warmth: { until: UNTIL } } })
  for (const warmth of [
    null,
    'soon',
    [],
    {},
    { until: 1 },
    { until: '' },
    { until: UNTIL, more: 1 },
  ])
    expect('failure' in judged(warmth)).toBe(true)
  // A field the admission does not know is refused as before.
  expect(judgeAdmit({ ...f.admit, other: 1 } as never)).toEqual({
    failure: { field: '', reason: 'unknown-field' },
  })
})
