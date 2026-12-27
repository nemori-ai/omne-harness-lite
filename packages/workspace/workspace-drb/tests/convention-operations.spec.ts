import type { Json, OperationSpec } from '@omne-harness/drb-contract'
import { conventionName, type ConventionOperation } from '@omne-harness/workspace-contract'
import type { ConventionBrought, ConventionTarget } from '@omne-harness/workspace-drb'
import { describe, expect, it } from 'vitest'
import { ASKER, INSTANCE, ROLE, ROOT, member, workspaceWorld } from './world.ts'

const PARAMETERS = {
  type: 'object',
  properties: {
    note: { type: 'string', description: 'The note.' },
    vault: { type: 'string' },
    instance: { type: 'string' },
    after: { type: 'string' },
  },
  required: ['note', 'vault'],
  additionalProperties: false,
} satisfies Json
const OPEN: ConventionTarget = { kind: 'open', parameters: PARAMETERS }
const MISSING: ConventionTarget = {
  kind: 'missing',
  parameters: PARAMETERS,
  condition: 'program calls are not allowed',
  next: 'A person allows them in the settings of the plugin',
}
const backlinks: ConventionOperation = {
  name: 'backlinks',
  says: 'Lists what links to a note.',
  tool: 'vault__backlinks',
  command: 'run',
  effect: 'internal',
  requires: [],
  paths: ['note'],
  fills: { instance: 'instance', directory: 'vault' },
}

const brought = (
  operation: Partial<ConventionOperation> = {},
  target: ConventionTarget = OPEN,
): ConventionBrought => ({
  convention: conventionName('obsidian-vault')!,
  title: 'Obsidian 库',
  operations: [{ operation: { ...backlinks, ...operation }, target }],
})

type Gives = Parameters<ReturnType<typeof workspaceWorld>['brings']>[0]
async function operationsIn(gives: Gives, scope: object = { directory: 'docs' }) {
  const world = workspaceWorld()
  world.brings(gives)
  const answer = await world.kind.operations(member({ instance: INSTANCE, ...scope }), ROLE, ASKER)
  if (answer.state !== 'supported') throw new Error(answer.reason)
  return { world, all: answer.value, names: answer.value.map(({ name }) => name) }
}
const last = (all: readonly OperationSpec[]) => all.at(-1)!
const FILES = ['find', 'list', 'read', 'create', 'replace', 'keep', 'versions']

