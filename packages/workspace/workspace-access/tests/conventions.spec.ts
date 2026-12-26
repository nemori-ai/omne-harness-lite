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
  convention,
  into: 'shared',
  install: from,
}

it('tells what is declared and what a directory looks like, and nothing of what an agent is told', async () => {
  const w = world()
  const here = (
    standing: ConventionHere['standing'],
    of: StockedConvention | null = null,
  ): ConventionHere => ({ path, standing, stocked: of })
  w.said.read = {
    kind: 'read',
    declared: {
      kind: 'read',
      directories: [
        here({ kind: 'in-effect', convention, isThere: true, interpretation }),
        here({ kind: 'not-installed', convention, isThere: true }, stocked),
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
        directories: [
          { kind: 'in-effect', isThere: true, title },
          { kind: 'not-installed', isThere: true, stocked: { ...from, title, standing: 'absent' } },
          { kind: 'conflict', by: ['a', 'b'] },
          { kind: 'uninterpreted', reason: 'undeclared' },
        ].map(standing => ({ path, convention, standing })),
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
  const unreadable = { kind: 'unreadable', file, reason: 'line 1' } as const
  w.said.read = { kind: 'read', declared: unreadable, proposed: [] }
  expect(await w.call('read-conventions', { ...AT, lookedAt: [] })).toEqual({
    outcome: 'succeeded',
    body: { declared: unreadable, proposed: [] },
  })
})

it.each<readonly [DeclareAnswer, object]>([
  [
    { kind: 'declared', changed: false },
    { outcome: 'succeeded', body: { changed: false } },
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
      { kind: 'refused', reason: 'is-link' },
      { kind: 'full', room: { what: 'disk' } },
    ] as const
  ).map(
    why =>
      [
        { kind: 'not-declared', why, isInstalled: true },
        {
          outcome: 'not-committed',
          body: { why: 'not-declared', isInstalled: true, because: why },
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
      { convention, into: 'shared', install: from },
    ],
  ])
})

it.each<readonly [DeclareFate, object]>([
  [{ kind: 'declared' }, { outcome: 'succeeded', body: { kind: 'declared' } }],
  [{ kind: 'unknown' }, { outcome: 'succeeded', body: { kind: 'unknown' } }],
  [
    { kind: 'not-declared', isInstalled: true },
    { outcome: 'succeeded', body: { kind: 'not-declared', isInstalled: true } },
  ],
  [{ kind: 'not-permitted' }, { outcome: 'denied' }],
])('answers what became of one: %j', async (fate, answer) => {
  const w = world()
  w.said.fate = fate
  expect(await w.call('query-declare-convention', declaration)).toEqual(answer)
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
