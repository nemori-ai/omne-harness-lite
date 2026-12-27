import type { AttachedRoot, CallContext } from '@omne-harness/dispatch-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  instanceId,
  relativePath,
  type CopiesBuilt,
  type CopyStands,
  type LineStands,
  type RootOfWork,
  type WorkspaceCopies,
} from '@omne-harness/workspace-contract'
import { describe, expect, it } from 'vitest'
import {
  createCopyPermissions,
  createIsolatedCopies,
  landingNow,
  notBuiltText,
} from '../../../src/rows/workspace-copies/dispatch-side.ts'
import type { ActionStanding } from '../../../src/rows/authorization/action-standing.ts'
import { fixtureTenant } from '../../entry/support.ts'

const text = tenantCodec.encode(fixtureTenant('a'))
if (!text.ok) throw new Error('no tenant')
const TENANT = text.value as CallContext['tenant']
const id = (letter: string) => instanceId(`wsi_${letter.repeat(26)}`)!
const [SOURCE, OTHER, COPY] = [id('a'), id('b'), id('c')]
const WORKSPACE = `wsp_${'a'.repeat(26)}`
const files = (...paths: string[]) => ({
  count: paths.length,
  first: paths.map(path => relativePath(path)!),
})
const stands = (
  state: object,
  {
    landed = files(),
    left = files(),
    repositories = files(),
    why = null as object | null,
    putAside = null as object | null,
    isUnseen = false,
    putOff = null as string | null,
  } = {},
): CopyStands =>
  ({
    copy: { copy: COPY, source: SOURCE, name: 'fee', state, why },
    sourceAt: '/shop',
    landed: { files: landed, checked: landed.count === 0 ? null : { kind: 'no-check' }, isUnseen },
    left,
    repositories,
    putAside,
    putOff,
  }) as never
const OPEN = { kind: 'open' }
const LEAVE_IT =
  'Do not bring them into the source yourself, nor change what keeps them out: that is for the person, so tell them. Once it is out of the way, send that session a message to go on, and its changes are taken in.'

it('says of a line that it lands, that all is in, or that nothing changed', () => {
  expect(landingNow([stands(OPEN), stands({ kind: 'landing' })])).toEqual({ kind: 'landing' })
  expect(landingNow([stands(OPEN, { landed: files('a') }), stands(OPEN)])).toMatchObject({
    kind: 'landed',
    reason: null,
    parts: [
      { source: '/shop', copy: COPY, landed: { count: 1 }, checked: { kind: 'no-check' } },
      {},
    ],
  })
  expect(landingNow([stands(OPEN)])).toMatchObject({ kind: 'no-changes', reason: null })
  expect(landingNow([])).toMatchObject({ kind: 'no-changes', parts: [] })
})

it('names what keeps a line from being landed by the first copy that has something left, with its reason', () => {
  const clashing = {
    kind: 'clashing',
    clashes: [{ path: 'fee.ts', kind: 'whole-file', lines: null, with: [], putAside: 'kept-1' }],
    count: 1,
  }
  const left = files('fee.ts')
  const back = landingNow([
    stands(OPEN, { landed: files('a') }),
    stands({ kind: 'rework', isPartly: false }, { left, why: clashing }),
  ])
  expect(back).toMatchObject({ kind: 'sent-back', parts: [{ left: { count: 0 } }, { left }] })
  expect(JSON.stringify(back)).toContain(
    'fee.ts (both sides changed it, and it cannot be merged by lines; the other side is by a person or a program, and is kept apart as kept-1)',
  )
  const cannot = { kind: 'cannot-write', files: [{ path: 'fee.ts', why: 'read-only' }], count: 1 }
  expect(landingNow([stands(OPEN, { left, why: cannot })])).toMatchObject({
    kind: 'stopped',
    reason: `these cannot be written in the source: fee.ts (read-only). ${LEAVE_IT}`,
  })
  const brought = { ...cannot, kind: 'copy-cannot-take', files: [{ path: 'a', why: 'changing' }] }
  const putAside = { landing: 'l1', files: left }
  expect(
    landingNow([stands({ kind: 'unfinished' }, { left, why: brought, putAside })]),
  ).toMatchObject({
    kind: 'stopped',
    reason:
      'what others changed in the source cannot be written in the copy: a (changing). The record of landing l1 tells what it wrote, and where what others wrote meanwhile is kept.',
  })
  const was = 'a'.repeat(40)
  const other = { kind: 'other-branch', now: 'main', was }
  expect(landingNow([stands(OPEN, { left, why: other })])).toMatchObject({
    reason: `the source is on main now, and the copy is from the commit ${was.slice(0, 12)}. ${LEAVE_IT}`,
  })
  expect(landingNow([stands(OPEN, { left })])).toMatchObject({ kind: 'open', reason: null })
  const closed = { kind: 'closed', keptUntilMs: 1 }
  expect(landingNow([stands(closed, { left, why: { kind: 'discarded' } })])).toMatchObject({
    kind: 'open',
    reason: 'the copy was discarded',
  })
})

