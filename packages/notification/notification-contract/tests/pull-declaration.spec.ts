import { describe, expect, it } from 'vitest'
import {
  PULL_TROUBLES_KEY,
  SOURCE_DOWN_TYPE,
  sourceProblem,
  withPullStanding,
  type EventTypeDeclaration,
  type SourceDeclaration,
} from '@omne-harness/notification-contract'

const type = {
  name: 'due',
  label: 'A note is due',
  description: 'A note is due.',
  kind: { kind: 'event' },
  subject: { presence: 'optional', hint: 'the note' },
  subscribable: ['person'],
  nameable: [],
  defaults: { person: 'strong', agent: 'off' },
  external: false,
}
const source = { name: 'notes.reminders', label: 'Notes', types: [type] }
const pull = async () => ({ events: [], cursor: null })

const SOURCE_DOWN = {
  name: SOURCE_DOWN_TYPE,
  label: '信源断了',
  description: '这个来源的拉取连续失败到了上限，它的新事件进不来。再拉到一次，这一条就没了。',
  kind: { kind: 'standing', binding: PULL_TROUBLES_KEY },
  subject: { presence: 'none', hint: '' },
  subscribable: ['person', 'agent'],
  nameable: [],
  defaults: { person: 'strong', agent: 'off' },
  external: false,
}

describe('a pull on the declaration of a source', () => {
  it('pull and pullEveryMs come together: pull a function, pullEveryMs a whole number of milliseconds above 0', () => {
    const rows: readonly (readonly [string, object])[] = [
      ['neither', source],
      ['both', { ...source, pull, pullEveryMs: 60_000 }],
      ['the least interval', { ...source, pull, pullEveryMs: 1 }],
      ['pull alone', { ...source, pull }],
      ['pullEveryMs alone', { ...source, pullEveryMs: 60_000 }],
      ['pull not a function', { ...source, pull: 'fetch', pullEveryMs: 60_000 }],
      ['pullEveryMs 0', { ...source, pull, pullEveryMs: 0 }],
      ['pullEveryMs below 0', { ...source, pull, pullEveryMs: -1 }],
      ['pullEveryMs not whole', { ...source, pull, pullEveryMs: 1.5 }],
      ['pullEveryMs a text', { ...source, pull, pullEveryMs: '60000' }],
    ]
    const together = 'not a source: pull: pull and pullEveryMs come together'
    expect(rows.map(([name, declared]) => [name, sourceProblem(declared)])).toEqual([
      ['neither', null],
      ['both', null],
      ['the least interval', null],
      ['pull alone', together],
      ['pullEveryMs alone', together],
      ['pull not a function', 'not a source: pull: Invalid input'],
      ['pullEveryMs 0', 'not a source: pullEveryMs: Too small: expected number to be >0'],
      ['pullEveryMs below 0', 'not a source: pullEveryMs: Too small: expected number to be >0'],
      [
        'pullEveryMs not whole',
        'not a source: pullEveryMs: Invalid input: expected int, received number',
      ],
      [
        'pullEveryMs a text',
        'not a source: pullEveryMs: Invalid input: expected number, received string',
      ],
    ])
  })

  it('a source that pulls is read with the standing type 信源断了 of the host; one that does not is as it was', () => {
    const pulling = { ...source, pull, pullEveryMs: 60_000 } as unknown as SourceDeclaration
    expect(withPullStanding(pulling)).toEqual({ ...pulling, types: [type, SOURCE_DOWN] })
    expect(sourceProblem(withPullStanding(pulling))).toBeNull()
    const still = source as unknown as SourceDeclaration
    expect(withPullStanding(still)).toBe(still)
  })

  it('a type of that name the source declared itself is replaced by the host one', () => {
    const own = { ...SOURCE_DOWN, label: 'Down', defaults: { person: 'off', agent: 'strong' } }
    const pulling = {
      ...source,
      types: [own, type],
      pull,
      pullEveryMs: 60_000,
    } as unknown as SourceDeclaration
    const read = withPullStanding(pulling)
    expect(read).toEqual({ ...pulling, types: [type, SOURCE_DOWN] })
    expect(read.types.map((each: EventTypeDeclaration) => each.name)).toEqual([
      'due',
      SOURCE_DOWN_TYPE,
    ])
  })
})
