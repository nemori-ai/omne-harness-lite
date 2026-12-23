// What a worker of a daemon tells the front door about the operations it routes by a session.
import type { RegistryForPipeline } from '@omne-harness/server-entry'
import { describe, expect, it } from 'vitest'
import type { Announcement } from '../../../src/parent-channel.ts'
import { NOTHING, reportRoutes } from '../../../src/rows/server-entry/daemon-routes.ts'

type Listener = Parameters<RegistryForPipeline['subscribe']>[0]
type Change = Parameters<Listener>[0]

const text = { rule: { kind: 'text' } }
const protocol = (name: string, major: number, operations: readonly string[]) => ({
  name,
  major,
  contract: {
    name,
    major,
    operations: Object.fromEntries(
      operations.map(operation => [
        operation,
        { body: { rule: { kind: 'object', fields: { session: text } } } },
      ]),
    ),
  },
})

function registry(initial: ReturnType<typeof protocol>[]) {
  let listener: Listener | undefined
  let unsubscribed = 0
  const subscribe = ((given: Listener) => {
    listener = given
    return { protocols: initial, unsubscribe: () => void (unsubscribed += 1) }
  }) as unknown as RegistryForPipeline['subscribe']
  const change = (kind: string, served?: ReturnType<typeof protocol>): void =>
    listener?.({ revision: 1, change: kind, protocol: served, conflicts: [] } as unknown as Change)
  return { subscribe, change, unsubscribed: () => unsubscribed }
}

const told = () => {
  const said: Announcement[] = []
  return { said, announce: (message: Announcement) => void said.push(message) }
}
const route = (address: string) => ({ address, field: 'session', commits: false })

describe('the routes a worker reports to its daemon', () => {
  it('are those of what is mounted when it starts, with the largest body and its owner name', () => {
    const { subscribe } = registry([protocol('session', 1, ['send']), protocol('goal', 2, ['set'])])
    const { said, announce } = told()
    reportRoutes(subscribe, announce, { caps: [10, 4096, 512], owner: 'worker-2' })
    expect(said).toEqual([
      {
        announce: 'routes',
        routes: [route('session/v1/send'), route('goal/v2/set')],
        starts: [],
        maxBytes: 4096,
        owner: 'worker-2',
      },
    ])
  })

  it('carry no owner when the worker has none', () => {
    const { said, announce } = told()
    reportRoutes(registry([]).subscribe, announce, { caps: [7], owner: undefined })
    expect(said).toEqual([{ announce: 'routes', routes: [], starts: [], maxBytes: 7 }])
  })

  it('are said again at each mount and unmount, each major of a protocol by itself', () => {
    const { subscribe, change } = registry([protocol('session', 1, ['send'])])
    const { said, announce } = told()
    reportRoutes(subscribe, announce, { caps: [1], owner: undefined })
    change('mounted', protocol('session', 2, ['send', 'read']))
    change('unmounted', protocol('session', 1, ['send']))
    change('mounted', protocol('session', 2, ['send']))
    expect(said.map(message => message['routes'])).toEqual([
      [route('session/v1/send')],
      [route('session/v1/send'), route('session/v2/send'), route('session/v2/read')],
      [route('session/v2/send'), route('session/v2/read')],
      [route('session/v2/send')],
    ])
  })

  it('are not said again for a change that mounts and unmounts nothing', () => {
    const { subscribe, change } = registry([])
    const { said, announce } = told()
    reportRoutes(subscribe, announce, { caps: [1], owner: undefined })
    change('points')
    change('scoped')
    expect(said).toHaveLength(1)
  })

  it('say which mounted address starts a session: one that commits, names no session and answers with one', () => {
    const opening = {
      name: 'session',
      major: 1,
      contract: {
        name: 'session',
        major: 1,
        operations: {
          open: {
            effect: 'commit',
            body: { rule: { kind: 'object', fields: {} } },
            outcomes: { succeeded: { rule: { kind: 'object', fields: { session: text } } } },
          },
          send: { body: { rule: { kind: 'object', fields: { session: text } } } },
        },
      },
    } as unknown as ReturnType<typeof protocol>
    const { subscribe, change } = registry([])
    const routes = reportRoutes(subscribe, told().announce, { caps: [1], owner: undefined })
    expect(routes.starts('session/v1/open')).toBe(false)
    change('mounted', opening)
    expect([routes.starts('session/v1/open'), routes.starts('session/v1/send')]).toEqual([
      true,
      false,
    ])
    change('unmounted', opening)
    expect(routes.starts('session/v1/open')).toBe(false)
    expect(NOTHING.starts('session/v1/open')).toBe(false)
  })

  it('answer the declaration of an address that is mounted now, and nothing for one that is not', () => {
    const { subscribe, change } = registry([protocol('session', 1, ['send'])])
    const routes = reportRoutes(subscribe, told().announce, { caps: [1], owner: undefined })
    expect(routes.at('session/v1/send')).toEqual(route('session/v1/send'))
    expect(routes.at('session/v1/read')).toBeUndefined()
    change('mounted', protocol('goal', 1, ['set']))
    expect(routes.at('goal/v1/set')).toEqual(route('goal/v1/set'))
    change('unmounted', protocol('session', 1, ['send']))
    expect(routes.at('session/v1/send')).toBeUndefined()
  })

  it('stop following the registry when closed', () => {
    const { subscribe, unsubscribed } = registry([])
    const routes = reportRoutes(subscribe, told().announce, { caps: [1], owner: undefined })
    expect(unsubscribed()).toBe(0)
    routes.close()
    expect(unsubscribed()).toBe(1)
  })

  it('declares nothing where no daemon is listening', () => {
    expect(NOTHING.at('session/v1/send')).toBeUndefined()
  })
})