it('says that its agent put it off, whatever kept it out before, and not of what changed nothing', () => {
  const left = files('fee.ts')
  const putOff = 'waits for the interface'
  const back = { kind: 'markers-left', files: left }
  expect(
    landingNow([stands({ kind: 'rework', isPartly: false }, { left, why: back, putOff })]),
  ).toMatchObject({ kind: 'put-off', reason: putOff, parts: [{ left }] })
  expect(landingNow([stands(OPEN, { putOff })])).toMatchObject({ kind: 'no-changes' })
})

it('leaves the source to the person where a person keeps the changes out, and only there', () => {
  const reasonOf = (...whys: string[]) => {
    const written = whys.map((why, index) => ({ path: `f${String(index)}`, why }))
    const why = { kind: 'cannot-write', files: written, count: whys.length }
    const now = landingNow([stands(OPEN, { left: files('f0'), why })])
    return now.kind === 'landing' ? null : now.reason
  }
  expect(reasonOf('link')).toBe('these cannot be written in the source: f0 (link)')
  expect(reasonOf('link', 'read-only')).toContain(LEAVE_IT)
  expect(reasonOf('not-allowed')).toContain(LEAVE_IT)
})

it('says that how far the writing came is not known, where nobody could see that', () => {
  const why = { kind: 'source-gone', reason: 'absent' }
  const state = { kind: 'unfinished' }
  const over = { landed: files('a'), left: files('a'), why, isUnseen: true }
  expect(landingNow([stands(state, over)])).toMatchObject({
    kind: 'stopped',
    reason:
      'the source is not there: absent. How far the writing came could not be seen, so some of its files may not be there',
  })
})

it('says of a copy that cannot be read why it stopped, or that nothing can be told, and never that nothing changed', () => {
  const left = { unread: 'no-repository' } as never
  const gone = { kind: 'source-gone', reason: 'absent' }
  expect(landingNow([stands(OPEN, { left, why: gone })])).toMatchObject({
    kind: 'stopped',
    reason: 'the source is not there: absent',
    parts: [{ left: null }],
  })
  const unknown = { kind: 'unknown', reason: 'the copy cannot be read: no-repository' }
  expect(landingNow([stands(OPEN, { left })])).toMatchObject(unknown)
  const closed = { kind: 'closed', keptUntilMs: 1 }
  expect(landingNow([stands(closed, { left, why: { kind: 'discarded' } })])).toMatchObject({
    kind: 'unknown',
    reason: 'the copy was discarded',
  })
})

it('names the repositories made in a copy, which stay there whatever landed', () => {
  const own =
    'repositories made in the copy stay there and are never taken into the source, so copy out by hand what is needed of them: tool'
  const repositories = files('tool')
  const alone = landingNow([stands(OPEN, { repositories })])
  expect(alone).toMatchObject({ kind: 'open', reason: own })
  const why = { kind: 'source-gone', reason: 'absent' }
  expect(landingNow([stands(OPEN, { left: files('a'), why, repositories })])).toMatchObject({
    kind: 'stopped',
    reason: `the source is not there: absent; ${own}`,
  })
})

