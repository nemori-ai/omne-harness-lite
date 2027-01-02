import { expect, it } from 'vitest'
import { briefId, briefIdOf, draftsOnly, targetKey } from '../src/brief.ts'

const GROUP = { id: 'C/1', name: '华东', kind: 'group' } as const
const PRIVATE = { id: 'D1', name: '小李', kind: 'private' } as const
const LI = { id: 'U1', name: '小李' }

it('a note is found by the exchanges it covers, whoever speaks in the group and wherever the private talk is', () => {
  const inGroup = briefId('a', { group: GROUP.id })
  const ofLi = briefId('a', { person: LI.id })
  expect(briefIdOf({ account: 'a', place: GROUP, with: null })).toBe(inGroup)
  expect(briefIdOf({ account: 'a', place: PRIVATE, with: LI })).toBe(ofLi)
  const others = [
    inGroup,
    ofLi,
    briefId('b', { group: GROUP.id }),
    briefId('a', { group: 'C' }),
    briefId('a', { person: GROUP.id }),
  ]
  expect(new Set(others).size).toBe(others.length)
})

it('a permission is kept under the account, the kind of place and its id', () => {
  expect(targetKey('slack', { group: 'C1' })).toBe('slack/group/C1')
  expect(targetKey('slack', { person: 'U1' })).toBe('slack/person/U1')
})

it('says why only drafts may go: who reads along comes before how old it is', () => {
  const why = (outsiders: boolean, onlyDrafts: boolean) =>
    draftsOnly({ outsiders, onlyDrafts }, false)
  expect([why(false, false), why(true, false), why(false, true), why(true, true)]).toEqual([
    null,
    'outsiders',
    'late',
    'outsiders',
  ])
})