describe('what a convention brings to a workspace member', () => {
  it('is one more operation, of the tool it names, that says which convention brings it and takes what is not filled in', async () => {
    const { all, names, world } = await operationsIn(brought())
    expect(names).toEqual([...FILES, 'backlinks'])
    expect(last(all)).toMatchObject({
      summary:
        'Lists what links to a note. Brought by the convention Obsidian 库 of this directory.',
      target: { tool: 'vault__backlinks', command: 'run' },
      effect: 'internal',
      parameters: {
        type: 'object',
        properties: {
          note: {
            type: 'string',
            description: 'The note. Here it is relative to the directory of this member.',
          },
          after: { type: 'string' },
        },
        required: ['note'],
        additionalProperties: false,
      },
    })
    expect(last(all)).not.toHaveProperty('conditions')
    expect(world.broughtTo).toEqual([
      [{ workspace: 'ws-1', instance: INSTANCE, root: ROOT }, 'docs'],
    ])
  })

  it.each<[string, object, string]>([
    ['the whole instance', {}, '.'],
    ['a directory', { directory: 'docs/drafts' }, 'docs/drafts'],
    ['a directory written with a step', { directory: './docs//drafts/' }, 'docs/drafts'],
  ])('fills in the instance and the directory of %s', async (_, scope, directory) => {
    const { all } = await operationsIn(brought(), scope)
    expect(last(all).bind({ note: './sub/../a.md', after: 'x' }, undefined)).toEqual({
      ok: true,
      arguments: { note: 'a.md', after: 'x', instance: INSTANCE, vault: directory },
    })
  })

  it('fills in the directory as the disk has it, whatever the member writes', async () => {
    const world = workspaceWorld()
    world.brings(brought())
    world.stands(`${ROOT}/DOCS`, `${ROOT}/docs`)
    const ref = member({ instance: INSTANCE, directory: 'DOCS' })
    const answer = await world.kind.operations(ref, ROLE, ASKER)
    if (answer.state !== 'supported') throw new Error(answer.reason)
    expect(last(answer.value).bind({ note: 'a' }, undefined)).toMatchObject({
      arguments: { vault: 'docs' },
    })
  })

  it.each<[Json, string]>([
    ['../secret.md', 'note: path leaves this member by ..'],
    ['a/../../secret.md', 'note: path leaves this member by ..'],
    ['/etc/passwd', 'note: path is absolute; give it relative to this member'],
    ['~/x', 'note: path is absolute; give it relative to this member'],
    ['C:\\x', 'note: path is absolute; give it relative to this member'],
    ['', 'note: path is empty'],
    ['.', 'note: path names the root of this member itself'],
    [7, 'note is text'],
    [['a.md', '../b.md'], 'note: path leaves this member by ..'],
  ])('refuses the path %j, which is not in the member', async (note, reason) => {
    const { all } = await operationsIn(brought())
    expect(last(all).bind({ note }, undefined)).toEqual({ ok: false, reason })
  })

  it('never hands on a path that leaves the member, whatever is written', async () => {
    const { all } = await operationsIn(brought())
    const pieces = ['..', '.', '', 'a', 'é', 'e\u0301', '\\', '..\\', 'B']
    const written = pieces.flatMap(one =>
      pieces.flatMap(two => pieces.map(three => [one, two, three].join('/'))),
    )
    let taken = 0
    for (const note of written) {
      const bound = last(all).bind({ note }, undefined)
      if (!bound.ok) continue
      taken += 1
      const path = (bound.arguments as { note: string }).note
      expect(path.split(/[\\/]/u)).not.toContain('..')
      expect(path.startsWith('/')).toBe(false)
    }
    expect(taken).toBeGreaterThan(100)
  })

  it('refuses the fields the member fills in, an input that is none, and one without what it needs', async () => {
    const { all } = await operationsIn(brought({ requires: ['after'] }))
    const bind = (input: Json) => last(all).bind(input, undefined)
    expect(last(all).conditions).toEqual(['after'])
    expect(bind({ note: 'a', vault: 'other' })).toEqual({
      ok: false,
      reason: 'backlinks has no field vault: this member fills it in',
    })
    expect(bind('a')).toEqual({ ok: false, reason: 'the input is an object of named fields' })
    expect(bind({ note: 'a' })).toEqual({ ok: false, reason: 'backlinks needs after' })
  })

  it('that lacks a condition is still there, says which and what to do, and is not done', async () => {
    const { all, names } = await operationsIn(brought({}, MISSING))
    const lacks =
      'missing condition: program calls are not allowed. A person allows them in the settings of the plugin'
    expect(names).toEqual([...FILES, 'backlinks'])
    expect(last(all).summary).toContain(`Not now: ${lacks}.`)
    expect(last(all).parameters).toMatchObject({ required: ['note'] })
    expect(last(all).bind({ note: 'a' }, undefined)).toEqual({ ok: false, reason: lacks })
  })

  it.each([
    ['find', 'obsidian-vault-find'],
    ['rename.all', 'rename-all'],
  ])('named %s is called %s, so that it hides no other and can be named', async (name, called) => {
    expect((await operationsIn(brought({ name }))).names).toEqual([...FILES, called])
  })

  it.each<[string, Gives]>([
    ['nothing is brought', null],
    ['what is brought cannot be told', new Error('away')],
  ])('leaves the member with its files when %s', async (_, gives) => {
    expect((await operationsIn(gives)).names).toEqual(FILES)
  })

  it('is asked for no directory that a link leads to', async () => {
    const world = workspaceWorld()
    world.brings(brought())
    world.links.set(`${ROOT}/docs`, `${ROOT}/other`)
    const ref = member({ instance: INSTANCE, directory: 'docs' })
    const answer = await world.kind.operations(ref, ROLE, ASKER)
    if (answer.state !== 'supported') throw new Error(answer.reason)
    expect(answer.value.map(({ name }) => name)).toEqual(FILES)
    expect(world.broughtTo).toEqual([])
  })

  it('is there for a member to read and for one that only keeps', async () => {
    for (const scope of [{ readonly: true }, { keeps: true }])
      expect((await operationsIn(brought(), scope)).names).toContain('backlinks')
  })
})