it('names no more than ten files of a copy, and how many there are', () => {
  const many = files(...Array.from({ length: 30 }, (_, index) => `f${String(index)}`))
  const now = landingNow([stands(OPEN, { landed: many })])
  expect(now).toMatchObject({ parts: [{ landed: { count: 30 } }] })
  expect(now.kind !== 'landing' && now.parts[0]!.landed.first).toHaveLength(10)
})

const root = (at: string, instance: string, writable: boolean, below = ''): AttachedRoot =>
  ({
    at,
    name: at,
    workspace: WORKSPACE,
    instance,
    directory: `/${at}${below}`,
    writable,
  }) as never

function side(answers: Partial<Record<'build' | 'stands' | 'discard', unknown>>, isKnown = true) {
  const discarded: unknown[] = []
  const copies = {
    build: async (_: unknown, { roots }: { roots: readonly RootOfWork[] }) =>
      typeof answers.build === 'function' ? answers.build(roots) : answers.build,
    stands: async () => answers.stands,
    discard: async (_: unknown, copy: unknown) => (discarded.push(copy), answers.discard),
  } as unknown as WorkspaceCopies<unknown>
  const isolated = createIsolatedCopies({
    copies: () => copies,
    instances: () => ({
      verify: async (_: unknown, { instance }: { instance: string }) =>
        ({ kind: 'attachable', directory: instance === SOURCE ? '/shop' : '/docs' }) as never,
    }),
    asSession: async () => (isKnown ? 'the session' : null),
  })
  const lay = (roots: readonly AttachedRoot[]) =>
    isolated.lay(TENANT, {
      operation: 'dsp_1',
      line: 'ses_2',
      dispatcher: 'ses_1',
      name: 'fee',
      roots,
    } as never)
  const discard = () => isolated.discard(TENANT, { line: 'ses_2', dispatcher: 'ses_1' } as never)
  return { lay, discard, discarded, landing: () => isolated.landing(TENANT, 'ses_2' as never) }
}

it('lays a copy of each root to write, at the same directory below it, and leaves one that is only read where it is', async () => {
  const build = (roots: readonly RootOfWork[]): CopiesBuilt =>
    ({
      kind: 'built',
      roots: roots.map(of => ({
        of,
        copy: of.isReadOnly ? null : COPY,
        below: '',
        directory: of.isReadOnly ? '/docs' : '/copies/fee',
      })),
      leftOut: [],
      prepare: [],
    }) as never
  const { lay } = side({ build })
  expect(await lay([root('shop', SOURCE, true, '/app'), root('docs', OTHER, false)])).toEqual({
    kind: 'laid',
    roots: [{ at: 'shop', source: '/shop/app', root: '/copies/fee/app', copy: COPY }],
  })
})

it('says why no copy could be laid', async () => {
  const file = '.omne/workspace.json'
  const build = {
    kind: 'refused',
    refusal: { why: 'settings-unreadable', file, reason: 'no JSON' },
  }
  expect(await side({ build }).lay([root('shop', SOURCE, true)])).toEqual({
    kind: 'refused',
    reason: '.omne/workspace.json cannot be read: no JSON',
  })
  expect(notBuiltText({ why: 'no-room', missingBytes: 3 * 1024 * 1024 + 1 })).toContain('4 MiB')
})

it('is unavailable, and refuses nothing for good, while the session cannot be told', async () => {
  const unknown = side({}, false)
  expect(await unknown.lay([root('shop', SOURCE, true)])).toEqual({ kind: 'unavailable' })
  expect(await unknown.discard()).toBe('unknown')
  const refused = { kind: 'unavailable', diagnostic: 'no storage' }
  expect(await side({ stands: refused }).landing()).toEqual({ kind: 'unavailable' })
})

