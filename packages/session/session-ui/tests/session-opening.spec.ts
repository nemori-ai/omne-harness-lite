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

const make = ({ opening }: ReturnType<typeof setup>, operation = 'op_1') =>
  opening.make({ scope: SCOPE, ...SHOP, operation })

it('one that is there is shown, with the tab that was named', () => {
  const { opening, shown, create } = setup(null)
  opening.show('ses_a', 'files')
  expect(shown).toEqual([['ses_a', 'files']])
  expect(create).not.toHaveBeenCalled()
})

it('a new one works in the instance, and nobody is taken to it yet', async () => {
  const world = setup({ outcome: 'succeeded', body: { session: 'ses_new', recovered: false } })
  expect(await make(world)).toEqual({ kind: 'made', session: 'ses_new' })
  expect(world.create.mock.calls[0]![0]).toMatchObject({
    createCallId: 'op_1',
    resource: { kind: 'workspace', ...SHOP },
  })
  expect(world.shown).toEqual([])
})

it('not known whether it was made: it is asked for by the same request', async () => {
  const known = setup(
    { outcome: 'unknown' },
    { outcome: 'succeeded', body: { session: 'ses_new' } },
  )
  expect(await make(known)).toEqual({ kind: 'made', session: 'ses_new' })
  expect(known.query.mock.calls[0]![0].createCallId).toBe('op_1')
  const lost = setup({ outcome: 'uncertain' }, { outcome: 'uncertain' })
  expect(await make(lost)).toEqual({
    kind: 'not-made',
    reason: '不知道会话建好没有，稍后再试',
  })
  await make(lost)
  expect(lost.create.mock.calls.map(([body]) => body.createCallId)).toEqual(['op_1', 'op_1'])
})

it('refused: why, in words for a person', async () => {
  const made = await make(setup({ outcome: 'unavailable' }))
  expect(made.kind === 'not-made' && made.reason).toMatch(/\p{Script=Han}/u)
})
