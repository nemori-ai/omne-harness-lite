import { describe, expect, it } from 'vitest'
import { judgeToolDefinition } from '@omne-harness/tool-contract/provider'
import { createLongRunAuthor, longRunOf } from '../src/index.ts'
import { longRunParameterCodec } from '../src/protocol.ts'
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

  it.each([
    [
      'record',
      { words: ['W2 再快点'], drops: ['R2 改动写进日志'] },
      { words: ['W2'], drops: ['R2'] },
    ],
    [
      'record',
      { words: 'new', asks: ['R5 首页有搜索框'], changes: [{ ask: 'R1 首页快', says: '更快' }] },
      { words: 'new', asks: ['首页有搜索框'], changes: [{ ask: 'R1', says: '更快' }] },
    ],
    ['show', { asks: ['R1 首页快'] }, { asks: ['R1'] }],
    ['show', { words: ['W1 首页快'] }, { words: ['W1'] }],
    ['show', { asks: ['W1', 'R1'] }, { asks: ['R1'], words: ['W1'] }],
    ['show', { asks: ['C1'] }, {}],
    [
      'wait',
      { ask: 'R12：域名', for: { event: '稿子来了' } },
      { ask: 'R12', for: { event: '稿子来了' } },
    ],
    [
      'done',
      { asks: [{ ask: 'R1 首页快', saw: '一秒内', again: '', calls: [] }] },
      { asks: [{ ask: 'R1', saw: '一秒内', again: null, calls: [] }] },
    ],
  ] as const)('%s takes an ask by the whole line it was read in', (name, given, meant) => {
    const read = longRunParameterCodec(name).parse({
      complete: true,
      effective: JSON.stringify(given),
    } as never)
    expect(read).toEqual({ ok: { command: name, params: meant } })
  })

  it('says what a number looks like where none is given', () => {
    const read = longRunParameterCodec('record').parse({
      complete: true,
      effective: JSON.stringify({ words: 'new', reopens: [{ ask: '首页快', why: '还是慢' }] }),
    } as never)
    expect(JSON.stringify(read)).toContain('such as R1')
  })

  it('is not made without the number it runs on', () => {
    expect(createLongRunAuthor(json({}))).toHaveProperty('failure')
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
