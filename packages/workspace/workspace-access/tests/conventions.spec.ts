import {
  conventionName,
  reason,
  relativePath,
  type ConventionHere,
  type DeclareAnswer,
  type DeclareFate,
  type StockedConvention,
} from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import { world } from './fixtures/world.ts'

const AT = {
  workspace: 'wsp_00000000000000000000000001',
  instance: 'wsi_00000000000000000000000001',
}
const convention = conventionName('obsidian-vault')!
const path = relativePath('docs')!
const file = relativePath('.omne/workspace.json')!
const interpretation = { title: 'Obsidian 库', says: 'Notes.' }
const from = { plugin: 'obsidian-vault', version: 'sha256:1' }
const stocked: StockedConvention = { ...from, convention, interpretation, standing: 'absent' }
const declaration = {
  ...AT,
  path: 'docs',
  operation: { id: 'c-1', atMs: 7 },
  act: 'follow',
  convention,
  into: 'shared',
  install: from,
}
const aside = [{ what: 'overwritten', id: 'kept-1' }] as const

it('tells what is declared and what a directory looks like, and nothing of what an agent is told', async () => {
  const w = world()
  const here = (
    standing: ConventionHere['standing'],
    of: StockedConvention | null = null,
  ): ConventionHere => ({ path, isThere: true, writtenIn: 'local', standing, stocked: of })
  w.said.read = {
    kind: 'read',
    declared: {
      kind: 'read',
      total: 1_004,
      directories: [
        here({ kind: 'in-effect', convention, isThere: true, interpretation }),
        here({ kind: 'not-installed', convention, isThere: true }, stocked),
        here({ kind: 'not-installed', convention, isThere: false }),
        here({ kind: 'conflict', convention, by: ['a', 'b'] }),
        here({ kind: 'uninterpreted', convention, reason: 'undeclared' }),
      ],
    },
    proposed: [
      { path, convention, interpretation, from: null },
      { path, convention, interpretation: { ...interpretation, offer: '按知识库看' }, from },
    ],
  }
  const title = 'Obsidian 库'
  const proposed = { path, convention, title }
  expect(await w.call('read-conventions', { ...AT, lookedAt: ['docs', '.'] })).toEqual({
    outcome: 'succeeded',
    body: {
      declared: {
        kind: 'read',
        total: 1_004,
        directories: [
          { kind: 'in-effect', isThere: true, title },
          { kind: 'not-installed', isThere: true, stocked: { ...from, title, standing: 'absent' } },
          { kind: 'not-installed', isThere: false, stocked: null },
          { kind: 'conflict', by: ['a', 'b'] },
          { kind: 'uninterpreted', reason: 'undeclared' },
        ].map(standing => ({ path, convention, writtenIn: 'local', standing })),
      },
      proposed: [
        { ...proposed, offer: '按 Obsidian 库 看', from: null },
        { ...proposed, offer: '按知识库看', from },
      ],
    },
  })
  expect(w.said.asked).toEqual([
    ['read', expect.anything(), expect.objectContaining({ instance: AT.instance }), ['docs', '.']],
  ])
  for (const declared of [
    { kind: 'unreadable', file, reason: 'line 1' },
    { kind: 'file-refused', file, refused: 'no-access' },
  ] as const) {
    w.said.read = { kind: 'read', declared, proposed: [] }
    expect(await w.call('read-conventions', { ...AT, lookedAt: [] })).toEqual({
      outcome: 'succeeded',
      body: { declared, proposed: [] },
    })
  }
})

it.each<readonly [DeclareAnswer, object]>([
  [
    { kind: 'declared', changed: false, aside },
    { outcome: 'succeeded', body: { changed: false, aside } },
  ],
  [
    { kind: 'not-installed', reason: 'disabled', detail: null },
    { outcome: 'not-committed', body: { why: 'not-installed', reason: 'disabled', detail: null } },
  ],
  ...(
    [
      { kind: 'conflict' },
      { kind: 'overridden' },
      { kind: 'unavailable' },
      { kind: 'unreadable', file, reason: 'line 1' },
      { kind: 'file-refused', file, refused: 'shared' },
      { kind: 'not-editable', file },
      { kind: 'refused', reason: 'is-link' },
      { kind: 'full', room: { what: 'disk' } },
    ] as const
  ).map(
    why =>
      [
        { kind: 'not-declared', why, isInstalled: true, aside },
        {
          outcome: 'not-committed',
          body: { why: 'not-declared', isInstalled: true, because: why, aside },
        },
      ] as const,
  ),
  [
    { kind: 'forgotten', afterMs: 7 },
    { outcome: 'not-committed', body: { why: 'forgotten', afterMs: 7 } },
  ],
  [
    { kind: 'ahead', nowMs: 7 },
    { outcome: 'not-committed', body: { why: 'ahead', nowMs: 7 } },
  ],
  [{ kind: 'unknown', step: 'install' }, { outcome: 'unknown' }],
  [{ kind: 'not-permitted' }, { outcome: 'denied' }],
  [{ kind: 'unavailable', diagnostic: 'x' }, { outcome: 'basis-unavailable' }],
  [
    { kind: 'instance-unavailable', reason: reason('replaced') },
    { outcome: 'not-found', body: { what: 'instance', reason: 'replaced' } },
  ],
])('answers a declaration that ends as %j', async (declared, answer) => {
  const w = world()
  w.said.declared = declared
  expect(await w.call('declare-convention', declaration)).toEqual(answer)
  expect(w.said.asked).toEqual([
    [
      'declared',
      expect.anything(),
      expect.objectContaining({ instance: AT.instance, path: 'docs' }),
      declaration.operation,
      { act: 'follow', convention, into: 'shared', install: from },
    ],
  ])
})

