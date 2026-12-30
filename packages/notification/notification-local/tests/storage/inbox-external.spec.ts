// @module-tag slow
// Opens a real SQLite storage: an inbox entry says whether its content came from outside.
import { afterEach, expect, it } from 'vitest'
import type { AcceptCommand } from '@omne-harness/notification'
import { sendRequestSchema, UNMARKED } from '@omne-harness/notification-contract'
import { policy, request, T1 } from '../fixture.ts'
import { openSqlWorld, type SqlWorld } from './world.ts'

const open: SqlWorld[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map(world => world.close()))
})

const accept = (eventId: string, external: boolean, now: string): AcceptCommand => ({
  request: sendRequestSchema.parse(request(eventId)),
  type: { defaults: { person: 'weak', agent: 'off' }, external },
  defaults: policy().recipients,
  now: now as never,
})

it('reads back whether each entry came from outside, and its place where the source said one, as recorded when it was accepted', async () => {
  const world = await openSqlWorld()
  open.push(world)
  const given = accept('x1', true, '2026-11-18T06:01:00.000Z')
  const event = { ...given.request.event, place: 'ses_1' }
  const outside = { ...given, request: { ...given.request, event } }
  for (const command of [outside, accept('b1', false, '2026-11-18T06:02:00.000Z')])
    expect((await world.store.accept(T1, command)).kind).toBe('committed')
  const entry = (eventId: string, sequence: number, external: boolean, acceptedAt: string) => ({
    identity: sendRequestSchema.parse(request(eventId)).identity,
    recipient: { kind: 'person' },
    sequence,
    source: 'demo.builds',
    type: 'failed',
    title: `Build ${eventId} failed`,
    level: 'weak',
    cause: { kind: 'type-default' },
    acceptedAt,
    marks: UNMARKED,
    external,
    subject: 'repo/a',
    replaceKey: null,
    place: null,
  })
  const x1 = { ...entry('x1', 1, true, '2026-11-18T06:01:00.000Z'), place: 'ses_1' }
  const query = { recipient: { kind: 'person' }, filter: 'all', after: null, limit: 10 } as const
  expect(await world.store.box(T1, query)).toEqual({
    kind: 'read',
    value: { entries: [x1, entry('b1', 2, false, '2026-11-18T06:02:00.000Z')], next: null },
  })
  const ref = { recipient: { kind: 'person' }, identity: outside.request.identity } as const
  expect(await world.store.notification(T1, ref)).toEqual({
    kind: 'read',
    value: {
      ...x1,
      subject: 'repo/a',
      at: '2026-11-18T06:00:00.000Z',
      body: 'Details of x1',
      locator: null,
    },
  })
})
