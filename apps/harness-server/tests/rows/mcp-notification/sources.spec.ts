import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import type { EndpointRef, EventType } from '@omne-harness/mcp-contract'
import {
  eventTypeNameSchema,
  sourceNameSchema,
  sourceProblem,
} from '@omne-harness/notification-contract'
import { describe, expect, it } from 'vitest'
import {
  MCP_EVENT_TROUBLES_KEY,
  offered,
  sourceNameOf,
  sourceOf,
  typeNameOf,
} from '../../../src/rows/mcp-notification/sources.ts'

const ref = (name: string, holding = 'held:1'): EndpointRef => ({ name, holding }) as EndpointRef
function json(text: string): JsonValue {
  const read = readJsonText(text, {
    maxBytes: 4000,
    maxDepth: 8,
    maxItems: 20,
    maxMembers: 20,
    maxStringLength: 200,
    maxNumberLength: 10,
  })
  if (read.kind !== 'ok') throw new Error(text)
  return read.value
}
const kind = (
  name: string,
  delivery: readonly string[] = ['push'],
  told = '',
  input = '{}',
): EventType =>
  ({
    name,
    description: { untrusted: told },
    delivery,
    inputSchema: json(input),
    payloadSchema: { kind: 'object', entries: [] },
  }) as unknown as EventType

/** A small generator with a seed, so a failing case can be run again. */
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}
const ALPHABET = ['a', 'B', '7', '.', '-', '_', '/', ' ', '事', 'omne.', 'x']
const word = (next: () => number): string =>
  Array.from({ length: Math.floor(next() * 12) }, () => ALPHABET[Math.floor(next() * 11)]).join('')

describe('an endpoint as a source', () => {
  it('is named by what holds it: the same holding the same name, another holding another name', () => {
    expect(sourceNameOf(ref('live'))).toBe(sourceNameOf(ref('live')))
    expect(sourceNameOf(ref('live'))).toMatch(/^mcp\.live-[0-9a-f]{8}$/u)
    expect(sourceNameOf(ref('live', 'held:2'))).not.toBe(sourceNameOf(ref('live')))
    expect(sourceNameOf(ref('Git Hub/事件'))).toMatch(/^mcp\.git-hub-[0-9a-f]{8}$/u)
  })

  it('keeps a kind named as Notification names one, and rewrites the rest apart from each other', () => {
    expect(typeNameOf('incident.created')).toBe('incident.created')
    expect(typeNameOf('Incident Created')).toMatch(/^incident-created-x[0-9a-f]{8}$/u)
    expect(typeNameOf('incident_created')).not.toBe(typeNameOf('Incident Created'))
    expect(typeNameOf('omne.gap')).toMatch(/^omne-gap-x[0-9a-f]{8}$/u)
    expect(typeNameOf('事件')).toMatch(/^e-x[0-9a-f]{8}$/u)
  })

  it('every name a peer can give becomes a name Notification holds, and two names never one', () => {
    const next = random(20261201)
    const names = new Set(Array.from({ length: 600 }, () => word(next)))
    const made = new Map<string, string>()
    for (const name of names) {
      const type = typeNameOf(name)
      expect(eventTypeNameSchema.safeParse(type).success, name).toBe(true)
      expect(type.startsWith('omne.'), name).toBe(false)
      expect(made.get(type) ?? name, type).toBe(name)
      made.set(type, name)
      expect(sourceNameSchema.safeParse(sourceNameOf(ref(name))).success, name).toBe(true)
      expect(sourceProblem(sourceOf(ref(name), [kind(name)])), name).toBeNull()
    }
    console.log(`distinct peer names tried: ${String(names.size)}`)
    expect(names.size).toBeGreaterThan(300)
  })

  it('offers what can be subscribed to from here, and carries the two things that can be wrong', () => {
    const types = [
      kind('incident.created', ['poll', 'push'], ' an incident '),
      kind('deploy.done', ['webhook']),
    ]
    expect(offered(types).map(each => each.name)).toEqual(['incident.created'])
    const standing = { kind: 'standing', binding: MCP_EVENT_TROUBLES_KEY }
    const about = { presence: 'required', hint: '哪一类事件，写对端给它的名字' }
    expect(sourceOf(ref('live'), types)).toEqual({
      name: sourceNameOf(ref('live')),
      label: 'live',
      types: [
        {
          name: 'incident.created',
          label: 'incident.created',
          description:
            'MCP 接入点 live 的事件「incident.created」，内容来自系统外面。对端自己的说明（不可信）：an incident',
          kind: { kind: 'event' },
          subject: { presence: 'none', hint: '' },
          subscribable: ['person', 'agent'],
          nameable: [],
          defaults: { person: 'weak', agent: 'off' },
          external: true,
        },
        {
          name: 'omne.source-down',
          label: '信源断了',
          description:
            '这个接入点的一类事件有人订着，而向对端的订阅在等连接、被对端终止了或订不上。连接回来、重新订上之后这一条就没了。',
          kind: standing,
          subject: about,
          subscribable: ['person', 'agent'],
          nameable: [],
          defaults: { person: 'strong', agent: 'off' },
          external: false,
        },
        {
          name: 'omne.gap',
          label: '漏了一段',
          description:
            '这个接入点的一类事件中间可能漏了几件：对端说跳过了，或留存到了上限。这类事件再来一件，或订阅结束，这一条就没了。',
          kind: standing,
          subject: about,
          subscribable: ['person', 'agent'],
          nameable: [],
          defaults: { person: 'weak', agent: 'off' },
          external: false,
        },
      ],
    })
  })

  it('takes the text parameters of a subscription as attributes the peer filters on', () => {
    const input = JSON.stringify({
      type: 'object',
      properties: {
        service: { type: 'string', description: 'which service' },
        region: { type: 'string' },
        limit: { type: 'integer' },
        'Bad Name': { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
      },
    })
    const [declared] = sourceOf(ref('live'), [kind('incident.created', ['push'], '', input)]).types
    expect(declared?.attributes).toEqual([
      { name: 'service', label: 'service', atSource: true },
      { name: 'region', label: 'region', atSource: true },
    ])
    const [bare] = sourceOf(ref('live'), [kind('incident.created')]).types
    expect(Object.keys(bare ?? {}).includes('attributes')).toBe(false)
    expect(sourceProblem(sourceOf(ref('live'), [kind('x.y', ['push'], '', input)]))).toBeNull()
  })
})
