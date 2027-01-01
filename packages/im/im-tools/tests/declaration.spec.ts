import { judgeToolDefinition } from '@omne-harness/tool-contract/provider'
import { describe, expect, it } from 'vitest'
import { author, world } from './world.ts'

const { definition } = author()
const { commands, gates } = definition

describe('the IM declaration', () => {
  it('stands as a definition, with the commands of this tool and no way to take back what was sent', () => {
    expect(judgeToolDefinition(definition)).toHaveProperty('ok')
    expect(commands.map(({ name }) => name)).toEqual([
      'help',
      'people',
      'send',
      'follow',
      'propose',
      'read',
      'done',
    ])
  })

  it('may be let speak first to one person or group; going on and answering with a draft are asked every time, whatever is set', () => {
    expect(gates).toEqual([
      { id: 'start', title: '替你开口', default: 'ask', targeted: true, outside: true },
      { id: 'follow', title: '接着回', default: 'ask', ceiling: 'ask', outside: true },
      { id: 'draft', title: '起草', default: 'ask', ceiling: 'ask', outside: true },
      { id: 'look', title: '看 IM', default: 'auto' },
    ])
    const gateOf = Object.fromEntries(
      commands.map(({ name, release }) => [
        name,
        release && 'gate' in release ? release.gate : '?',
      ]),
    )
    expect(gateOf).toEqual({
      help: 'look',
      people: 'look',
      read: 'look',
      send: 'start',
      follow: 'follow',
      propose: 'draft',
      done: null,
    })
    const targeted = commands.flatMap(({ name, release }) => (release?.target ? [name] : []))
    expect(targeted).toEqual(['send'])
  })

  it('gives a conversation that answers colleagues its own command and none that reaches anybody else, and calls only looking read-only', () => {
    expect(
      commands.flatMap(each => (each.conditions ? [[each.name, each.conditions]] : [])),
    ).toEqual([
      ['people', ['im-not-answering']],
      ['send', ['im-not-answering']],
      ['follow', ['im-asked']],
      ['propose', ['im-answering']],
    ])
    expect(commands.flatMap(({ name, readOnly }) => (readOnly === true ? [name] : []))).toEqual([
      'help',
      'people',
      'read',
    ])
  })

  it.each([
    ['people', {}],
    ['people', { name: '小李', group: 'C1' }],
    ['send', { to: { person: 'U1', name: '小李' }, text: '在吗' }],
    ['send', { to: { person: 'U1' }, text: ' ' }],
    ['follow', { text: '在吗' }],
    ['propose', { text: '在吗', exchange: 'e' }],
    ['done', { exchange: 'e', why: 'x' }],
  ])('%s does not take %o', async (command, params) => {
    expect(await world().run(command, params)).toMatchObject({ failure: { kind: 'invalid' } })
  })
})
