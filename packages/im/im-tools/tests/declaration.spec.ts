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
      'reply',
      'propose',
      'look',
      'ask',
      'give',
      'read',
      'done',
    ])
  })

  it('may be let speak first to one person or group; going on and answering with a draft are asked every time, whatever is set', () => {
    expect(gates).toEqual([
      { id: 'start', title: '替你开口', default: 'ask', targeted: true, outside: true },
      { id: 'follow', title: '接着回', default: 'ask', ceiling: 'ask', outside: true },
      { id: 'reply', title: '自己回', default: 'ask', targeted: true },
      { id: 'draft', title: '起草', default: 'ask', ceiling: 'ask', outside: true },
      { id: 'give', title: '交结果', default: 'ask', ceiling: 'ask', outside: true },
      { id: 'check', title: '替同事查', default: 'ask', targeted: true },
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
      reply: 'reply',
      propose: 'draft',
      look: 'check',
      give: 'give',
      ask: null,
      done: null,
    })
    const targeted = commands.flatMap(({ name, release }) => (release?.target ? [name] : []))
    expect(targeted).toEqual(['send', 'reply', 'look'])
  })

  it('gives a conversation that answers colleagues its own command and none that reaches anybody else, and calls only looking read-only', () => {
    expect(
      commands.flatMap(each => (each.conditions ? [[each.name, each.conditions]] : [])),
    ).toEqual([
      ['people', ['im-not-answering']],
      ['send', ['im-not-answering', 'im-not-working']],
      ['follow', ['im-asked']],
      ['reply', ['im-answering', 'im-may-reply']],
      ['propose', ['im-answering']],
      ['look', ['im-answering']],
      ['ask', ['im-answering']],
      ['give', ['im-working']],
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
    ['reply', { text: '在吗', exchange: 'e' }],
    ['ask', { question: '能给吗', options: ['1', '2', '3', '4', '5'] }],
    ['ask', { question: ' ' }],
    ['look', { with: { day: 'x' } }],
    ['look', { what: '看忙闲', with: { day: ['x'] } }],
    ['look', { what: '看忙闲', calendar: 'mine' }],
    ['give', { files: ['a.xlsx'] }],
    ['give', { text: '好了', exchange: 'e' }],
    ['give', { text: '好了', files: [] }],
    ['ask', { question: '做吗', work: ' ' }],
    ['done', { exchange: 'e', why: 'x' }],
  ])('%s does not take %o', async (command, params) => {
    expect(await world().run(command, params)).toMatchObject({ failure: { kind: 'invalid' } })
  })
})
