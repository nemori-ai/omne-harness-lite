import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import { imProtocol } from '@omne-harness/im-protocol'
import type { Codec } from '@omne-harness/public-contract'
import { describe, expect, it } from 'vitest'

const limits: JsonLimits = {
  maxBytes: 100_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 10_000,
  maxNumberLength: 100,
}
function read(codec: Codec<any>, sample: unknown) {
  const tree = readJsonText(JSON.stringify(sample), limits)
  if (tree.kind !== 'ok') throw new Error('sample is not JSON')
  return codec.read(tree.value, limits)
}
function goesThrough(codec: Codec<any>, sample: unknown) {
  const taken = read(codec, sample)
  const written = taken.ok ? codec.write(taken.value, limits) : taken
  return written.ok ? JSON.parse(writeJsonText(written.value as never)) : 'refused'
}

const { operations, observations } = imProtocol
const AT = '2027-01-01T00:00:00.000Z'
const exchange = {
  id: 'a/private/U1',
  with: '小李',
  place: 'private',
  state: 'stopped',
  why: 'removed',
  answers: 'conversation',
  session: 's-1',
  waiting: true,
  lastAt: AT,
}

describe('im/v1', () => {
  it('has eleven operations of a login and one observation; who is answered in their name only the person says', () => {
    expect([imProtocol.name, imProtocol.major]).toEqual(['im', 1])
    expect(
      Object.entries(operations).map(([name, { identity, effect }]) => [name, identity, effect]),
    ).toEqual([
      ['read-accounts', 'login', 'read'],
      ['connect-platform', 'login', 'commit'],
      ['list-exchanges', 'login', 'read'],
      ['read-exchange', 'login', 'read'],
      ['take-over', 'login', 'commit'],
      ['hand-back', 'login', 'commit'],
      ['read-briefs', 'login', 'read'],
      ['write-brief', 'login', 'commit'],
      ['remove-brief', 'login', 'commit'],
      ['find-whom', 'login', 'read'],
      ['read-services', 'login', 'read'],
    ])
    const byPerson = Object.entries(operations).filter(([, each]) => 'byPerson' in each)
    expect(byPerson.map(([name]) => name)).toEqual(['write-brief', 'remove-brief'])
    expect(Object.keys(observations)).toEqual(['observe-im'])
  })

  it('names the key that is wrong, and has no place where a key itself would fit', () => {
    const { succeeded } = operations['read-accounts'].outcomes
    const fault = { kind: 'key-refused', what: 'botToken' }
    const account = {
      account: 'a',
      platform: 'slack',
      state: 'fault',
      faults: [fault],
      name: null,
      since: AT,
    }
    const body = { accounts: [account], platforms: [] }
    expect(goesThrough(succeeded, body)).toEqual(body)
    const withKey = { ...body, accounts: [{ ...account, keys: { botToken: 'x' } }] }
    expect(read(succeeded, withKey).ok).toBe(false)
  })

  it('carries an exchange whole, and refuses a state or a reason it does not know', () => {
    const { succeeded, conflict } = operations['hand-back'].outcomes
    expect(goesThrough(succeeded, { exchange })).toEqual({ exchange })
    expect(read(succeeded, { exchange: { ...exchange, state: 'lost' } }).ok).toBe(false)
    expect(goesThrough(conflict, { reason: 'no-brief' })).toEqual({ reason: 'no-brief' })
    expect(read(conflict, { reason: 'taken-over' }).ok).toBe(false)
  })
})
