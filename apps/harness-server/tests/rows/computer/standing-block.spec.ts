import type { DesktopReply } from '@omne-harness/computer-host-local'
import type { SessionAccess } from '@omne-harness/session-contract'
import { expect, it } from 'vitest'
import { standingBlock } from '../../../src/rows/computer/standing-block.ts'

const access = { tenant: 'mine' } as unknown as SessionAccess<unknown>
const at = (ended: unknown = null) =>
  ({ contextScopes: [{ scope: 's1' }, { scope: 's2', ended }] }) as never
const given = (value: unknown): DesktopReply => ({
  kind: 'answered',
  answer: { kind: 'given', value } as never,
})
const refused = (refusal: object): DesktopReply => ({
  kind: 'answered',
  answer: { kind: 'refused', refusal } as never,
})
const read = async (reply: DesktopReply, work: never = at()) => {
  const asked: unknown[] = []
  const ask = async (...call: unknown[]) => (asked.push(call), reply)
  const told = await standingBlock({ ask }).read(access, work)
  return { asked, told }
}
const window = { window: 'w1', app: 'Notes', holder: 'agent', locked: null }

it('tells what the session has of the desktop by its own references, who has it, and what the person locked', async () => {
  const windows = [
    window,
    { ...window, window: 'w2', holder: 'person', locked: 'window' },
    { ...window, window: 'w3', locked: 'app' },
  ]
  const { asked, told } = await read(given({ stopped: false, windows }))
  expect(asked).toEqual([['mine', { op: 'standing', scope: 's2' }]])
  expect(told).toEqual({
    windows: [
      { window: 'w1', app: 'Notes', with: 'you' },
      { window: 'w2', app: 'Notes', with: 'the person', locked_by_the_person: 'the window' },
      { window: 'w3', app: 'Notes', with: 'you', locked_by_the_person: 'the application' },
    ],
  })
  expect((await read(given({ stopped: true, windows: [window] }))).told).toMatchObject({
    stopped_by_the_person: 'everything',
  })
})

it('has nothing to say to a session that has none of it, and does not say so where it cannot be read', async () => {
  expect((await read(given({ stopped: true, windows: [] }))).told).toBeNull()
  expect((await read(refused({ why: 'away', because: 'another-tenant' }))).told).toBeNull()
  expect(await read(given(null), at({}))).toEqual({ asked: [], told: null })
  expect(await read(given(null), {} as never)).toEqual({ asked: [], told: null })
  expect((await read({ kind: 'unavailable' })).told).toBeUndefined()
  expect((await read(refused({ why: 'busy', with: 'record' }))).told).toBeUndefined()
})
