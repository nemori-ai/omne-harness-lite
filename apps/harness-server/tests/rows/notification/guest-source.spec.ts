import type { Bound } from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'
import { sourceGuestForm } from '../../../src/rows/notification/guest-source.ts'

const KEY = 'notes.feed'
const due = {
  name: 'due',
  label: 'Due',
  description: 'A note is due.',
  kind: { kind: 'event' },
  subject: { presence: 'optional', hint: 'the note' },
  subscribable: ['person'],
  nameable: [],
  defaults: { person: 'strong', agent: 'off' },
  external: false,
}
const declared = { name: KEY, label: 'Feed', types: [due] }

function context() {
  const opened: unknown[] = []
  let closed = 0
  const outbound = { fetch: async () => ({ outcome: 'done' }) }
  const bind = (principal: unknown): Bound => {
    opened.push(principal)
    return { ports: { outbound } as unknown as Bound['ports'], close: () => void (closed += 1) }
  }
  return {
    context: { key: KEY, plugin: 'feed', bind },
    opened,
    outbound,
    closed: () => closed,
  }
}

const refusal = (made: unknown): string => {
  try {
    sourceGuestForm(made, context().context)
    return 'taken'
  } catch (error) {
    return String(error)
  }
}

describe('how the code of a plugin becomes a source', () => {
  it('a declaration with a pull is the item; its pull gets the ports of its principal, closed once it settles', async () => {
    const seen: unknown[] = []
    const pull = async (input: unknown) => {
      seen.push(input)
      return { events: [], cursor: 'c2' }
    }
    const { context: given, opened, outbound, closed } = context()
    const item = sourceGuestForm({ ...declared, pull, pullEveryMs: 60_000 }, given) as {
      pull: (input: object) => Promise<unknown>
    }
    expect({ ...item, pull: typeof item.pull }).toEqual({
      ...declared,
      pull: 'function',
      pullEveryMs: 60_000,
    })
    const input = { principal: 'p-1', tenant: 't-1', cursor: 'c1' }
    const answered = item.pull(input)
    expect(closed()).toBe(0)
    expect(await answered).toEqual({ events: [], cursor: 'c2' })
    expect(seen).toEqual([{ ...input, ports: { outbound } }])
    expect(opened).toEqual(['p-1'])
    expect(closed()).toBe(1)
  })

  it('a declaration without a pull, as data or from code, is the item as it is', () => {
    expect(sourceGuestForm(declared, context().context)).toEqual(declared)
  })

  it('refuses what is no source of its key, a function besides pull, and a pull without its interval', () => {
    const accepts = (subject: string) => subject.length > 0
    const checked = { ...due, subject: { ...due.subject, accepts } }
    expect([
      refusal('notes'),
      refusal({ ...declared, name: 'notes.other' }),
      refusal({ ...declared, types: [checked] }),
      refusal({ ...declared, pull: async () => ({ events: [], cursor: null }) }),
    ]).toEqual([
      'TypeError: the code gives the declaration of a source: { name, label, types, pull?, pullEveryMs? }',
      'TypeError: the name of the source is not its key "notes.feed"',
      'TypeError: types.0.subject.accepts is a function: a source takes no function but pull, for a function of a plugin answers later and a check that answers later always holds',
      'TypeError: not a source: pull: pull and pullEveryMs come together',
    ])
  })
})
