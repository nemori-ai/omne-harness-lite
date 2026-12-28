import { describe, expect, it, vi } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import { createIndependentToolScope } from '@omne-harness/tool'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { ToolCallError, callFailureText } from '@omne-harness/tool-contract/provider'
import {
  attachConventions,
  createWorkspaceAuthor,
  lendConventions,
  type BoundConventions,
  type ClearAnswer,
  type ConventionStands,
  type ConventionStop,
  type DescribedConventions,
  type SetAnswer,
} from '@omne-harness/workspace-tools'

const SHARED = '.omne/workspace.json'
const IN_EFFECT: ConventionStands = {
  kind: 'in-effect',
  skill: 'obsidian-vault',
}
const declared = (stands: ConventionStands | null, changed = true): SetAnswer => ({
  kind: 'declared',
  path: 'docs',
  file: SHARED,
  changed,
  stands,
})
const missing = (standing: 'absent' | 'held' | 'disabled' | 'other'): ConventionStands => ({
  kind: 'not-installed',
  stocked: { plugin: 'obsidian-vault', version: '0.2.0', standing },
})

const answering = (answer: SetAnswer | ClearAnswer) => {
  const given = vi.fn(async () => answer)
  return { bound: { set: given, clear: given } as unknown as BoundConventions, asked: given }
}

function json(value: unknown) {
  const limits = { maxDepth: 8, maxItems: 64, maxMembers: 16, maxNumberLength: 32 }
  const parsed = readJsonText(JSON.stringify(value), {
    ...limits,
    maxBytes: 65536,
    maxStringLength: 8192,
  })
  if (parsed.kind !== 'ok') throw new Error('json')
  return parsed.value
}

function scope() {
  const limits = {
    authorBufferBytes: 65536,
    authorBufferItems: 100,
    authorWaitHistoryBytes: 65536,
    authorWaitHistoryItems: 100,
  }
  const signal = new AbortController().signal
  const made = createIndependentToolScope({ limits, signal, process: null, waits: null })
  if ('failure' in made) throw new Error(JSON.stringify(made.failure))
  return made.ok
}

function operations() {
  const created = createWorkspaceAuthor(json({ resultMaxBytes: 65536 }))
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const registration = readToolRegistration(created.ok)
  if (registration?.kind !== 'commands') throw new Error('commands')
  return new Map(registration.operations)
}

async function call(command: string, params: object, bound?: BoundConventions) {
  const author = operations().get(command)?.author
  if (author?.kind !== 'ordinary') throw new Error('ordinary')
  const text = JSON.stringify(params)
  const parsed = author.parameters.parse({ original: text, effective: text, complete: true })
  if ('failure' in parsed) return `invalid ${JSON.stringify(parsed.failure)}`
  const execution = bound === undefined ? scope() : attachConventions(scope(), bound)
  try {
    return String(await author.executor.execute(parsed.ok, null, execution.context))
  } catch (error) {
    if (error instanceof ToolCallError) return callFailureText('Workspace', error.failure)
    throw error
  }
}
const setTo = (bound: BoundConventions, params: object = {}) =>
  call('convention set', { directory: 'docs', convention: 'obsidian-vault', ...params }, bound)
const clear = (bound: BoundConventions, params: object = {}) =>
  call('convention clear', { directory: 'docs', ...params }, bound)

it('tells where it was declared, and what to read before anything is changed there when its convention names a Skill', async () => {
  const { bound, asked } = answering(declared(IN_EFFECT))
  expect(await setTo(bound)).toBe(
    'done Workspace convention set\ndocs is declared as obsidian-vault in .omne/workspace.json. It is in effect. Read the Skill obsidian-vault before you change anything in it.',
  )
  expect(asked).toHaveBeenCalledWith({ directory: 'docs', convention: 'obsidian-vault' })
  expect(await setTo(answering(declared({ kind: 'in-effect' })).bound)).toBe(
    'done Workspace convention set\ndocs is declared as obsidian-vault in .omne/workspace.json. It is in effect.',
  )
})

it.each([
  ['absent', 'is installed. With this deployment came: obsidian-vault 0.2.0.'],
  ['disabled', 'enable it with OmneExtensions enable;'],
  ['held', 'OmneExtensions show tells why;'],
  ['other', 'but another plugin of the name obsidian-vault is held.'],
] as const)(
  'says what stands in the way when the plugin that came along is %s',
  async (standing, tells) => {
    const told = await setTo(answering(declared(missing(standing))).bound)
    expect(told).toContain('done Workspace convention set')
    expect(told).toContain(tells)
    if (standing === 'disabled' || standing === 'held')
      expect(told).toContain('without it, ask the person')
  },
)

it.each<readonly [string, ConventionStands | null, string]>([
  [
    'nothing that came along interprets it',
    { kind: 'not-installed', stocked: null },
    'opens as code',
  ],
  ['two interpret it', { kind: 'conflict', by: ['one', 'two'] }, 'one and two interpret it'],
  ['it cannot be told', { kind: 'untold', reason: 'away' }, 'cannot be told now: away.'],
])('says so when %s', async (_name, stands, tells) => {
  expect(await setTo(answering(declared(stands)).bound)).toContain(tells)
})

