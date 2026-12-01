import { describe, expect, it } from 'vitest'
import {
  admitSource,
  channelProblem,
  sourceProblem,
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
const channel = {
  name: 'notes-log',
  label: 'Notes log',
  address: { hint: 'a name', accepts: () => true },
  leavesSystem: false,
  defaultMinIntervalMs: 0,
  deliver: async () => ({ kind: 'delivered' }),
}

describe('what a reader checks in a source or a channel a plugin put', () => {
  it('a declaration that holds has no problem; one that does not says where', () => {
    expect(sourceProblem(source)).toBeNull()
    expect(sourceProblem({ ...source, types: [{ ...type, defaults: { person: 'loud' } }] })).toBe(
      'not a source: types.0.defaults.person: Invalid option: expected one of "off"|"weak"|"strong"',
    )
    expect(sourceProblem({ ...source, types: [type, type] })).toBe(
      'invalid or repeated event type in notes.reminders: due',
    )
    expect(sourceProblem({ ...source, name: 'Notes' })).toBe('invalid source name: Notes')
    expect(sourceProblem('notes')).toMatch(/^not a source: /u)
  })

  it('a source that closes scopes names one of its types as the closing one', () => {
    const admit = async () => 'open' as const
    const closing = (name: string) => ({ ...source, scopes: { closing: name, admit } })
    const problems = [closing('due'), closing('gone'), { ...source, scopes: { closing: 'due' } }]
    expect(problems.map(sourceProblem)).toEqual([
      null,
      'the closing type of notes.reminders is not one of its types: gone',
      'not a source: scopes.admit: Invalid input',
    ])
    expect(() => admitSource(closing('gone') as unknown as SourceDeclaration)).toThrow(
      'the closing type of notes.reminders is not one of its types: gone',
    )
  })

  it('a channel that holds has no problem; one that does not says where', () => {
    expect(channelProblem(channel)).toBeNull()
    expect(channelProblem({ ...channel, address: { hint: 'a name' } })).toMatch(
      /^not a channel: address\.accepts: /u,
    )
    expect(channelProblem({ ...channel, defaultMinIntervalMs: -1 })).toMatch(
      /^not a channel: defaultMinIntervalMs: /u,
    )
    expect(channelProblem({ ...channel, name: 'Notes Log' })).toMatch(/^not a channel: name: /u)
  })
})
