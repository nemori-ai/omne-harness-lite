import { expect, it } from 'vitest'
import { heardOf } from '../src/hear.ts'
import { createNames } from '../src/names.ts'

const SELF = { id: 'UBOT', name: 'bot', bot: 'B', team: 'T' }
const member = { id: 'U1', name: 'xiaoli', team_id: 'T' }

/** Slack as far as names are asked of it, where it says what the test lets it. */
const readerOf = (channel: () => unknown) =>
  ({
    users: { info: async () => ({ ok: true, user: member }) },
    conversations: { info: async () => ({ ok: true, channel: channel() }) },
  }) as unknown as Parameters<typeof createNames>[0]
const fails = () => {
  throw new Error('ratelimited')
}
const heard = (room: string, channel: () => unknown) =>
  heardOf(
    room,
    { type: 'message', user: 'U1', text: '在吗', ts: '1.1' },
    { names: createNames(readerOf(channel), 'T'), self: SELF },
  )

it('where Slack cannot say whether others read along, takes nobody of a channel for one of the company', async () => {
  const here = { id: 'C1', name: 'huadong' }
  expect((await heard('C1', () => here))?.from.kind).toBe('colleague')
  expect((await heard('C1', () => ({ ...here, is_ext_shared: true })))?.from.kind).toBe('outsider')
  expect((await heard('C1', fails))?.from.kind).toBe('unknown')
})

it('in a private talk nobody else reads along, whatever Slack can say of it', async () => {
  expect((await heard('D1', fails))?.from.kind).toBe('colleague')
})
