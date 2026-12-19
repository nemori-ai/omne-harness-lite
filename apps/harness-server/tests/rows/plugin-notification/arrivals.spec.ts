import { declare, empty, install, type Contract } from '@omne-harness/dynamis'
import { sendRequestSchema, sourceNameSchema } from '@omne-harness/notification-contract'
import { describe, expect, it } from 'vitest'
import {
  CATEGORY_ADDED,
  NOTHING,
  POINT_ADDED,
  arrivalRequest,
  arrivals,
  tellArrivals,
  tenantPointsOf,
  type ExtensionShape,
} from '../../../src/rows/plugin-notification/arrivals.ts'

const shape = (
  points: Record<string, string>,
  categories: Record<string, string> = {},
): ExtensionShape => ({
  points: new Map(Object.entries(points)),
  categories: new Map(Object.entries(categories)),
})

describe('what the extensions tell as one-time events', () => {
  it('a point or a category that is there now and was not before arrives; one that went or changed its words does not', () => {
    const before = shape(
      { 'skill.skills': 'Skills.', 'shell.tokens': 'Tokens.' },
      { skill: 'Skills' },
    )
    const now = shape(
      { 'skill.skills': 'Skills, now with more.', 'note.notes': 'Notes.' },
      { skill: 'Skills', note: 'Notes' },
    )
    expect(arrivals(before, now)).toEqual([
      { type: CATEGORY_ADDED, name: 'note', says: 'Notes' },
      { type: POINT_ADDED, name: 'note.notes', says: 'Notes.' },
    ])
    expect(arrivals(now, now)).toEqual([])
  })

  it('is told as a send Notification takes, identified by the arrival so that telling it again is recalled', () => {
    const source = sourceNameSchema.parse('extensions.changes')
    const request = arrivalRequest(
      source,
      'tenant/o/a',
      { type: POINT_ADDED, name: 'note.notes', says: 'Notes.' },
      '2026-11-23T12:00:00.000Z',
    )
    expect(sendRequestSchema.safeParse(request).success).toBe(true)
    expect(request.identity).toEqual({
      tenant: 'tenant/o/a',
      source,
      eventId: 'point-added:note.notes',
    })
    expect(request.event.content).toEqual({
      title: '多了一个点 note.notes',
      body: 'Notes.',
      locator: null,
    })
  })
})

const point = (name: string, summary: string): Contract => ({
  name,
  title: name,
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'a name',
  gives: 'nothing',
  item: { kind: 'data', fields: {}, shape: { kind: 'json' } },
  trial: 'Put one, then read the point: it is there.',
  example: `{"point":"${name}","key":"<key>","data":{}}`,
  resolve: 'conflict',
  binding: 'run',
  onError: 'nothing',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary,
})

describe('a point a plugin of a tenant declared is told to that tenant alone (C25)', () => {
  it('each tenant sees the points its plugins declared, none of the deployment and none of another', () => {
    const made = install(empty, { fiber: 'plugin:dream@v1', generation: 1 }, [
      declare(point('skill.skills', 'Skills.')),
      declare(point('dream.sources', 'Where skins come from.'), ['tenant', 'alice']),
      declare(point('skill.skills', 'A rival.'), ['tenant', 'bob']),
    ])
    if (made.kind !== 'installed') throw new Error(JSON.stringify(made))
    const told = tenantPointsOf(made.registry)
    expect([...told.keys()].sort()).toEqual(['alice', 'bob'])
    expect(arrivals(NOTHING, told.get('alice') ?? NOTHING)).toEqual([
      { type: POINT_ADDED, name: 'dream.sources', says: 'Where skins come from.' },
    ])
    expect(arrivals(NOTHING, told.get('bob') ?? NOTHING)).toEqual([])
    expect(tenantPointsOf(undefined)).toEqual(new Map())
  })
})

describe('telling one tenant what arrived', () => {
  const news = [
    { type: POINT_ADDED, name: 'note.notes', says: 'Notes.' },
    { type: CATEGORY_ADDED, name: 'note', says: 'Notes' },
  ] as const
  const world = (owns: boolean, answer = 'done') => {
    const sent: string[] = []
    const warned: string[] = []
    return {
      sent,
      warned,
      ports: {
        owns: async () => owns,
        send: async (arrival: { name: string }) => {
          sent.push(arrival.name)
          return answer
        },
        warn: (line: string) => void warned.push(line),
      },
    }
  }

  it('is done by the process that does the tenant’s work: every arrival is sent, in order', async () => {
    const w = world(true)
    await tellArrivals(w.ports, 't-1', news)
    expect(w.sent).toEqual(['note.notes', 'note'])
    expect(w.warned).toEqual([])
  })

  it('is left to that process by every other one: nothing is sent and nothing is warned of', async () => {
    const w = world(false)
    await tellArrivals(w.ports, 't-1', news)
    expect(w.sent).toEqual([])
    expect(w.warned).toEqual([])
  })

  it('warns of each arrival Notification did not take', async () => {
    const w = world(true, 'refused')
    await tellArrivals(w.ports, 't-1', news)
    expect(w.warned).toEqual([
      'tenant t-1: point-added note.notes not told: refused',
      'tenant t-1: category-added note not told: refused',
    ])
  })
})
