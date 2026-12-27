import { expect, it, vi } from 'vitest'
import { sessionOpening } from '../src/model/session-opening.ts'

const SCOPE =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SHOP = { workspace: 'wsp_1', instance: 'wsi_1' }

function setup(made: unknown, found: unknown = { outcome: 'not-found' }) {
  const create = vi.fn(async (_body: Readonly<{ createCallId: string }>) => made)
  const query = vi.fn(async (_body: Readonly<{ createCallId: string }>) => found)
  const shown: unknown[] = []
  const opening = sessionOpening(
    { 'create-session': create, 'query-create-session': query } as never,
    (...asked) => shown.push(asked),
  )
  return { create, query, shown, opening }
}

it('one that is there is shown, with the tab that was named', async () => {
  const { opening, shown, create } = setup(null)
  const opened = await opening.open({ scope: SCOPE, in: { session: 'ses_a' }, side: 'files' })
  expect(opened).toEqual({ kind: 'opened', session: 'ses_a' })
  expect(shown).toEqual([['ses_a', 'files']])
  expect(create).not.toHaveBeenCalled()
})

it('for an instance a new one is made that works in it, and is shown', async () => {
  const { opening, shown, create } = setup({
    outcome: 'succeeded',
    body: { session: 'ses_new', recovered: false },
  })
  const opened = await opening.open({ scope: SCOPE, in: SHOP, side: null })
  expect(opened).toEqual({ kind: 'opened', session: 'ses_new' })
  expect(create.mock.calls[0]![0]).toMatchObject({ resource: { kind: 'workspace', ...SHOP } })
  expect(shown).toEqual([['ses_new', null]])
})

it('not known whether it was made: it is asked for by the same request, and never made twice', async () => {
  const known = setup(
    { outcome: 'unknown' },
    { outcome: 'succeeded', body: { session: 'ses_new' } },
  )
  expect(await known.opening.open({ scope: SCOPE, in: SHOP, side: null })).toMatchObject({
    session: 'ses_new',
  })
  expect(known.query.mock.calls[0]![0].createCallId).toBe(
    known.create.mock.calls[0]![0].createCallId,
  )
  const lost = setup({ outcome: 'uncertain' }, { outcome: 'uncertain' })
  expect(await lost.opening.open({ scope: SCOPE, in: SHOP, side: null })).toEqual({
    kind: 'not-opened',
    reason: '不知道会话建好没有，看一下会话列表再说',
  })
  expect(lost.create).toHaveBeenCalledTimes(1)
  expect(lost.shown).toEqual([])
})

it('refused: why, in words for a person, and nothing is shown', async () => {
  const { opening, shown } = setup({ outcome: 'unavailable' })
  const opened = await opening.open({ scope: SCOPE, in: SHOP, side: null })
  expect(opened.kind === 'not-opened' && opened.reason).toMatch(/\p{Script=Han}/u)
  expect(shown).toEqual([])
})
