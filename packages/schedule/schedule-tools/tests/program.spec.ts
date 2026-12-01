import { describe, expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  deriveDefinition,
  judgeToolDefinition,
  programFunctions,
} from '@omne-harness/tool-contract/provider'
import { jobsToolModule, schedulesToolModule } from '@omne-harness/schedule-tools'

const json = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), {
    maxBytes: 4096,
    maxDepth: 8,
    maxItems: 64,
    maxMembers: 64,
    maxStringLength: 1024,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}

function made(name: 'Schedules' | 'Jobs') {
  const module = name === 'Schedules' ? schedulesToolModule : jobsToolModule
  const created = module.createAuthor(json({ resultMaxBytes: 65_536 }))
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const definition = deriveDefinition(
    { asset: { name, adoption: module.executor }, requiredCapabilities: [], programmable: true },
    created.ok.facts,
  )
  const registration = readToolRegistration(created.ok)
  if (registration?.kind !== 'commands' || definition.kind !== 'commands')
    throw new Error('commands')
  const encode = (command: string, text: string) => {
    const operation = registration.operations.find(([one]) => one === command)?.[1]
    if (operation?.author.kind !== 'ordinary') throw new Error('ordinary')
    const { program } = operation.author
    return program.kind === 'json' ? program.encode(text as never) : program.kind
  }
  return { definition, encode }
}

describe('what a program may call of Schedules and Jobs', () => {
  it.each([
    ['Schedules', ['show', 'pause', 'resume']],
    ['Jobs', ['start']],
  ] as const)(
    'opens to programs in %s only the commands DRB operates, each with a value',
    (name, open) => {
      const { definition } = made(name)
      expect(judgeToolDefinition(definition)).toHaveProperty('ok')
      if (definition.kind !== 'commands') throw new Error('commands')
      expect(definition.commands.map(item => [item.name, item.program])).toEqual(
        definition.commands.map(item => [
          item.name,
          (open as readonly string[]).includes(item.name)
            ? { kind: 'open', unless: [] }
            : { kind: 'closed' },
        ]),
      )
      expect(
        programFunctions(definition).map(one => [one.command, one.returns.program.kind]),
      ).toEqual(open.map(command => [command, 'json']))
    },
  )

  it('gives a program the value a done text shows, and no value for a line that is not done', () => {
    const { encode } = made('Schedules')
    const value = { schedule: 's', label: 'l', control: 'paused', revision: 2, operation: 'op' }
    expect([
      encode('pause', `done Schedules pause\n${JSON.stringify(value)}`),
      encode('show', 'unknown reason=the write may or may not have happened operation=op'),
      encode('show', 'done Schedules show\n{not json'),
      encode('list', `done Schedules list\n${JSON.stringify({ items: [] })}`),
      made('Jobs').encode('start', `done Jobs start\n${JSON.stringify({ job: 'j' })}`),
    ]).toEqual([
      { ok: json(value) },
      { ok: null },
      { failure: { reason: 'data-not-bounded-json' } },
      'none',
      { ok: json({ job: 'j' }) },
    ])
  })
})