it.each<readonly [DeclareFate, object]>([
  [
    { kind: 'declared', aside },
    { outcome: 'succeeded', body: { kind: 'declared', aside } },
  ],
  [{ kind: 'unknown' }, { outcome: 'succeeded', body: { kind: 'unknown' } }],
  [
    { kind: 'not-declared', isInstalled: true, aside },
    { outcome: 'succeeded', body: { kind: 'not-declared', isInstalled: true, aside } },
  ],
  [{ kind: 'not-permitted' }, { outcome: 'denied' }],
])('answers what became of one: %j', async (fate, answer) => {
  const w = world()
  w.said.fate = fate
  expect(await w.call('query-declare-convention', declaration)).toEqual(answer)
  expect(w.said.asked).toEqual([
    [
      'fate',
      expect.anything(),
      expect.objectContaining({ instance: AT.instance, path: 'docs' }),
      declaration.operation,
      { act: 'follow', convention, into: 'shared', install: from },
    ],
  ])
})

it('refuses a name that is none before the domain is asked, and never takes a throw for an answer', async () => {
  const w = world()
  const odd = { ...declaration, convention: 'Vault' }
  for (const name of ['declare-convention', 'query-declare-convention'] as const)
    expect(await w.call(name, odd)).toEqual({
      outcome: 'invalid',
      body: { reason: 'not-a-convention' },
    })
  expect(w.said.asked).toEqual([])
  w.said.isDown = true
  expect(await w.call('declare-convention', declaration)).toEqual({ outcome: 'unknown' })
  for (const [name, body] of [
    ['query-declare-convention', declaration],
    ['read-conventions', { ...AT, lookedAt: [] }],
  ] as const)
    expect(await w.call(name, body)).toEqual({ outcome: 'basis-unavailable' })
})

it.each([
  [{ act: 'withdraw', into: 'shared' }],
  [{ act: 'withdraw', into: 'local' }],
  [{ act: 'not-here', into: 'local' }],
])('passes on that one is taken back: %j', async how => {
  const w = world()
  w.said.declared = { kind: 'declared', changed: true, aside: [] }
  const body = { ...declaration, ...how, install: null }
  expect(await w.call('declare-convention', body)).toMatchObject({ outcome: 'succeeded' })
  expect(w.said.asked[0]).toMatchObject({ 4: { ...how, convention, install: null } })
})

it.each([
  [{ act: 'withdraw', into: 'shared', install: from }],
  [{ act: 'not-here', into: 'shared', install: null }],
])('refuses what makes no sense together: %j', async how => {
  const w = world()
  expect(await w.call('declare-convention', { ...declaration, ...how })).toEqual({
    outcome: 'invalid',
    body: { reason: 'bad-request' },
  })
  expect(w.said.asked).toEqual([])
})

it('tells nothing of a workspace that the one who asks may not see', async () => {
  const w = world()
  w.said.read = { kind: 'not-permitted' }
  expect(await w.call('read-conventions', { ...AT, lookedAt: [] })).toEqual({ outcome: 'denied' })
})

it('refuses more directories than it looks at, and leaves out none of them in silence', async () => {
  const w = world()
  const lookedAt = Array.from({ length: 200 }, (_, each) => `d${String(each)}`)
  expect(await w.call('read-conventions', { ...AT, lookedAt })).toMatchObject({
    outcome: 'succeeded',
  })
  w.said.asked = []
  expect(await w.call('read-conventions', { ...AT, lookedAt: [...lookedAt, '.'] })).toEqual({
    outcome: 'invalid',
    body: { reason: 'too-many' },
  })
  expect(w.said.asked).toEqual([])
})
