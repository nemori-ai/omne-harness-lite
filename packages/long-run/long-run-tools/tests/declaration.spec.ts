import { describe, expect, it } from 'vitest'
import { judgeToolDefinition } from '@omne-harness/tool-contract/provider'
import { createLongRunAuthor, longRunOf } from '../src/index.ts'
import { author, json, textOf, world } from './world.ts'

const { definition } = author()
const commands = definition.kind === 'commands' ? definition.commands : []

describe('the LongRun declaration', () => {
  it('stands as a definition, and no command closes a book', () => {
    expect(judgeToolDefinition(definition)).toHaveProperty('ok')
    expect(commands.map(({ name }) => name)).toEqual([
      'help',
      'show',
      'open',
      'record',
      'done',
      'wait',
    ])
  })

  it('asks the person to open, never sets that to automatic, and takes a no for the whole conversation', () => {
    const gates = definition.kind === 'commands' ? (definition.gates ?? []) : []
    expect(gates).toEqual([
      { id: 'open', title: '开启长程', default: 'ask', ceiling: 'ask', refusedFor: 'session' },
      { id: 'write', title: '记长程的账', default: 'auto' },
      { id: 'read', title: '看长程的账', default: 'auto' },
    ])
    const gateOf = Object.fromEntries(commands.map(({ name, release }) => [name, release]))
    expect(gateOf).toMatchObject({
      open: { gate: 'open' },
      done: { gate: 'write' },
      help: { gate: 'read' },
    })
  })

  it('offers open where there is no book, and the rest where there is one', () => {
    const conditions = Object.fromEntries(commands.map(({ name, conditions: on }) => [name, on]))
    expect(conditions).toEqual({
      help: undefined,
      open: ['long-run-not-open'],
      show: ['long-run-open'],
      record: ['long-run-open'],
      done: ['long-run-open'],
      wait: ['long-run-open'],
    })
  })

  it('goes to the background only where the person may be asked, after a while in front', () => {
    const background = commands.flatMap(each =>
      each.background === undefined ? [] : [[each.name, each.background]],
    )
    const after = { unless: [], afterMs: 3_000 }
    expect(background).toEqual([
      ['record', after],
      ['wait', after],
    ])
  })

  it('is not made without the numbers it runs on', () => {
    expect(createLongRunAuthor(json({ resultMaxBytes: 65_536 }))).toHaveProperty('failure')
  })

  it('tells how to use one command, without a book', async () => {
    const text = textOf(await world().run('help', { name: 'wait' }))
    expect(text).toContain('Usage: ')
    expect(text).toContain('ifNoAnswer')
  })
})

it('knows no call that was not attached to it', () => {
  expect(longRunOf({ signal: new AbortController().signal })).toBeUndefined()
})