it('discards every copy that is not closed, and is not done while one of them is not', async () => {
  const read: LineStands = {
    kind: 'read',
    copies: [stands({ kind: 'closed', keptUntilMs: 1 }), stands(OPEN)],
  }
  const done = side({ stands: read, discard: { kind: 'closed' } })
  expect(await done.discard()).toBe('discarded')
  expect(done.discarded).toEqual([COPY])
  const held = side({ stands: read, discard: { kind: 'refused', reason: 'being-written' } })
  expect(await held.discard()).toBe('unknown')
})

describe('the gates work in copies comes to are foreseen', () => {
  const FILES = { capability: 'tool:Files', key: 'tool.write' }
  const SHELL = { capability: 'tool:Shell', key: 'tool.execute', target: 'pnpm' }
  const roots = [root('shop', SOURCE, true), root('docs', OTHER, false)]
  const allowed = { stands: 'allowed', gate: FILES } as const
  const foreseen = async (
    shell: ActionStanding,
    commands: Parameters<typeof commandsFor>[0] = { prepare: null, check: 'pnpm test' },
    files: ActionStanding = allowed,
  ) => {
    const asked: string[] = []
    const { foresee } = createCopyPermissions({
      standing: async () => async call => {
        asked.push(`${call.tool} ${call.command}`)
        return call.tool === 'Files' ? files : shell
      },
      commandsOf: commandsFor(commands),
    })
    return { asked, answer: await foresee({} as CallContext, roots) }
  }
  const commandsFor =
    (commands: Readonly<{ prepare: string | null; check: string | null }> | 'unavailable') =>
    async () =>
      commands
  const standsOf = async (...of: Parameters<typeof foreseen>) => {
    const { answer } = await foreseen(...of)
    return answer.kind === 'read' ? answer.value.map(({ use, stands }) => [use, stands]) : answer
  }

  it('that of the file tool for both writes, and that of the shell for what prepares and checks a copy', async () => {
    const both = { prepare: 'make deps', check: 'pnpm test' }
    const { asked, answer } = await foreseen({ stands: 'allowed', gate: SHELL }, both)
    expect(answer).toEqual({
      kind: 'read',
      value: [
        { use: 'change-copy', about: 'the Files tool, write', stands: 'allowed', gate: FILES },
        { use: 'write-source', about: 'the Files tool, write', stands: 'allowed', gate: FILES },
        { use: 'run-prepare', about: 'make deps', stands: 'allowed', gate: SHELL },
        { use: 'run-check', about: 'pnpm test', stands: 'allowed', gate: SHELL },
      ],
    })
    expect(asked).toEqual(['Files write', 'Files write', 'Shell execute', 'Shell execute'])
    const none = await foreseen(allowed, { prepare: null, check: null })
    expect(none.answer).toMatchObject({ value: { length: 2 } })
    expect((await foreseen(allowed, 'unavailable')).answer).toEqual({ kind: 'unavailable' })
  })

  it.each([
    ['what a person allowed for this session holds there', {}, 'allowed'],
    ['what a person allowed this once does not', { isOnce: true }, 'asks'],
    ['where a person is asked at each, nothing is carried', { asksEach: true }, 'denied'],
  ] as const)('%s', async (_name, more, stands) => {
    const shell = { stands: 'allowed', gate: SHELL, ...more } as const
    expect(await standsOf(shell)).toContainEqual(['run-check', stands])
  })

  it('what asks, is denied or cannot be told stands so', async () => {
    const shell = (stands: ActionStanding['stands']) => ({ stands, gate: SHELL })
    expect(await standsOf(shell('asks'))).toContainEqual(['run-check', 'asks'])
    expect(await standsOf(shell('denied'))).toContainEqual(['run-check', 'denied'])
    expect(await standsOf({ ...shell('asks'), asksEach: true })).toContainEqual([
      'run-check',
      'denied',
    ])
    expect(await standsOf(shell('unavailable'))).toEqual({ kind: 'unavailable' })
  })
})
