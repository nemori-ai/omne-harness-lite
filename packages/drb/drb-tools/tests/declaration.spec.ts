import { describe, expect, it } from 'vitest'
import { createDrbAuthor, drbCommandNames } from '@omne-harness/drb-tools'
import { commandMenu } from '@omne-harness/tool-contract'
import {
  commandGuide,
  commandSignature,
  judgeToolDefinition,
} from '@omne-harness/tool-contract/provider'
import { author, caller, domain, json } from './world.ts'

const ORDER = [
  'show',
  'do',
  'find',
  'create',
  'use',
  'leave',
  'adjust',
  'subscribe',
  'unsubscribe',
  'handoff',
  'note',
  'history',
  'impact',
  'release',
  'delete',
  'derive',
  'help',
]

const commandsOf = (definition: ReturnType<typeof author>['definition']) => {
  if (definition.kind !== 'commands') throw new Error('commands')
  return definition
}

describe('the DRB declaration', () => {
  it('is one wrapped declaration named DRB with the seventeen commands in the order of the rule', () => {
    const definition = commandsOf(author().definition)
    expect(judgeToolDefinition(definition)).toHaveProperty('ok')
    expect(definition.encoding).toBe('wrapped')
    expect(definition.commands.map(item => item.name)).toEqual(ORDER)
    expect(drbCommandNames).toEqual(ORDER)
  })

  it('gives each command one menu line whose signature comes from its parameters', () => {
    const definition = commandsOf(author().definition)
    const menu = commandMenu(definition).split('\n')
    expect(menu[0]).toContain('{"command": <name>, "params": {…fields}}')
    for (const command of definition.commands) {
      const head = `${command.name} ${commandSignature(command.parameters)} - ${command.summary} `
      expect(menu.filter(item => item.startsWith(head))).toHaveLength(1)
    }
    expect(menu).toHaveLength(ORDER.length + 1)
    const line = (name: string) => menu.find(item => item.startsWith(`${name} `))
    expect(line('show')).toMatch(/^show \{drb\?\} - /)
    expect(line('do')).toMatch(/^do \{operation, input\?, request\?, drb\?\} - /)
    expect(line('find')).toMatch(/^find \{text\?, state\?=open\|released, limit\?\} - /)
    expect(line('create')).toMatch(
      /^create \{title, purpose, scope, members, request, sleep\?, use\?\} - /,
    )
    expect(line('leave')).toMatch(/^leave \{\} - /)
    expect(line('subscribe')).toMatch(
      /^subscribe \{member\?, drb\?, level\?=weak\|strong\} - .*or one member alone \(member: named as in do, without an operation\)/,
    )
    expect(line('impact')).toMatch(/^impact \{drb, action=release\|delete\} - /)
    expect(line('release')).toMatch(/^release \{drb, basis\} - /)
    expect(line('delete')).toMatch(/^delete \{drb, basis\} - /)
  })

  it('has two gates, release and delete, each asked of a person at most and by default', () => {
    const definition = commandsOf(author().definition)
    expect(definition.gates).toEqual([
      { id: 'release', title: '释放 DRB', default: 'ask', ceiling: 'ask' },
      { id: 'delete', title: '删除 DRB', default: 'ask', ceiling: 'ask' },
    ])
    const gateOf = Object.fromEntries(
      definition.commands.map(command => [command.name, command.release]),
    )
    expect(gateOf).toEqual(
      Object.fromEntries(
        ORDER.map(name => [name, { gate: name === 'release' || name === 'delete' ? name : null }]),
      ),
    )
  })

  it('does not change with what it is constructed with', () => {
    expect(author(64).definition).toEqual(author(1_000_000).definition)
    for (const construction of [{}, { resultMaxBytes: 63 }, { resultMaxBytes: 64, more: 1 }, []])
      expect(createDrbAuthor(json(construction))).toHaveProperty('failure')
  })

  it('answers help with the menu, and help of one command with its usage and schema', async () => {
    const definition = commandsOf(author().definition)
    const a = caller(domain())
    const KINDS = [
      'A member ref is {kind, identity, scope?}. Kinds here now:',
      '- drb (DRB): another DRB by its id, no scope: {"kind":"drb","identity":"drb_…"}',
      '- workspace (Directory): a directory by its path: {"kind":"workspace","identity":"/drafts","scope":{"path":"sub"}}',
    ].join('\n')
    expect(await a.run('help', {})).toEqual({
      ok: `done DRB help\n${commandGuide(definition)}\n${KINDS}`,
    })
    expect(await a.run('help', { name: 'create' })).toEqual({
      ok: `done DRB help create\n${commandGuide(definition, 'create')}\n${KINDS}`,
    })
    expect(await a.run('help', { name: 'do' })).toEqual({
      ok: `done DRB help do\n${commandGuide(definition, 'do')}`,
    })
    expect(commandGuide(definition, 'do')).toContain('"operation"')
    expect(await a.failure('help', { name: 'nope' })).toMatchObject({ kind: 'invalid' })
  })
})

describe('a call the declaration does not allow', () => {
  it('fails on a field a command does not have, and names it', async () => {
    const failure = await caller(domain()).failure('use', { drb: 'drb_00000001', session: 's2' })
    expect(failure.kind).toBe('invalid')
    expect(failure.reason).toContain('session')
  })

  it.each([
    ['impact', { drb: 'drb_00000001', action: 'archive' }, 'action'],
    ['release', { drb: 'drb_00000001' }, 'basis'],
    ['show', { drb: 'not-a-drb' }, 'drb'],
    ['adjust', { drb: 'drb_00000001' }, 'revision'],
  ])(
    '%s with a value outside its schema is invalid and names the field',
    async (command, params, field) => {
      const failure = await caller(domain()).failure(command, params)
      expect(failure.kind).toBe('invalid')
      expect(failure.reason).toMatch(new RegExp(`^${field}: `))
    },
  )
})
