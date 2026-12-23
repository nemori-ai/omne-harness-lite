import { describe, expect, it } from 'vitest'
import {
  addable,
  changesIn,
  entriesOf,
  valueOf,
  withChange,
  without,
  type Change,
} from '../src/model/keep-out.ts'

const keep = (key: string): Change => ({ change: 'keep-out', key, name: key.toUpperCase() })
const letIn = (key: string): Change => ({ change: 'let-in', key, name: key.toUpperCase() })
const WEB = { key: 'opens:web-addresses', kind: 'web-addresses' } as const
const GIVEN = [WEB, { key: 'g@TEAM', kind: 'app' }] as const

describe('the list a person sees', () => {
  it('has what they added, then what the assembly gave, and which of those they let in', () => {
    const entries = entriesOf([keep('a'), letIn('g@TEAM')], GIVEN)
    expect(entries).toEqual([
      { key: 'a', name: 'A', by: 'you', letIn: false },
      {
        key: WEB.key,
        name: '能打开网址的应用（浏览器）',
        by: 'assembly',
        letIn: false,
      },
      { key: 'g@TEAM', name: 'g', by: 'assembly', letIn: true },
    ])
  })

  it('has the changes alone while what the assembly gave is not known, and drops one let in that is given no more', () => {
    expect(entriesOf([keep('a'), letIn('x')], undefined).map(({ key, by }) => [key, by])).toEqual([
      ['a', 'you'],
      ['x', 'assembly'],
    ])
    expect(entriesOf([letIn('x')], [])).toEqual([])
  })

  it('names an application once, though the person added what the assembly gives too', () => {
    expect(entriesOf([keep('g@TEAM')], GIVEN).filter(({ key }) => key === 'g@TEAM')).toHaveLength(1)
  })
})

describe('a change', () => {
  it('comes back from the value of the setting as it went in', () => {
    const changes = [keep('a'), letIn('b')]
    expect(changesIn(valueOf(changes))).toEqual(changes)
    expect(changesIn(undefined)).toEqual([])
    expect(changesIn({ kind: 'string', value: 'a' })).toEqual([])
  })

  it('takes the place of the one before it of the same application', () => {
    expect(withChange([keep('a'), keep('b')], letIn('a'))).toEqual([keep('b'), letIn('a')])
    expect(without([keep('a'), keep('b')], 'a')).toEqual([keep('b')])
  })
})

it('what can be added is what is not on the list, those that are open first, by a part of the name', () => {
  const app = (key: string, running = false) => ({ key, name: `App ${key}`, running })
  const apps = [app('a'), app('b', true), app('c')]
  const names = (query: string) =>
    addable(apps, entriesOf([keep('c')], []), query).map(({ key }) => key)
  expect(names('')).toEqual(['b', 'a'])
  expect(names(' APP A ')).toEqual(['a'])
  expect(names('zzz')).toEqual([])
})
