import { describe, expect, it } from 'vitest'
import { attachNotifications, notificationsOf } from '@omne-harness/notification-tools'
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { answered } from '../src/results.ts'
import { agent, caller, domain, person } from './world.ts'

const post = (id: string) => ({ id, title: `Title ${id}` })

describe('what a result says about marks', () => {
  it('a post without a body is posted with an empty one', async () => {
    const d = domain()
    await caller(d).ok('send', post('p1'))
    const [stored] = [...d.store.facts(d.owner.tenant).sends.values()]
    expect(stored!.event.content).toEqual({ title: 'Title p1', body: '', locator: null })
  })

  it('sent and inbox show what was marked seen', async () => {
    const d = domain()
    const a = caller(d)
    await a.ok('send', post('p1'))
    const [mine] = await d.boxOf(person)
    await d.faces.inbox.mark(d.owner, { recipient: person, identity: mine!.identity }, 'seen')
    expect(await a.ok('sent', { id: 'p1' })).toMatchObject({
      value: { recipients: [{ recipient: person, seen: true, state: 'unresolved' }] },
    })
    await d.emit('e1', { named: [a.self] })
    await d.emit('e2', { named: [a.self] })
    const [first] = await d.boxOf(a.self)
    await d.faces.inbox.mark(d.owner, { recipient: a.self, identity: first!.identity }, 'seen')
    expect(await a.ok('inbox')).toMatchObject({
      value: {
        notifications: [
          { event: 'e1', seen: true },
          { event: 'e2', seen: false },
        ],
      },
    })
  })
})

describe('the names an agent gives', () => {
  it('an id takes 64 characters and a replace key 120, and one more is invalid', async () => {
    const d = domain()
    const a = caller(d)
    const longest = { id: 'i'.repeat(64), title: 'T', replace: 'r'.repeat(120) }
    expect(await a.ok('send', longest)).toMatchObject({ value: { recalled: false } })
    expect(await a.failure('send', { ...longest, id: 'i'.repeat(65) })).toContain('id: ')
    expect(await a.failure('send', { ...longest, id: 'p2', replace: 'r'.repeat(121) })).toContain(
      'replace: it takes at most 120 characters',
    )
    expect(await a.failure('send', { id: 'p3', title: 'T', replace: '' })).toContain(
      'replace: it takes at least 1 characters',
    )
    expect(await d.boxOf(person)).toHaveLength(1)
  })
})

describe('the services attached to a call', () => {
  it('are gone once the call finished, and the scope under them finishes once', async () => {
    const d = domain()
    const a = caller(d)
    expect(notificationsOf(a.execution.context)).toBe(a.bound)
    const first = a.execution.finish('returned')
    expect(a.execution.finish('failed')).toBe(first)
    expect(await first).toEqual({ ok: undefined })
    expect(notificationsOf(a.execution.context)).toBeUndefined()
    expect(await a.failure('inbox')).toContain('notifications are not set up for this session')
  })

  it('a later attachment on the same call is not removed by the earlier one finishing', async () => {
    const d = domain()
    const a = caller(d)
    const later = caller(d, 'a2')
    const again = attachNotifications(a.execution, later.bound)
    expect(notificationsOf(a.execution.context)).toBe(later.bound)
    await a.execution.finish('returned')
    expect(notificationsOf(again.context)).toBe(later.bound)
    await again.finish('returned')
    expect(notificationsOf(again.context)).toBeUndefined()
  })

  it('carry the limits of the scope they wrap, and name the agent by the call alone', async () => {
    const d = domain()
    const a = caller(d)
    expect(a.execution.limits).toMatchObject({ authorBufferBytes: 65536 })
    expect(a.bound.scoped(agent('a1'), 'x')).toMatch(/^[0-9a-f]{24}\.x$/)
    expect(a.bound.scoped(agent('a1'), 'x')).toBe(caller(d, 'a1').bound.scoped(agent('a1'), 'x'))
    expect(a.bound.scoped(agent('a2'), 'x')).not.toBe(a.bound.scoped(agent('a1'), 'x'))
  })
})

it('says why a notification was not written, and whether asking again helps', () => {
  const told = (said: string, lasting?: boolean) => {
    const answer = answered(
      { command: 'send', params: {} },
      { kind: 'basis-unavailable', said, ...(lasting === undefined ? {} : { lasting }) },
      String,
    )
    if (!('failure' in answer)) throw new Error('not a failure')
    return callFailureText('Notifications send', answer.failure)
  }
  expect(told('command_limit: 9 > 8', true)).toBe(
    'Notifications send broke inside: it was not written: command_limit: 9 > 8; asking again does not help. This is a fault of the tool, not of your call. Nothing was done.',
  )
  expect(told('queue_full')).toContain('it was not written: queue_full. This is')
})