it('says that it was so before when nothing had to be written', async () => {
  expect(await setTo(answering(declared(null, false)).bound)).toBe(
    'no-change Workspace convention set\ndocs was declared as obsidian-vault before.',
  )
})

it.each<readonly [ConventionStop, string]>([
  [{ kind: 'outside', roots: ['/a', '/b'] }, 'attached to this session, which are /a, /b'],
  [{ kind: 'not-a-name' }, 'convention: the name of a convention'],
  [
    { kind: 'not-a-directory' },
    'directory: a directory that is there, and no link; you gave "docs"',
  ],
  [{ kind: 'busy', file: SHARED }, 'another wrote .omne/workspace.json at the same moment'],
  [{ kind: 'unknown', file: SHARED }, 'whether the line was written is not known'],
  [{ kind: 'unreadable', file: SHARED, reason: 'no JSON' }, 'First correct that file'],
  [{ kind: 'closed', why: 'it goes first', besides: true }, 'send it with into local'],
  [{ kind: 'closed', why: 'no room', besides: false }, 'tell the person'],
  [{ kind: 'unavailable', diagnostic: 'away' }, 'Nothing was done'],
])('fails with what can be done about %j', async (stop, tells) => {
  for (const told of [await setTo(answering(stop).bound), await clear(answering(stop).bound)]) {
    expect(told).not.toMatch(/^done|^no-change/u)
    expect(told).toContain(stop.kind === 'not-a-name' ? 'the name of a convention' : tells)
  }
})

it.each<readonly [ClearAnswer, string]>([
  [
    { kind: 'cleared', path: 'docs', convention: 'obsidian-vault', file: SHARED, still: null },
    'done Workspace convention clear\ndocs is not declared as obsidian-vault in .omne/workspace.json any more.',
  ],
  [
    { kind: 'not-here', path: 'docs', convention: 'obsidian-vault', file: SHARED, still: null },
    'done Workspace convention clear\ndocs does not count as obsidian-vault on this machine; .omne/workspace.json still says it.',
  ],
  [
    {
      kind: 'cleared',
      path: 'docs',
      convention: 'obsidian-vault',
      file: '.omne.local/workspace.json',
      still: { convention: 'file-drive', file: SHARED },
    },
    'done Workspace convention clear\ndocs is not declared as obsidian-vault in .omne.local/workspace.json any more. It still counts as file-drive: .omne/workspace.json says so.',
  ],
  [
    { kind: 'nothing', path: 'docs' },
    'no-change Workspace convention clear\nNothing is declared of docs itself. What is declared above it counts for it: to take it out, set it to code.',
  ],
])('says what became of %j', async (answer, tells) => {
  expect((await clear(answering(answer).bound)).startsWith(tells)).toBe(true)
})

it('answers help without a workspace, and nothing else', async () => {
  expect(await call('help', { name: 'convention set' })).toContain('done Workspace help')
  expect(await call('convention clear', { directory: 'docs' })).toContain('not set up')
  expect(await call('convention set', { directory: 'docs' })).toMatch(/^invalid/u)
})

describe('the card a person reads before anything is declared', () => {
  type Target = DescribedConventions['target']
  const shop = { workspace: '/work/shop', path: 'docs' }
  const card = async (command: string, params: object, target?: Target) => {
    const { signal } = new AbortController()
    if (target !== undefined) lendConventions(signal, { target })
    const told = await operations().get(command)!.describeRelease!({
      arguments: { command, params },
      signal,
    } as never)
    return Object.fromEntries((told?.rows ?? []).map(({ label, value }) => [label, value]))
  }
  const docs = { directory: './docs' }

  it.each([
    [
      'shared',
      '.omne/workspace.json',
      '共享的一份，跟着工作区给每个拿到它的人（.omne/workspace.json）',
    ],
    [
      'local',
      '.omne.local/workspace.json',
      '本地的一份，只在这台机器上算数（.omne.local/workspace.json）',
    ],
  ] as const)('says who the %s file it goes to is for', async (into, file, written) => {
    const target = vi.fn<Target>(async () => ({ ...shop, file, into }))
    const asked = { ...docs, convention: 'obsidian-vault', into }
    expect(await card('convention set', asked, target)).toEqual({
      工作区: '/work/shop',
      目录: 'docs',
      声明成: 'obsidian-vault',
      写进: written,
    })
    expect(target).toHaveBeenCalledWith(asked, 'set')
  })

  it('says that nothing would be written where there is nothing to take away', async () => {
    const target = vi.fn<Target>(async () => ({ ...shop, file: null }))
    expect(await card('convention clear', docs, target)).toEqual({
      工作区: '/work/shop',
      目录: 'docs',
      要做的: '去掉它的声明',
      写进: '不会写：那里没有它的声明',
    })
    expect(target).toHaveBeenCalledWith(docs, 'clear')
  })

  it.each<[string, Target | undefined]>([
    ['nobody lends it', undefined],
    ['it cannot be told', async () => null],
    ['it fails', () => Promise.reject(new Error('gone'))],
  ])(
    'gives the directory as it was asked for, and says the rest is not known, where %s',
    async (_, target) => {
      expect(await card('convention clear', docs, target)).toMatchObject({
        工作区: '现在认不出是哪一个',
        目录: './docs',
        写进: '现在认不出',
      })
    },
  )
})
